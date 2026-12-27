import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { delimiter, extname, join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { java, root } from './backend.mjs'
import { verifyReferences } from './verify-lessons/references.mjs'
import { report } from './verify-lessons/report.mjs'

const { values: args } = parseArgs({ options: {
  group: { type: 'string' }, id: { type: 'string' }, online: { type: 'boolean' },
  'refresh-references': { type: 'boolean' }, write: { type: 'boolean' }, check: { type: 'boolean' },
  help: { type: 'boolean' },
} })
if (args.help) {
  console.log([
    'node scripts/verify-lessons.mjs [--group collections | --id hashmap] [--online] [--write | --check]',
    '默认离线检查所有示例、录制事件和源码签名。需先执行 gradlew :worker:installDist 和 npm ci。',
    '--online 额外比对官方 GA 源文件及规范页面。--online --refresh-references 重新生成核验凭据。',
    '--write 更新完整覆盖表。--check 对比工作区中的表与本次完整检查。',
  ].join('\n'))
  process.exit(0)
}
const partial = Boolean(args.id || args.group)
const refresh = args['refresh-references']
assert.ok(!(args.group && args.id), '--group 与 --id 只能选一个')
assert.ok(!(args.write && args.check), '--write 与 --check 只能选一个')
assert.ok(!(partial && (args.write || args.check || refresh)), '增量检查不会修改或校验全量表和凭据')
assert.ok(!refresh || args.online, '刷新正式凭据需显式传入 --online --refresh-references')

// Node 24 strips TypeScript types. Resolve the same extensionless imports used by Vite in UI code.
registerHooks({
  resolve(specifier, context, next) {
    if (context.parentURL?.endsWith('.ts') && specifier.startsWith('.') && !extname(specifier)) specifier += '.ts'
    const result = next(specifier, context)
    return specifier.endsWith('.json') ? { ...result, importAttributes: { type: 'json' } } : result
  },
})
const { lessons, reference, extractSource } = await import('../ui/src/catalog.ts')
const { modelRun, readRecording } = await import('../ui/src/recording.ts')
const { presets, poolDefaults, poolTimeline, configuredPoolSource } = await import('../ui/src/models/pool.ts')
const { scriptedAqs } = await import('../ui/src/models/aqs.ts')
const { collectionOptions, configuredCollectionSource } = await import('../ui/src/lessons/collections.ts')

const json = path => JSON.parse(readFileSync(path, 'utf8'))
const catalog = json(join(root, 'catalog.json'))
const allIds = Object.values(catalog).flat()
const expected = new Set(allIds)
const chosen = lessons.filter(l => (!args.id || l.id === args.id) && (!args.group || l.group === args.group))
assert.ok(chosen.length, '找不到指定课件 ' + (args.group ?? args.id ?? ''))
assert.equal(new Set(chosen.map(l => l.id)).size, chosen.length, '课件 ID 重复')
if (!partial) {
  assert.equal(expected.size, allIds.length, '目录 ID 重复')
  assert.deepEqual(new Set(lessons.map(l => l.id)), expected, '目录与实际课件不一致')
}
const recordsDir = resolve(root, process.env.JAVALAB_RECORD_DIR ?? 'recordings')
const manifest = json(join(recordsDir, 'index.json'))
assert.equal(manifest.schema, 1)
assert.equal(manifest.origin, 'cloud')
if (!partial) {
  const expectedKeys = [...expected].filter(id => !['pool', ...catalog.simulation].includes(id))
    .concat(Object.keys(presets).map(p => 'pool-' + p))
  assert.deepEqual(manifest.records.map(r => r.key).sort(), expectedKeys.sort(), '云端回放目录不完整或重复')
}

const examples = new Map()
const environments = new Set()
const rows = []
function codeFor(id, source) {
  assert.match(id, /^[a-z0-9-]+$/)
  assert.ok(!examples.has(id), '示例重复 ' + id)
  const { code, notes } = extractSource(source)
  const lines = code.split('\n')
  let explained = 0
  for (let i = 0; i < lines.length; i++) {
    if (/^[\s{}(),;]*$/.test(lines[i])) continue
    assert.ok(notes[i].trim(), id + ' 第 ' + (i + 1) + ' 行缺少讲解')
    explained++
  }
  assert.ok(explained > 0, id + ' 无可解释的示例')
  examples.set(id, code)
  return { lines, notes, explained }
}

function inspectEvents(id, events, snippet, measured = false) {
  assert.ok(events.length > 0, id + ' 事件为空')
  let tools = 0
  for (const [index, event] of events.entries()) {
    const at = id + ' 事件 #' + (index + 1)
    assert.equal(event.seq, index + 1, at + ' 序号不连续')
    assert.ok(event.message?.trim() && event.actor?.trim(), at + ' 缺少说明或执行者')
    assert.ok(event.vars && Object.values(event.vars).every(v =>
      typeof v === 'boolean' || typeof v === 'string' || Number.isFinite(v)), at + ' 变量必须是标量')
    if (event.line === 0 && measured) {
      // These diagnostics describe a whole compilation unit or recording, not one source statement.
      const bytecodeTool = ['bytecode', 'stack-frame', 'locals', 'operand-stack', 'method-call'].includes(id)
        && ['compile-start', 'disassemble', 'code-index'].includes(event.kind)
      const flightRecorder = ['g1', 'jit'].includes(id) && event.kind === 'jfr'
      assert.ok(bytecodeTool || flightRecorder, at + ' 缺少源码定位')
      tools++
      continue
    }
    const n = event.line
    assert.ok(Number.isInteger(n) && n > 0 && n <= snippet.lines.length, at + ' 源码行越界 ' + n)
    assert.ok(snippet.lines[n - 1].trim() && snippet.notes[n - 1].trim(), at + ' 指向空白或未讲解的第 ' + n + ' 行')
  }
  return tools
}

for (const lesson of chosen) {
  const { id, group, simulationOnly, questions, pitfalls } = lesson
  assert.ok(expected.has(id), '未登记的课件 ' + id)
  const expectedGroup = id === 'aqs' ? 'aqs' : catalog.simulation.includes(id) ? 'jvm'
    : Object.keys(catalog).find(category => catalog[category].includes(id))
  assert.equal(group, expectedGroup, id + ' 分组不一致')
  assert.equal(Boolean(simulationOnly), catalog.simulation.includes(id), id + ' 执行模式与目录不一致')
  for (const text of [lesson.title, lesson.summary, lesson.conclusion, lesson.reference?.symbol]) {
    assert.ok(text?.trim(), id + ' 缺少教学内容')
  }
  assert.ok(questions.length >= 2 && questions.every(pair => pair.length === 2 && pair.every(s => s.trim())), id + ' 问答不足')
  assert.ok(pitfalls.length >= 2 && pitfalls.every(p => p.trim()), id + ' 缺少常见误区')
  const snippet = codeFor(id, lesson.source)
  const model = modelRun(lesson)
  assert.ok(model.events.length >= 3, id + ' 模拟步骤不足')
  inspectEvents(id, model.events, snippet)
  let modelCount = model.events.length
  const sources = new Map()
  if (group === 'pool') {
    modelCount = 0
    for (const preset of Object.keys(presets)) {
      const options = poolDefaults(preset)
      const configured = codeFor('pool-' + preset, configuredPoolSource(lesson.source, options))
      const timeline = poolTimeline(options)
      inspectEvents(id, timeline, configured)
      modelCount += timeline.length
      sources.set(preset, configured)
    }
  } else if (group === 'aqs') {
    modelCount = 0
    for (const mode of ['exclusive', 'shared']) {
      const events = scriptedAqs(mode)
      inspectEvents(id, events, snippet)
      modelCount += events.length
    }
  } else if (group === 'collections') {
    for (const edge of ['min', 'max']) {
      const options = Object.fromEntries(collectionOptions[id].map(o => [o.key, o[edge]]))
      const configured = codeFor(id + '-' + edge, configuredCollectionSource(lesson, options))
      assert.equal(configured.lines.length, snippet.lines.length, id + ' 参数替换破坏行号')
      inspectEvents(id, model.events, configured)
    }
  }
  const records = manifest.records.filter(r => r.id === id)
  assert.equal(records.length, simulationOnly ? 0 : group === 'pool' ? Object.keys(presets).length : 1,
    id + ' 缺少真实记录或有重复记录')
  let eventCount = 0
  let toolCount = 0
  for (const item of records) {
    assert.match(item.key, /^[a-z0-9-]+$/)
    assert.equal(item.file, item.key + '.json')
    const bytes = readFileSync(join(recordsDir, item.file))
    assert.equal(bytes.length, item.bytes, item.file + ' 大小不符')
    assert.equal(createHash('sha256').update(bytes).digest('hex'), item.sha256, item.file + ' 摘要不符')
    const run = readRecording(JSON.parse(bytes.toString('utf8')), new Set([id]))
    assert.equal(run.eventCount, item.eventCount)
    assert.ok(run.samples.length >= 2, id + ' 监控样本不足')
    assert.match(run.environment.java, /^21[.+]/)
    assert.equal(run.environment.recorder, manifest.recorder)
    environments.add(run.environment.recorder + ' · ' + run.environment.java)
    const variant = group === 'pool' ? sources.get(run.options.preset) : snippet
    if (group === 'pool') assert.equal(item.key, 'pool-' + run.options.preset)
    else assert.equal(item.key, id)
    assert.ok(variant, item.file + ' 缺少对应的示例')
    eventCount += run.events.length
    toolCount += inspectEvents(id, run.events, variant, true)
  }
  rows.push({ id, group, title: lesson.title, recordCount: records.length, eventCount, modelCount, toolCount,
    explained: snippet.explained, questions: questions.length, pitfalls: pitfalls.length })
}

function compileAll() {
  const lib = join(root, 'worker/build/install/worker/lib')
  assert.ok(existsSync(lib), '需要先执行 gradlew :worker:installDist')
  const jars = readdirSync(lib).filter(f => f.endsWith('.jar'))
  assert.ok(jars.some(f => f.startsWith('jol-core-')), '缺少 JOL 依赖')
  const cache = join(root, '.cache')
  mkdirSync(cache, { recursive: true })
  const staging = mkdtempSync(join(cache, 'lessons-'))
  try {
    for (const [key, code] of examples) {
      const type = code.match(/^public\s+(?:(?:final|abstract|sealed)\s+)*(?:class|record|interface|enum)\s+([\w$]+)/m)?.[1] ?? 'Demo'
      const dir = join(staging, key)
      mkdirSync(dir)
      writeFileSync(join(dir, type + '.java'), code + '\n')
    }
    const result = spawnSync(java, ['-Xmx128m', '-XX:ActiveProcessorCount=4', '-Dfile.encoding=UTF-8', '-Dstdout.encoding=UTF-8',
      '-cp', jars.map(f => join(lib, f)).join(delimiter), join(root, 'scripts/verify-lessons/CompileLessons.java'), staging],
    { cwd: root, encoding: 'utf8', timeout: 60_000, maxBuffer: 1024 * 1024, windowsHide: true })
    if (result.error) throw result.error
    if (result.status !== 0) throw new Error('JDK 21 编译未通过\n' + result.stderr)
    const [count, version, javaHome] = result.stdout.trim().split(/\r?\n/)
    assert.equal(Number(count), examples.size)
    return { version, javaHome, count: Number(count) }
  } finally {
    rmSync(staging, { recursive: true, force: true, maxRetries: 3 })
  }
}

const compiled = compileAll()
const { refs, runtime } = await verifyReferences(chosen, { javaHome: compiled.javaHome, online: args.online, refresh })
for (const [i, ref] of refs.entries()) {
  assert.equal(ref.url, reference(chosen[i]), ref.id + ' UI 跳转与核验链接不一致')
  rows[i].ref = ref
  rows[i].runtimeLine = runtime.get(ref.id)
}
const output = report({ rows, compiled, environments, manifest })
const path = join(root, 'EXPERIMENT_COVERAGE.md')
if (args.write) writeFileSync(path, output)
if (args.check && readFileSync(path, 'utf8').replaceAll('\r\n', '\n') !== output) {
  throw new Error('覆盖表已变更，请重新运行 --write')
}
const sum = key => rows.reduce((n, row) => n + row[key], 0)
console.log('核验通过 · ' + rows.length + ' 项课件 · ' + examples.size + ' 份源码编译 · '
  + sum('recordCount') + ' 份真实回放 · ' + sum('eventCount') + ' 个录制事件 · ' + sum('modelCount') + ' 步模拟')
console.log('JDK ' + compiled.version + ' · ' + runtime.size + ' 处 src.zip 声明已匹配 · '
  + (args.online ? '已联网核对全部官方链接' : '使用已核验的 GA 和官方规范凭据'))
