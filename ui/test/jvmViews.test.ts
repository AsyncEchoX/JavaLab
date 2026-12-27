import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { jvmLessons } from '../src/lessons/jvm'
import { modelRun, type Run } from '../src/recording'
import type { LabEvent, Mode } from '../src/types'
import { JfrTable, JvmView } from '../src/views/JvmView'

function recording(id: string): LabEvent[] {
  const raw = readFileSync(new URL('../../recordings/' + id + '.json', import.meta.url), 'utf8')
  return (JSON.parse(raw) as Run).events
}

function display(id: string, events: LabEvent[], index: number, mode: Mode = 'replay') {
  const lesson = jvmLessons.find(item => item.id === id)!
  return renderToStaticMarkup(createElement(JvmView, {
    lesson, events, event: events[index], index, mode, seek: () => {},
  }))
}

describe('JVM 实验画面', () => {
  it('每个专题的每一帧都有可解析内容，没有 NaN 或 Infinity', () => {
    for (const lesson of jvmLessons) {
      const modes: Mode[] = lesson.simulationOnly ? ['simulation'] : ['simulation', 'replay']
      for (const mode of modes) {
        const events = mode === 'simulation' ? modelRun(lesson).events : recording(lesson.id)
        events.forEach((_, index) => {
          const html = display(lesson.id, events, index, mode)
          expect(html, [lesson.id, mode, index].join(' / ')).not.toMatch(/没有可解析|NaN|Infinity|undefined/)
          expect(html).toContain('jv-top')
        })
      }
    }
  })
  it('保留实测栈帧和深度导航，真实回放不展示假设操作', () => {
    const stack = display('jvm-stack', recording('jvm-stack'), 5)
    expect(stack).toContain('实测 BCI')
    expect(stack).toContain('sum(1)')
    expect(stack).toContain('事件 13，0 帧')
    const root = recording('gc-roots')
    expect(display('gc-roots', root, 0)).not.toContain('独立假设')
    expect(display('gc-roots', root, 0, 'simulation')).toContain('独立假设')
    expect(display('gc-roots', root, 3)).toContain('强路径 0')
    const model = modelRun(jvmLessons.find(x => x.id === 'gc-roots')!).events
    expect(display('gc-roots', model, model.length - 1, 'simulation')).toContain('取出的是弱引用对象')
    expect(display('reference-types', recording('reference-types'), 0)).toContain('均由 owners 数组强持有')
  })
  it('反汇编与模型结果分开显示，跨方法的调用指令仍可跳转', () => {
    const events = recording('bytecode')
    expect(display('bytecode', events, 1)).toContain('LocalVariableTable:')
    const html = display('bytecode', events, 9)
    expect(html).toContain('教学模型')
    expect(html).toContain('局部变量槽')
    expect(html).toContain('操作数栈')
    expect(html).toContain('invokestatic BytecodeDemo.twice(I)I · 跳到该操作后的记录')
    expect(display('bytecode', events, 13)).toContain('切换活动帧')
    expect(display('bytecode', events, events.length - 1)).toContain('推演返回 14')
  })
  it('复用槽位时明确标记调试范围外的旧值，嵌套调用者可查看', () => {
    const locals = recording('locals')
    expect(display('locals', locals, 7)).toContain('first')
    expect(display('locals', locals, 11)).toContain('范围外')
    expect(display('locals', locals, 11)).toContain('旧值')
    expect(display('locals', locals, 13)).toContain('second')
    const calls = display('method-call', recording('method-call'), 14)
    expect(calls).toContain('第 2 层 addSquares，等待返回')
    expect(calls).toContain('第 3 层 square，活动帧')
  })
  it('JFR 表使用实际窗口，过滤模型和无效导入，不注入未转义的标记', () => {
    const table = (events: LabEvent[]) => renderToStaticMarkup(createElement(JfrTable, { events }))
    const g1 = recording('g1')
    expect(table(g1.slice(0, 1))).toContain('没有 JFR 详情')
    expect(table(g1)).toContain('筛选 JFR 事件')
    const row = { start: '2026-01-02T03:04:05.006Z', durationMs: 0.001, name: 'test', detail: '<img src="x">' }
    const event = { ...g1.at(-1)!, kind: 'jfr', view: { type: 'jfr', events: [row] } }
    const html = table([event])
    expect(html).toContain('03:04:05.006')
    expect(html).toContain('&lt;img')
    expect(html).not.toContain('<img')
    expect(table([{ ...event, view: { type: 'jfr', events: [{}] } }])).toContain('没有 JFR 详情')
    const invalid = [ { ...row, start: 'not a date' }, { ...row, durationMs: -1 } ]
    for (const data of invalid)
      expect(table([{ ...event, view: { type: 'jfr', events: [data] } }])).toContain('没有 JFR 详情')
  })
  it('JFR 按完整 GC 编号筛选，兼容未记录编译成败的回放', () => {
    const g1 = recording('g1')
    expect(display('g1', g1, g1.length - 1)).toContain('aria-label="GC 编号"')
    const base = recording('jit').at(-1)!
    const row = { name: 'jdk.Compilation', start: '2026-01-02T03:04:05.006Z',
      durationMs: 0.001, detail: 'lab.worker.JvmDiagnostics.hot · c1 · level 3 · 312 B' }
    const legacy = { ...base, vars: { hotCompilations: 1, recorded: 1 }, view: { type: 'jfr', events: [row] } }
    const current = { ...legacy, vars: { ...legacy.vars, selection: 'hot-first', hotSucceeded: 0 },
      view: { type: 'jfr', events: [{ ...row, detail: 'lab.worker.JvmDiagnostics.hot · 编译失败 · c2' }] } }
    expect(display('jit', [legacy], 0)).toContain('未保存成功标记')
    expect(display('jit', [current], 0)).toContain('hot 编译尝试 1 次 · 成功 0 次')
    expect(display('jit', [current], 0)).not.toContain('未保存成功标记')
  })
  it('编译诊断内容即使含标签也仅渲染为文本', () => {
    const event = { ...recording('bytecode')[0], view: {
      type: 'bytecode', diagnostics: [{ line: 3, column: 7, text: '<script>1</script>' }],
    } }
    const html = display('bytecode', [event], 0, 'live')
    expect(html).toContain('第 3 行 · 第 7 列')
    expect(html).toContain('&lt;script&gt;')
    expect(html).not.toContain('<script>')
  })
})
