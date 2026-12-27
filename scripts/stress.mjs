/**
 * End-to-end safety regression. Use only the normal, bounded WebSocket runner.
 * Node 24 + JDK 21, after ./gradlew installDist:
 *   node scripts/stress.mjs [--rounds=N] [--matrix]
 */
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises'
import { join, relative, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { execute, root, startBackend } from './backend.mjs'

const { values: args } = parseArgs({ options: {
  rounds: { type: 'string', default: '1' }, matrix: { type: 'boolean', default: false },
} })
const rounds = Number(args.rounds)
if (!/^[1-9][0-9]*$/.test(args.rounds) || !Number.isSafeInteger(rounds)) {
  throw new Error('用法：node scripts/stress.mjs [--rounds=正整数] [--matrix]')
}
const catalog = JSON.parse(await readFile(resolve(root, 'catalog.json'), 'utf8'))
const presets = ['burst', 'slow', 'saturation', 'exception', 'shutdown']
const policies = ['AbortPolicy', 'CallerRunsPolicy', 'DiscardPolicy', 'DiscardOldestPolicy']
const states = ['NEW', 'RUNNABLE', 'BLOCKED', 'WAITING', 'TIMED_WAITING', 'TERMINATED']
const limits = { workers: 4, timeoutMs: 15_000, bytes: 8_388_608 }
const base = join(root, '.cache')
await mkdir(base, { recursive: true })
const data = await mkdtemp(join(base, 'stress-'))
const scratch = join(data, 'runs')
const started = performance.now()
const summary = {
  startedAt: new Date().toISOString(), rounds, node: process.version, os: process.platform, arch: process.arch,
  statuses: {}, events: 0, samples: 0, launches: 0, cleanups: 0, matrixCases: 0, results: [],
}
const ids = new Set()
const server = await startBackend({ data })

function byKind(run, kind) {
  return run.events.filter(event => event.kind === kind)
}

function only(run, kind) {
  const matches = byKind(run, kind)
  assert.equal(matches.length, 1, run.experimentId + ' · ' + kind)
  return matches[0]
}

function verifyEnvelope(run, id) {
  assert.equal(run.schema, 1)
  assert.equal(run.origin, 'local') // A fresh process on the machine running this test.
  assert.equal(run.experimentId, id)
  assert.ok(run.runId && !ids.has(run.runId), '每次启动必须有独立的运行编号')
  ids.add(run.runId)
  const heapMb = id === 'oom' ? 32 : 128
  assert.deepEqual(run.limits, { ...limits, heapMb })
  assert.equal(run.eventCount, run.events.length)
  assert.ok(run.events.length <= 1500)
  assert.ok(Buffer.byteLength(JSON.stringify(run.events)) <= limits.bytes)
  for (const [i, event] of run.events.entries()) {
    assert.equal(event.seq, i + 1)
    assert.ok(event.atMs >= (run.events[i - 1]?.atMs ?? 0))
    assert.ok(event.actor && event.message && event.kind)
    assert.ok(Object.values(event.threads).every(state => states.includes(state)))
  }
  if (run.status === 'completed' || run.status === 'cancelled') {
    assert.match(run.environment.java, /^21[.+]/)
    assert.equal(run.environment.processors, 4)
    assert.ok(run.environment.heapMaxBytes <= heapMb * 1_048_576)
    assert.ok(run.environment.flags.includes('-Xmx' + heapMb + 'm'))
    assert.ok(run.events.length > 0)
    assert.ok(run.samples.length >= (run.status === 'completed' ? 2 : 1))
    summary.java ??= run.environment.java
    summary.vendor ??= run.environment.vendor
  }
}

// Call this only after the end frame. Cleanup must already be complete when the next request starts.
async function account(run, id, expected, label) {
  assert.equal(run.status, expected, label + ' · ' + (run.error ?? run.status))
  summary.statuses[expected] = (summary.statuses[expected] ?? 0) + 1
  if (expected === 'busy' || expected === 'invalid') {
    assert.equal(run.events.length, 0)
    assert.equal(run.samples.length, 0)
    assert.equal(run.runId, undefined)
  } else {
    verifyEnvelope(run, id)
    summary.launches++
    summary.events += run.events.length
    summary.samples += run.samples.length
    assert.deepEqual(await readdir(scratch), [], label + ' · 子 JVM 工作目录未清理')
    summary.cleanups++
  }
  const row = { label, status: run.status, events: run.events.length, durationMs: Math.round(run.durationMs ?? 0) }
  if (id === 'pool' && run.status === 'completed') {
    const { completed, dropped, rejected, failed, avgWaitMs, throughput } = run.events.at(-1).vars
    Object.assign(row, { completed, dropped, rejected, failed, avgWaitMs, throughput })
  }
  summary.results.push(row)
}

async function checkOverlapAndStop() {
  const firstTask = Promise.withResolvers()
  const active = execute(server, 'pool', {
    corePoolSize: 1, maximumPoolSize: 1, queueCapacity: 8, taskCount: 8, submitInterval: 0, taskDuration: 1000,
  }, (type, frame, socket) => {
    if (type === 'event' && frame.kind === 'start') firstTask.resolve(socket)
  })
  const socket = await Promise.race([
    firstTask.promise,
    active.then(run => { throw new Error('未观察到工作线程启动 · ' + (run.error ?? run.status)) }),
  ])
  try {
    assert.equal((await readdir(scratch)).length, 1)
    const blocked = await execute(server, 'cas')
    await account(blocked, 'cas', 'busy', '重叠请求')
    assert.equal((await readdir(scratch)).length, 1, '被拒绝的请求不应创建第二个工作目录')
  } finally {
    if (socket.readyState === WebSocket.OPEN) socket.send('stop')
    const stopped = await active
    await account(stopped, 'pool', 'cancelled', '停止运行中的线程池')
    assert.equal(byKind(stopped, 'terminated').length, 0, '提前终止不能伪装成完整实验')
  }
}

function verifyPool(run) {
  const last = run.events.at(-1)
  const v = last.view
  const n = last.vars.taskCount
  assert.equal(last.kind, 'terminated')
  assert.equal(v.shutdown, true)
  assert.deepEqual(v.queue, [])
  assert.deepEqual(v.workers, [])
  assert.equal(v.callerTask, null)
  const submitted = byKind(run, 'submit').map(e => e.view.task)
  assert.deepEqual(submitted, Array.from({ length: n }, (_, i) => i + 1))
  assert.deepEqual([...v.completed, ...v.dropped].sort((a, b) => a - b), submitted)
  assert.deepEqual(byKind(run, 'reject').map(e => e.view.task), v.rejected)
  assert.deepEqual(byKind(run, 'drop').map(e => e.view.task), v.dropped)
  assert.deepEqual(byKind(run, 'fail').map(e => e.view.task), v.failed)
  assert.equal(byKind(run, 'create').length, byKind(run, 'retire').length)
  assert.ok(v.failed.every(id => v.completed.includes(id)))
  assert.equal(last.vars.completed + last.vars.dropped, n)
  assert.equal(last.vars.submitted, n)
  assert.ok(last.vars.throughput > 0)
  for (const e of run.events) {
    const { workers, queue, completed, dropped, failed, rejected } = e.view
    const { active, max, queued, queueCapacity, avgWaitMs, throughput } = e.vars
    assert.ok(0 <= active && active <= max && max <= 4)
    assert.ok(queued >= 0 && queued <= queueCapacity)
    assert.ok(Number.isFinite(avgWaitMs) && avgWaitMs >= 0 && Number.isFinite(throughput) && throughput >= 0)
    assert.equal(queued, queue.length)
    assert.equal(active, workers.filter(worker => worker.task !== null).length)
    assert.equal(completed.length, e.vars.completed)
    assert.equal(dropped.length, e.vars.dropped)
    assert.equal(failed.length, e.vars.failed)
    assert.equal(rejected.length, e.vars.rejected)
  }
}

function verifyConcurrency(run) {
  const last = run.events.at(-1).vars
  switch (run.experimentId) {
    case 'thread-create':
      assert.equal(last.exception, 'IllegalThreadStateException')
      break
    case 'thread-state':
      assert.deepEqual(run.events.map(e => e.view.state), states)
      assert.deepEqual(run.events.map(e => e.threads['观察对象']), states)
      break
    case 'synchronized':
      assert.equal(only(run, 'blocked').threads['竞争者'], 'BLOCKED')
      assert.equal(last.count, 2)
      break
    case 'reentrant-lock':
      assert.equal(only(run, 'partial-release').vars.holdCount, 1)
      assert.equal(last.locked, false)
      break
    case 'fair-lock':
      assert.match(byKind(run, 'order').find(e => e.vars.fair).vars.order, /^公平-A → 公平-B/)
      break
    case 'cas':
      assert.deepEqual(run.events.at(-1).view.attempts.map(a => a.result), ['success', 'failure', 'success'])
      assert.equal(last.value, 2)
      break
    case 'aba':
      assert.equal(last.plainCAS, true)
      assert.equal(last.stampedCAS, false)
      break
    case 'atomic-integer':
      assert.deepEqual([last.plain, last.atomic], [1, 2])
      break
    case 'volatile':
      assert.equal(last.received, 42)
      break
    case 'happens-before':
      assert.equal(last.value, 42)
      break
    case 'reordering':
      assert.equal(byKind(run, 'result').length, 2)
      for (const { vars } of byKind(run, 'result')) {
        assert.equal(vars['00'] + vars['01'] + vars['10'] + vars['11'], vars.rounds)
        if (vars.fields === 'volatile') assert.equal(vars['00'], 0)
      }
      break
    case 'aqs':
      assert.deepEqual(only(run, 'cancel').view.queue, [])
      assert.deepEqual(only(run, 'condition-wait').view.condition, ['等待者'])
      assert.deepEqual(only(run, 'signal').view.queue, ['等待者'])
      assert.equal(only(run, 'resume').view.owner, '等待者')
      assert.equal(last.state, 2)
      break
    case 'condition':
      assert.equal(only(run, 'signal').vars.held, true)
      assert.equal(only(run, 'resume').vars.ready, true)
      break
    case 'lock-support':
      assert.equal(only(run, 'parked').vars.matchesBlocker, true)
      break
    case 'count-down-latch':
      assert.equal(last.sum, 42)
      break
    case 'cyclic-barrier':
      assert.equal(last.phase, 2)
      break
    case 'semaphore':
      assert.equal(last.available, 2)
      break
    case 'thread-local':
      assert.equal(only(run, 'stale').vars.value, only(run, 'set').vars.value)
      assert.equal(only(run, 'clean').vars.value, 'null')
      break
    case 'completable-future':
      assert.deepEqual([last.sum, last.fallback], [50, -1])
      break
    case 'deadlock':
      assert.equal(only(run, 'cycle').vars.cycle, true)
      assert.deepEqual([last.cycle, last.leftLocked, last.rightLocked], [false, false, false])
      break
    case 'livelock':
      assert.equal(byKind(run, 'yield').length, 5)
      assert.equal(last.progress, true)
      break
    case 'starvation':
      assert.equal(only(run, 'acquire').vars.timeouts, 5)
      break
    case 'producer-consumer':
      assert.equal(last.received, '[1, 2, 3]')
      break
    case 'virtual-thread':
      assert.equal(only(run, 'parked').vars.waiting, 4)
      assert.equal(last.alive, 0)
      break
    default:
      assert.fail('缺少该并发实验的回归断言 · ' + run.experimentId)
  }
}

async function completed(id, options = {}, label = id) {
  const run = await execute(server, id, options)
  await account(run, id, 'completed', label)
  if (id === 'pool') verifyPool(run)
  if (catalog.concurrency.includes(id)) verifyConcurrency(run)
  return run
}

async function round() {
  await checkOverlapAndStop()
  await completed('cas', {}, '取消后恢复')
  const invalid = await execute(server, 'cas', { threads: 16 })
  await account(invalid, 'cas', 'invalid', '拒绝额外线程参数')
  for (const [options, reason] of [
    [{ maximumPoolSize: 5 }, 'maximumPoolSize'],
    [{ queueType: 'SynchronousQueue', rejectionPolicy: 'DiscardOldestPolicy' }, 'DiscardOldestPolicy'],
    [{ taskCount: 32, taskDuration: 1000 }, '9500'],
  ]) {
    const rejected = await execute(server, 'pool', options)
    await account(rejected, 'pool', 'failed', '参数校验 · ' + JSON.stringify(options))
    assert.ok(rejected.error?.includes(reason) && rejected.events.length === 0)
  }
  for (const preset of presets) {
    const run = await completed('pool', { preset }, '线程池 · ' + preset)
    const last = run.events.at(-1)
    if (preset === 'exception') assert.deepEqual(last.view.failed, [1])
    if (preset === 'shutdown') assert.deepEqual(last.view.dropped, [6, 7, 8, 9, 10])
    if (preset === 'saturation') {
      assert.ok(byKind(run, 'caller-runs').length > 0)
      assert.equal(last.vars.dropped, 0)
    }
  }
  for (const rejectionPolicy of policies) {
    const run = await completed('pool', {
      corePoolSize: 1, maximumPoolSize: 1, queueCapacity: 1, taskDuration: 450,
      submitInterval: 0, taskCount: 3, rejectionPolicy,
    }, '拒绝策略 · ' + rejectionPolicy)
    const final = run.events.at(-1).view
    assert.deepEqual(final.rejected, [3])
    const dropped = rejectionPolicy === 'CallerRunsPolicy' ? [] : rejectionPolicy === 'DiscardOldestPolicy' ? [2] : [3]
    assert.deepEqual(final.dropped, dropped)
  }
  const sync = await completed('pool', {
    queueType: 'SynchronousQueue', corePoolSize: 1, maximumPoolSize: 1, keepAliveTime: 80,
    allowCoreThreadTimeOut: true, taskDuration: 300, submitInterval: 0, taskCount: 2,
  }, '直接移交与核心超时')
  assert.ok(sync.events.every(e => e.vars.queued === 0))
  assert.ok(byKind(sync, 'retire').some(e => !e.view.shutdown))
  const zero = await completed('pool', {
    corePoolSize: 0, maximumPoolSize: 1, keepAliveTime: 0, taskDuration: 20, taskCount: 1,
  }, '零核心从队列启动')
  assert.ok(only(zero, 'enqueue').seq < only(zero, 'create').seq)
  for (const id of catalog.concurrency) await completed(id)
  const oom = await completed('oom')
  assert.equal(only(oom, 'oom-caught').vars.error, 'OutOfMemoryError')
  assert.equal(oom.events.at(-1).kind, 'oom-recovered')
  const stack = await completed('stack-overflow')
  assert.equal(only(stack, 'stack-overflow').vars.error, 'StackOverflowError')
  assert.equal(stack.events.at(-1).kind, 'stack-recovered')
  await completed('thread-state', {}, '破坏性实验后恢复')
}

// An optional sweep with short tasks. Outcomes depend on scheduling. Assert invariants, not timings.
async function sweep() {
  for (const queueType of ['ArrayBlockingQueue', 'LinkedBlockingQueue', 'SynchronousQueue']) {
    for (const rejectionPolicy of policies) {
      if (queueType === 'SynchronousQueue' && rejectionPolicy === 'DiscardOldestPolicy') continue
      for (const corePoolSize of [0, 1, 4]) {
        for (const allowCoreThreadTimeOut of [false, true]) {
          const label = ['组合', queueType, rejectionPolicy, corePoolSize, allowCoreThreadTimeOut].join(' · ')
          const run = await completed('pool', {
            queueType, rejectionPolicy, corePoolSize, maximumPoolSize: 4, allowCoreThreadTimeOut,
            queueCapacity: 2, keepAliveTime: allowCoreThreadTimeOut ? 50 : 0,
            taskCount: 16, submitInterval: 0, taskDuration: 25,
          }, label)
          const { vars, view } = run.events.at(-1)
          assert.equal(vars.core, corePoolSize)
          assert.equal(vars.max, 4)
          assert.equal(vars.queueType, queueType)
          assert.equal(vars.queueCapacity, queueType === 'SynchronousQueue' ? 0 : 2)
          assert.equal(vars.rejectionPolicy, rejectionPolicy)
          assert.equal(vars.allowCoreThreadTimeOut, allowCoreThreadTimeOut)
          assert.equal(vars.failed, 0)
          if (rejectionPolicy === 'CallerRunsPolicy') assert.deepEqual(view.dropped, [])
          else if (rejectionPolicy === 'DiscardOldestPolicy') assert.ok(vars.dropped <= vars.rejected)
          else assert.deepEqual(view.dropped, view.rejected)
          summary.matrixCases++
        }
      }
    }
    console.log(queueType + ' 组合检查完成，累计 ' + summary.matrixCases + ' 组')
  }
  assert.equal(summary.matrixCases, 66)
}

try {
  for (let n = 1; n <= rounds; n++) {
    console.log('并发安全回归 ' + n + '/' + rounds + ' · 逐个启动受限子 JVM')
    await round()
    assert.equal(summary.launches, summary.cleanups)
    console.log('第 ' + n + ' 轮完成，累计清理 ' + summary.cleanups + ' 次，核验 ' + summary.events + ' 条事件')
  }
  if (args.matrix) await sweep()
  assert.equal(summary.launches, summary.cleanups)
  assert.deepEqual(summary.statuses, {
    completed: 39 * rounds + summary.matrixCases, invalid: rounds, busy: rounds, cancelled: rounds, failed: 3 * rounds,
  })
  summary.passed = true
} catch (error) {
  summary.passed = false
  summary.failure = String(error)
  throw error
} finally {
  await server.close()
  summary.durationMs = Math.round(performance.now() - started)
  const path = join(data, 'summary.json')
  await writeFile(path, JSON.stringify(summary, null, 2) + '\n')
  const { results, ...totals } = summary
  console.log(JSON.stringify({ ...totals, report: relative(root, path) }))
}
