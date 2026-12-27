import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile, rename } from 'node:fs/promises'
import { cpus, totalmem, platform, arch } from 'node:os'
import { resolve, join } from 'node:path'
import { startBackend, execute, root } from './backend.mjs'

const onActions = process.env.GITHUB_ACTIONS === 'true'
const cloud = onActions || process.env.JAVALAB_CLOUD_RECORDER === 'codex-cloud'
const recorder = onActions ? 'GitHub Actions · ' + process.env.RUNNER_OS : cloud ? 'Codex Cloud · Linux' : '本机录制'
const out = resolve(process.env.JAVALAB_RECORD_DIR ?? (cloud ? 'recordings' : '.cache/local-recordings'))
if (!cloud && out === resolve(root,'recordings')) throw new Error('本机录制请输出到独立目录，以免覆盖内置云端数据')
const catalog = JSON.parse(await readFile(resolve(root, 'catalog.json'), 'utf8'))
const ids = Object.entries(catalog).filter(([key]) => key !== 'simulation').flatMap(([, items]) => items)
const plans = [
  ...['burst', 'slow', 'saturation', 'exception', 'shutdown'].map(preset => ['pool', { preset }]),
  ...ids.filter(id => id !== 'pool').map(id => [id, {}])
]
const records = []
const startedAt = new Date().toISOString()
const server = await startBackend({data:resolve(root, '.cache/recorder')})
const limits = { workers:4, timeoutMs:15000, bytes:8_388_608 }

function verify(run, id) {
  assert.equal(run.status, 'completed', id + ' 录制中断，' + (run.error ?? run.status))
  assert.equal(run.experimentId, id)
  assert.ok(run.events.length > 0 && run.events.length <= 1500)
  assert.equal(run.events.length, run.eventCount)
  assert.equal(run.samples.length >= 2, true)
  assert.match(run.environment.java, /^21[.+]/)
  assert.deepEqual(run.limits, {...limits, heapMb: id === 'oom' ? 32 : 128})
  assert.ok(run.environment.heapMaxBytes <= run.limits.heapMb * 1024 * 1024)
  for (const [i, event] of run.events.entries()) {
    assert.equal(event.seq, i + 1)
    assert.ok(event.message && event.actor && event.kind && event.atMs >= (run.events[i-1]?.atMs ?? 0))
    assert.ok(Number.isInteger(event.line) && event.line >= 0)
    assert.ok(Object.values(event.vars).every(x => ['boolean','string','number'].includes(typeof x)), id + ' vars 需为标量')
    assert.notEqual(event.kind,'compile-error')
  }
  if (id === 'thread-state') assert.deepEqual(run.events.map(e=>e.view.state), ['NEW','RUNNABLE','BLOCKED','WAITING','TIMED_WAITING','TERMINATED'])
  if (id === 'pool') {
    const last = run.events.at(-1)
    assert.equal(last.kind,'terminated')
    assert.equal(last.vars.completed + last.vars.dropped, last.vars.taskCount)
  }
  if (id === 'g1') {
    assert.ok(run.gc.some(row => row.pauseMs != null), '缺少 GC 暂停记录')
    assert.ok(run.events.some(e=>e.kind === 'jfr' && e.view?.events?.length > 0), '缺少 JFR 事件')
  }
}

try {
  await mkdir(out, {recursive:true})
  for (const [id, options] of plans) {
    const key = options.preset ? id + '-' + options.preset : id
    const run = await execute(server, id, options)
    verify(run,id)
    run.origin = cloud ? 'cloud' : 'local'
    Object.assign(run.environment, {
      recorder,
      platform: platform() + '-' + arch(),
      cpuModel: cpus()[0]?.model,
      memoryLimitBytes: process.constrainedMemory?.() || totalmem(),
      zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      ...(onActions ? { commit: process.env.GITHUB_SHA, workflow: process.env.GITHUB_RUN_ID } : {})
    })
    const payload = Buffer.from(JSON.stringify(run) + '\n')
    assert.ok(payload.length <= limits.bytes)
    const file = key + '.json'
    const sha256 = createHash('sha256').update(payload).digest('hex')
    await writeFile(join(out, file + '.part'), payload)
    await rename(join(out, file + '.part'), join(out, file))
    records.push({id,key,file,sha256,bytes:payload.length,eventCount:run.eventCount,durationMs:run.durationMs})
    console.log('%s  %d 个事件 · %d 次采样 · %d 条 GC 日志 · %d ms',key,run.events.length,run.samples.length,run.gc.length,Math.round(run.durationMs))
  }
  assert.equal(new Set(records.map(r=>r.id)).size, ids.length)
  const manifest = {schema:1,startedAt,recorder,origin:cloud?'cloud':'local',records}
  await writeFile(join(out,'index.json.part'),JSON.stringify(manifest,null,2) + '\n')
  await rename(join(out,'index.json.part'), join(out,'index.json'))
  console.log(recorder + ' 已保存 ' + records.length + ' 份记录，事件总数 ' + records.reduce((n,r)=>n+r.eventCount,0))
} finally { await server.close() }
