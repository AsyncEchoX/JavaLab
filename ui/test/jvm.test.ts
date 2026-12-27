import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import catalog from '../../catalog.json'
import { jvmLessons } from '../src/lessons/jvm'
import { collectorSteps, isJvmView, pausedCaller, type BytecodeView, type CollectorView } from '../src/lessons/jvmModel'
import type { LabEvent } from '../src/types'

const load = (id: string): LabEvent[] =>
  JSON.parse(readFileSync(new URL('../../recordings/' + id + '.json', import.meta.url), 'utf8')).events

describe('JVM 教学案例与事件契约', () => {
  it('25 个实验均有可按行定位的解释、操作与观察结论', () => {
    expect(jvmLessons).toHaveLength(25)
    expect(new Set(jvmLessons.map(l => l.id))).toEqual(new Set([...catalog.jvm, ...catalog.simulation]))
    for (const lesson of jvmLessons) {
      const source = lesson.source.split('\n')
      expect(source.every(s => s.includes(' // ') || /^[{}\s]+$/.test(s)), lesson.id).toBe(true)
      expect(lesson.steps!.length).toBeGreaterThanOrEqual(3)
      expect(lesson.questions.length).toBeGreaterThanOrEqual(2)
      expect(lesson.pitfalls.length).toBeGreaterThanOrEqual(2)
      expect(lesson.conclusion.length).toBeGreaterThan(20)
      expect(Boolean(lesson.simulationOnly)).toBe(catalog.simulation.includes(lesson.id))
      for (const step of lesson.steps!) {
        expect(isJvmView(step.view), lesson.id + ' / ' + step.message).toBe(true)
        expect(source[step.line - 1]).toContain(' // ')
      }
    }
  })
  it('全部实时专题的云端事件都能映射到示例行号与视图', () => {
    for (const id of catalog.jvm) {
      const lines = jvmLessons.find(lesson => lesson.id === id)!.source.split('\n')
      const events = load(id)
      for (const e of events) {
        if (e.line > 0) expect(lines[e.line - 1], id + ' / ' + e.line).toContain(' // ')
        if (e.view !== undefined) expect(isJvmView(e.view), id + ' / ' + e.kind).toBe(true)
        else expect(['oom', 'stack-overflow']).toContain(id)
      }
    }
  })
  it('真实帧深度增长后回落，GC Roots 的保留路径逐步被移除', () => {
    expect(load('jvm-stack').map(e => e.vars.depth)).toEqual([0, 1, 2, 3, 4, 4, 3, 3, 2, 2, 1, 1, 0])
    const roots = load('gc-roots')
    expect(roots.map(e => e.vars.strongPaths)).toEqual([2, 1, 1, 0, 0])
    expect(roots[2].vars.weakCleared).toBe(false)
    if (roots.at(-1)?.vars.dequeued) expect(roots.at(-1)?.vars.weakCleared).toBe(true)
  })
  it('推演以真实反汇编开始，并与示例计算结果一致', () => {
    for (const [id, result] of Object.entries({ bytecode: 14, 'stack-frame': 7, locals: 11, 'operand-stack': 40, 'method-call': 25 })) {
      const events = load(id)
      expect(events.slice(0, 4).map(e => e.kind)).toEqual(['compile-start', 'disassemble', 'code-index', 'model-start'])
      expect(events.at(-1)?.kind).toBe('model-complete')
      expect(events.at(-1)?.vars.result).toBe(result)
      expect(events.at(-1)?.actor).toBe('教学模型')
    }
  })
  it('从真实调用前记录还原暂停栈，不保留已转交实参，不改写回放', () => {
    const views = load('method-call').map(event => event.view as BytecodeView)
    const methods = views.find(v => v.program)!.program!.methods
    const enterSecond = views.findIndex(v => v.state?.pc === -1 && v.state.calls.length === 3 && v.state.locals[0] === 4)
    const history = views.slice(0, enterSecond + 1)
    expect(history.at(-2)!.state!.stack).toEqual([9, 4])
    const waiting = pausedCaller(history, methods, 1)
    expect(waiting?.stack).toEqual([9])
    expect(waiting?.locals).toEqual([3, 4])
    expect(waiting?.pc).toBe(history.at(-2)!.state!.nextPc)
    expect(pausedCaller(history, methods, 0)?.stack).toEqual([])
    expect(pausedCaller(history, methods, 2)).toBeUndefined()
    expect(pausedCaller(history.slice(-1), methods, 1)).toBeUndefined()
    expect(pausedCaller(history, [], 1)).toBeUndefined()
    expect(history.at(-2)!.state!.stack).toEqual([9, 4])
    expect(pausedCaller(views, methods, 0)).toBeUndefined()
  })
  it('递归时以深度识别同方法的不同帧，参数不相符则拒绝推算', () => {
    const method = { key: 'm', name: 'sum', descriptor: '(I)I', maxLocals: 1, maxStack: 2,
      ops: [{ pc: 7, line: 4, text: 'invokestatic Demo.sum(I)I' }], table: [] }
    const state = (n: number, calls: string[], enter = false): BytecodeView => ({ type: 'bytecode', state: {
      method: 'm', pc: enter ? -1 : 6, nextPc: enter ? 0 : 7,
      locals: [n], stack: enter ? [] : [n, n - 1], calls,
    } })
    const views = [state(3, ['m']), state(2, ['m', 'm'], true), state(2, ['m', 'm']), state(1, ['m', 'm', 'm'], true)]
    expect(pausedCaller(views, [method], 0)?.stack).toEqual([3])
    expect(pausedCaller(views, [method], 1)?.stack).toEqual([2])
    views[3] = state(0, ['m', 'm', 'm'], true)
    expect(pausedCaller(views, [method], 1)).toBeUndefined()
  })
  it('三种算法保留同一组可达对象，空间分布不同且快照互相独立', () => {
    for (const name of ['mark-sweep', 'copying', 'mark-compact'] as const) {
      const views = collectorSteps(name).map(s => s.view as CollectorView)
      const last = views.at(-1)!
      expect(views[0].heap.join('')).toBe('ABCDEF..')
      expect(views[0].marked).toEqual([])
      expect(last.marked.join('')).toBe('ACE')
      expect((name === 'copying' ? last.to : last.heap).join('')).toBe(name === 'mark-sweep' ? 'A.C.E...' : 'ACE.....')
    }
  })
  it('导入时不信任未知的视图结构、尺寸或嵌套对象', () => {
    for (const view of [undefined, 0, {}, { type: 'stack', frames: [{ method: {} }] },
      { type: 'layout', regions: [], bytes: 1e9, alignment: 8, index: 0 },
      { type: 'jfr', events: Array(101).fill({}) },
      { type: 'bytecode', state: { calls: [], stack: [{ key: 1 }] } },
      { type: 'graph', nodes: [{ id: 'a', row: -1 }], edges: [] }]) expect(isJvmView(view)).toBe(false)
  })
})
