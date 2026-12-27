import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { existsSync, mkdirSync } from 'node:fs'
import {windowsPaths} from '../desktop/windows-paths.cjs'
import { resolve, join } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'

export const root = fileURLToPath(new URL('..', import.meta.url))
export const java = process.env.JAVA_HOME ? join(process.env.JAVA_HOME, 'bin', process.platform === 'win32' ? 'java.exe' : 'java') : 'java'

export async function startBackend({ data = resolve(root, '.cache', 'dev'), recordings = resolve(root, 'recordings') } = {}) {
  const token = randomBytes(32).toString('hex')
  mkdirSync(data,{recursive:true})
  const paths=windowsPaths()
  const base=paths.map(root)
  const lib = resolve(base, 'server/build/install/server/lib')
  if (!existsSync(lib)) throw new Error('请先执行 gradlew installDist')
  const child = spawn(java, [
    '-XX:ActiveProcessorCount=4', '-Xms24m', '-Xmx160m', '-Dfile.encoding=UTF-8',
    '-Dlab.parent=true', '-Dlab.data=' + paths.map(data), '-Dlab.recordings=' + paths.map(recordings),
    '-Dlab.ui=' + resolve(base,'dist'), '-Dlab.worker=' + resolve(base,'worker/build/install/worker/lib'),
    '-cp', join(lib, '*'), 'lab.server.JavaLab'
  ], { env: { ...process.env, JAVALAB_SESSION: token }, cwd: root, windowsHide: true, stdio: ['pipe', 'pipe', 'inherit'] })
  let stopPromise
  const close = () => stopPromise ??= (async () => {
    if (child.exitCode !== null || child.signalCode || !child.pid) { paths.close(); return }
    const exit = once(child, 'exit')
    child.stdin.end()
    const kill = setTimeout(() => child.kill(), 6000)
    try { await exit } finally { clearTimeout(kill); paths.close() }
  })()
  try {
    const port = await new Promise((accept, reject) => {
      const timer = setTimeout(() => reject(new Error('本地服务启动超时')), 45_000)
      const lines = createInterface({ input: child.stdout })
      child.once('error', reject)
      child.once('exit', code => { clearTimeout(timer); reject(new Error('服务已退出 ' + code)) })
      lines.on('line', line => {
        const ready = line.match(/^JAVALAB_READY (\d+)$/)
        if (ready) { clearTimeout(timer); accept(ready[1]) }
        else process.stderr.write(line + '\n')
      })
    })
    return { url: 'http://127.0.0.1:' + port, token, close }
  } catch (error) { await close(); throw error }
}

export async function execute(backend, experimentId, options = {}, onMessage = () => {}) {
  return new Promise((accept, reject) => {
    const socket = new WebSocket(backend.url.replace('http:', 'ws:') + '/events')
    const timer = setTimeout(() => { socket.close(); reject(new Error(experimentId + ' 未在时限内返回')) }, 25000)
    const run = { events: [], samples: [], gc: [], diagnostics: [] }
    socket.onopen = () => socket.send(JSON.stringify({token: backend.token, experimentId, options}))
    socket.onmessage = ({ data: frame }) => {
      try {
        const {type, data} = JSON.parse(frame)
        if (type === 'start' || type === 'end') Object.assign(run, data)
        else if (type === 'environment') run.environment = data
        else if (type === 'event') run.events.push(data)
        else if (type === 'sample') run.samples.push(data)
        else if (type === 'diagnostic') run.diagnostics.push(data)
        else if (type === 'gc') run.gc.push(data)
        else throw new Error('未知数据帧 ' + type)
        onMessage(type, data, socket)
        if (type === 'end') { clearTimeout(timer); socket.close(); accept(run) }
      } catch (err) { clearTimeout(timer); socket.close(); reject(err) }
    }
    socket.onerror = event => { clearTimeout(timer); reject(new Error('WebSocket 连接失败 ' + event.message)) }
    socket.onclose = event => { clearTimeout(timer); if (!run.status) reject(new Error('实验被中断 ' + event.code)) }
  })
}
