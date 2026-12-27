import type { Lesson, Variables } from '../types'

type Step = NonNullable<Lesson['steps']>[number]

// These model steps describe chosen schedules only. Live events are captured in lab.worker.
export function step(
  line: number, message: string, vars: Variables,
  actor = '主线程', threads: Record<string, string> = { [actor]: 'RUNNABLE' }, view?: unknown,
): Step {
  return { line, message, vars, actor, threads, view }
}

const states = ['NEW', 'RUNNABLE', 'BLOCKED', 'WAITING', 'TIMED_WAITING', 'TERMINATED']
export function stateStep(index: number, line: number, message: string): Step {
  const state = states[index]
  return step(line, message, { state, alive: index !== 0 && index !== 5 }, '观察对象',
    { 主线程: index === 1 ? 'TIMED_WAITING' : 'RUNNABLE', 观察对象: state },
    { state, history: states.slice(0, index + 1) })
}

export function casStep(line: number, message: string, actor: string, value: number,
  results: ('pending' | 'success' | 'failure')[]): Step {
  const attempts = results.map((result, index) => ({
    actor: index === 0 ? 'A' : 'B', expected: index === 2 ? 1 : 0, next: index === 2 ? 2 : 1, result,
  }))
  const vars: Variables = {
    value, successes: results.filter(r => r === 'success').length,
    failures: results.filter(r => r === 'failure').length,
  }
  const current = attempts.findLast(attempt => attempt.actor === actor)
  if (current) vars.expected = current.expected
  const threads = actor === '主线程' ? { A: 'NEW', B: 'NEW' }
    : actor === 'A' ? { A: 'RUNNABLE', B: 'WAITING' }
    : { A: results[0] === 'success' ? 'TERMINATED' : 'WAITING', B: 'RUNNABLE' }
  return step(line, message, vars, actor, { 主线程: actor === '主线程' ? 'RUNNABLE' : 'WAITING', ...threads },
    { value, attempts })
}

export function aqsStep(line: number, message: string, actor: string, state: number,
  owner: string | null, queue: string[] = [], condition: string[] = [], mode = 'exclusive'): Step {
  const threads: Record<string, string> = { [actor]: 'RUNNABLE' }
  if (owner) threads[owner] = 'RUNNABLE'
  for (const name of [...queue, ...condition]) threads[name] = 'WAITING'
  return step(line, message, { state, mode, owner: owner ?? '无', queued: queue.length, condition: condition.length },
    actor, threads, { state, mode, owner, queue, condition })
}

// An intentionally small hand-worked four-task schedule. Production controls can request another model.
export function poolSteps(): Step[] {
  function frame(line: number, message: string, ms: number, submitted: number, task: number | null,
    slots: (number | null)[], queue: number[], completed: number[], rejected: number[], shutdown = false): Step {
    const workers = slots.map((id, i) => ({
      name: 'W-' + (i + 1), task: id, uses: i === 0 && ms >= 300 ? 2 : 1,
      state: id !== null ? 'TIMED_WAITING' : slots.length > 1 ? 'TIMED_WAITING' : 'WAITING',
    }))
    const vars = {
      active: slots.filter(id => id !== null).length, core: 1, max: 2, poolSize: slots.length,
      queued: queue.length, submitted, completed: completed.length, rejected: rejected.length,
      failed: 0, dropped: rejected.length, avgWaitMs: ms >= 300 ? 83.33 : 0,
      throughput: ms > 0 ? Number((completed.length * 1000 / Math.min(ms, 600)).toFixed(2)) : 0,
      queueCapacity: 1, queueType: 'ArrayBlockingQueue', rejectionPolicy: 'AbortPolicy',
      keepAliveTime: 480, allowCoreThreadTimeOut: false, submitInterval: 50,
      taskDuration: 300, taskCount: 4, modelMs: ms,
    }
    return step(line, message, vars, '主线程', {
      主线程: 'RUNNABLE', ...Object.fromEntries(workers.map(w => [w.name, w.state])),
    }, {
      preset: 'burst', queue, workers, task, callerTask: null, completed,
      failed: [], rejected, dropped: rejected, shutdown,
    })
  }
  return [
    frame(5, '手算小例子，核心 1、最大 2、队列 1。每 50 ms 提交，任务耗时 300 ms', 0, 0, null, [], [], [], []),
    frame(13, '#1 创建 W-1 并成为它的首个任务', 0, 1, 1, [1], [], [], []),
    frame(4, '#2 进入队列，占用唯一的等待位置', 50, 2, 2, [1], [2], [], []),
    frame(7, '#3 无法入队，扩容至两名工作线程', 100, 3, 3, [1, 3], [2], [], []),
    frame(19, '#4 触发 AbortPolicy，提交者捕获异常', 150, 4, 4, [1, 3], [2], [], [4]),
    frame(14, '#1 完成后 W-1 复用，#2 已等了 250 ms', 300, 4, 2, [2, 3], [], [1], [4]),
    frame(17, '#3 完成，W-2 开始空闲计时', 400, 4, 3, [2, null], [], [1, 3], [4]),
    frame(17, '#2 完成，实际执行 3 个、丢弃 1 个', 600, 4, 2, [null, null], [], [1, 3, 2], [4]),
    frame(8, '先空闲的 W-2 达到回收条件，保留一个线程', 880, 4, null, [null], [], [1, 3, 2], [4]),
    frame(26, '调用 shutdown 并等待线程池终止', 900, 4, null, [], [], [1, 3, 2], [4], true),
  ]
}
