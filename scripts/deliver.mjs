import {copyFile,readFile,mkdir,writeFile,open,stat} from 'node:fs/promises'
import {createReadStream} from 'node:fs'
import {createHash} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {join} from 'node:path'
import assert from 'node:assert/strict'
import {zipSync,unzipSync} from 'fflate'
import {javaEvidence,json} from './evidence.mjs'

const dir='release/artifacts'
const setup='JavaLab-Setup-x64.exe'
const portable='JavaLab-Portable-x64.zip'
const source='JavaLab-Source.zip'
const recordings='Experiment-Recordings.zip'
const report='TEST_REPORT.md'
const files=[setup,portable,source,recordings,report]
const win=await javaEvidence()
const linux=await json('artifacts/linux.json')
assert.equal(win.os,'win32')
assert.equal(win.arch,'x64')
assert.equal(linux.os,'linux')
assert.equal(linux.commit,win.commit)
assert.equal(win.commit,process.env.GITHUB_SHA)
const pkg=await json('package.json')
const manifest=await json('recordings/index.json')
const preview=await json('recordings/cas.json')
assert.equal(preview.environment.commit,win.commit)
assert.equal(manifest.records.length,linux.recordings)
const archive={'index.json':await readFile('recordings/index.json')}
for (const record of manifest.records) {
  assert.match(record.file,/^[a-z0-9-]+\.json$/)
  const bytes=await readFile(join('recordings',record.file))
  assert.equal(createHash('sha256').update(bytes).digest('hex'),record.sha256)
  const run=JSON.parse(bytes)
  assert.equal(run.environment.commit,win.commit)
  assert.equal(run.status,'completed')
  assert.equal(run.events.length,record.eventCount)
  archive[record.file]=bytes
}
const native=[]
for (const variant of ['installed','portable']){
  const result=await json('artifacts/windows-'+variant+'/smoke.json')
  assert.equal(result.version,pkg.version)
  assert.equal(result.electron,pkg.devDependencies.electron)
  assert.equal(result.platform,'win32')
  assert.equal(result.arch,'x64')
  assert.ok(result.cas.includes('AtomicInteger') && result.pool.includes('队列长度'))
  assert.equal(result.database,true)
  assert.match(result.workerOS,/^Windows/)
  assert.match(result.workerJdk,/^21\./)
  assert.equal(result.workerJdk,result.sourceJdk)
  assert.ok(result.javap&&Number(result.bytecodeResult)===42&&result.gcRows>0&&result.jfrRows>0)
  native.push('| '+(variant==='portable'?'便携版':'安装版')+' | '+result.workerOS+' | '+result.workerJdk+
    ' | 通过 | '+result.bytecodeResult+' | '+result.gcRows+' | '+result.jfrRows+' |')
}
const runUrl=process.env.GITHUB_SERVER_URL+'/'+process.env.GITHUB_REPOSITORY+'/actions/runs/'+process.env.GITHUB_RUN_ID
const stress=linux.stress
const body=[
  '# JavaLab '+pkg.version+' · Windows x64 构建验证',
  '',
  '[GitHub Actions 本次运行]('+runUrl+')  ',
  '提交 '+win.commit+'  ',
  '生成时间 '+new Date().toISOString(),
  '',
  '## 同一提交的实测结果',
  '',
  '| 环境 | Java | 服务测试 | 实验测试 |',
  '| --- | --- | ---: | ---: |',
  ...[linux,win].map(x=>'| '+x.os+' '+x.osVersion+' '+x.arch+' | '+x.java+' | '+x.server+' | '+x.worker+' |'),
  '',
  '- 两个平台 JUnit 全部通过，失败、错误及跳过均为零。',
  '- Linux 上的 TypeScript 检查、Vite 构建及 '+linux.frontend+' 项前端测试通过。浏览器检查 '+linux.ui+' 个实验并保存 '+linux.screenshots+' 张截图。',
  '- 在紧凑窗口中逐帧检查 '+linux.playbackPaths+' 条播放路径，覆盖本轮全部 '+linux.events+' 个实测事件和 '+linux.modelFrames+' 个模拟步骤。已比对时间轴、当前事件、选中日志与画面。',
  '- Linux 压力测试发起 '+stress.requests+' 次请求，启动 '+stress.launches+' 个实验 JVM 并清理 '+stress.cleanups+' 个。收到 '+stress.events+' 条实验事件和 '+stress.samples+' 条监控采样。测试包含预期的超限拒绝、取消、忙碌响应及后续恢复。',
  '- '+manifest.recorder+' 在 '+manifest.startedAt+' 开始录制，产出 '+linux.recordings+' 份记录，共 '+linux.events+' 条事件。已复核每份记录的来源提交、完成状态、事件数和 SHA-256。完整参数随 JSON 保存。',
  '- Windows Runner 使用 Electron '+pkg.devDependencies.electron+'。安装版已静默安装，便携版已解压。两者均从含中文与空格的目录启动，加载离线线程池回放、Monaco 和时间轴，运行独立子 JVM 的 CAS 实验并正常退出。',
  '',
  '## 打包后实测',
  '',
  '两种发行形式都读取了内置 JDK 源码，在隔离的测试配置中持久化中文笔记，并对输入的 Java 类完成编译、javap 反汇编和整数指令推演。GC 和 JFR 行数来自各自启动的 G1 子 JVM。',
  '',
  '| 发行形式 | 子 JVM 系统 | JDK | SQLite | 字节码推演结果 | GC 日志行 | JFR 展示行 |',
  '| --- | --- | --- | --- | ---: | ---: | ---: |',
  ...native,
  '',
  '## 平台差异与边界',
  '',
  'Windows Runner 为微软提供的托管环境，系统版本见上表。Windows 11 实机的显示缩放、驱动、SmartScreen 与安装策略仍可能不同。两个包均未进行商业代码签名。程序自带 Windows x64 JDK 21，离线回放保留 Linux 测量环境。线程调度、吞吐、GC、JFR、重排序次数及栈深度会随系统与 JDK 补丁变化。',
  '',
  '源码包包含本次录制、生成的覆盖表和这份报告。工作流另存截图及逐项压力结果。SHA256SUMS.txt 覆盖其余五个交付文件。',
  ''
].join('\n')
await mkdir(dir,{recursive:true})
for(const name of [setup,portable]){
  const file=join('release',name)
  const handle=await open(file,'r')
  try {
    const a=Buffer.alloc(2)
    await handle.read(a,0,2,0)
    assert.equal(a.toString(),name===setup?'MZ':'PK')
    assert.ok((await handle.stat()).size>50_000_000)
  } finally { await handle.close() }
  await copyFile(file,join(dir,name))
}
await writeFile(join(dir,report),body)
async function storeZip(name,entries){
  const z=zipSync(entries,{level:6})
  const expanded=unzipSync(z)
  for(const [key,value] of Object.entries(entries)) {
    assert.ok(Buffer.from(expanded[key]).equals(Array.isArray(value)?value[0]:value),'ZIP verification failed for '+key)
  }
  await writeFile(join(dir,name),z)
}
await storeZip(recordings,archive)
const paths=execFileSync('git',['ls-files','-z'],{encoding:'utf8',maxBuffer:8_000_000}).split('\0').filter(Boolean)
const tree={}
for(const path of paths){
  assert.ok(!path.startsWith('/') && !path.includes('..') && !path.startsWith('.git/'))
  const content=path===report?Buffer.from(body):await readFile(path)
  tree['JavaLab/'+path]=[content,{os:3,attrs:((path==='gradlew'?0o100755:0o100644)<<16)>>>0}]
}
tree['JavaLab/'+report]=Buffer.from(body)
await storeZip(source,tree)
let sums=''
for (const name of files){
  const file=join(dir,name)
  const hash=createHash('sha256')
  for await(const chunk of createReadStream(file))hash.update(chunk)
  sums+=hash.digest('hex')+'  '+name+'\n'
  console.log(name,(await stat(file)).size)
}
await writeFile(join(dir,'SHA256SUMS.txt'),sums)
console.log(body)
