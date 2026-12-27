import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import catalog from '../../catalog.json'
import { concurrencyLessons } from '../src/lessons/concurrency'
import { modelRun, type Run } from '../src/recording'
import { configuredPoolSource, poolDefaults, presets, type Preset } from '../src/models/pool'

const validStates = new Set(['NEW', 'RUNNABLE', 'BLOCKED', 'WAITING', 'TIMED_WAITING', 'TERMINATED'])
const load = (key: string): Run => JSON.parse(
  readFileSync(new URL('../../recordings/' + key + '.json', import.meta.url), 'utf8'),
)

describe('并发教学内容与实测记录一一对应', () => {
  it('目录顺序与后端注册表一致', () => {
    expect(concurrencyLessons.map(l => l.id)).toEqual([...catalog.pool, ...catalog.concurrency])
  })

  it.each(concurrencyLessons)('$id 每一行均有解释，真实事件与模型步骤均能映射源码', lesson => {
    const lines = lesson.source.split('\n')
    expect(lesson.source).toContain('public static void main(String[] args)')
    expect(lines.every(line => /\s+\/\/\s+.*[\u4e00-\u9fff]/.test(line))).toBe(true)
    expect(lesson.questions.length).toBeGreaterThanOrEqual(2)
    expect(lesson.pitfalls.length).toBeGreaterThanOrEqual(2)
    expect(lesson.reference.symbol).not.toContain('`')
    expect(lesson.reference.path).toMatch(/^(java\/|https:\/\/docs\.oracle\.com\/javase\/specs\/jls\/se21|https:\/\/github\.com\/openjdk\/jdk\/blob\/jdk-21%2B35)/)
    const model = modelRun(lesson)
    expect(model.origin).toBe('model')
    expect(model.events.length).toBeGreaterThanOrEqual(3)
    const files = lesson.id === 'pool' ? Object.keys(presets).map(preset => 'pool-' + preset) : [lesson.id]
    for (const run of [model, ...files.map(load)]) {
      expect(run.experimentId).toBe(lesson.id)
      for (const event of run.events) {
        expect(event.line).toBeGreaterThan(0)
        expect(event.line).toBeLessThanOrEqual(lines.length)
        expect(Object.keys(event.threads).length).toBeGreaterThan(0)
        expect(Object.values(event.threads).every(state => validStates.has(state))).toBe(true)
        expect(Object.keys(event.vars).length).toBeGreaterThan(0)
      }
    }
  })

  it('五个情景显示的代码与子进程记录的关键参数相同', () => {
    const lesson = concurrencyLessons.find(l => l.id === 'pool')!
    for (const preset of Object.keys(presets) as Preset[]) {
      const c = poolDefaults(preset)
      const first = load('pool-' + preset).events[0].vars
      expect(first).toMatchObject({
        core: c.corePoolSize, max: c.maximumPoolSize, keepAliveTime: c.keepAliveTime,
        allowCoreThreadTimeOut: c.allowCoreThreadTimeOut, queueType: c.queueType, queueCapacity: c.queueCapacity,
        submitInterval: c.submitInterval, taskDuration: c.taskDuration, taskCount: c.taskCount,
        rejectionPolicy: c.rejectionPolicy,
      })
      const source = configuredPoolSource(lesson.source, c)
      expect(source).toContain('new ' + c.queueType + '<>(' + c.queueCapacity + ')')
      expect(source).toContain('new ThreadPoolExecutor.' + c.rejectionPolicy + '()')
      expect(source).toContain('Thread.sleep(' + c.submitInterval + ')')
      expect(source).toContain('Thread.sleep(' + c.taskDuration + ')')
      expect(source).toContain('failFirst = ' + (preset === 'exception') + ', closeEarly = ' + (preset === 'shutdown'))
    }
  })

  it('共享的教学步骤保留独立的 CAS 与状态历史快照', () => {
    const cas = modelRun(concurrencyLessons.find(l => l.id === 'cas')!)
    const values = cas.events.map(e => e.vars.value)
    expect(values).toEqual([0, 0, 0, 1, 1, 1, 2])
    expect(cas.events.map(e => e.vars.expected)).toEqual([undefined, 0, 0, 0, 0, 1, 1])
    expect(cas.events[4].view).toMatchObject({value:1, attempts:[
      {actor:'A',expected:0,next:1,result:'success'},{actor:'B',expected:0,next:1,result:'failure'},
    ]})
    expect(cas.events[5].view).toMatchObject({value:1, attempts:[
      {result:'success'},{result:'failure'},{actor:'B',expected:1,next:2,result:'pending'},
    ]})
    const states = modelRun(concurrencyLessons.find(l => l.id === 'thread-state')!)
    expect(states.events.map(e => e.vars.state)).toEqual([...validStates])
    expect(states.events[1].threads.主线程).toBe('TIMED_WAITING')
    states.events.forEach((e, i) => expect(e.view).toMatchObject({ history: [...validStates].slice(0, i + 1) }))
  })
})
