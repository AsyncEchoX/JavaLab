import type { Run } from './recording'
import type { Variables } from './types'

export type Entry = {note:string; favorite:boolean}
declare global {
  interface Window {
    javaLab?: {session:string; fullscreen:()=>void; openSource:(url:string)=>void; ready:()=>void; version:string;
      onFlush:(save:()=>Promise<void>)=>()=>void}
  }
}
function session() {
  return window.javaLab?.session ?? sessionStorage.getItem('javalab-session') ?? ''
}
export async function notebook<T>(key='',value?:unknown):Promise<T> {
  const result = await fetch('/api/notebook' + (key?'/'+encodeURIComponent(key):''),{
    method:value===undefined?'GET':'PUT',
    headers:{'X-JavaLab-Session':session(),'Content-Type':'application/json'},
    body:value===undefined?undefined:JSON.stringify(value),keepalive:value!==undefined
  })
  if (!result.ok) throw new Error('无法' + (value===undefined?'读取':'保存') + '本机数据（' + result.status + '）')
  return result.json()
}

export async function runtimeSource(path:string):Promise<{source:string;version:string}> {
  const r=await fetch('/api/source?path='+encodeURIComponent(path),{headers:{'X-JavaLab-Session':session()}})
  if (!r.ok) throw new Error('未找到对应的运行时源码，可查阅 OpenJDK 21 GA 参考链接')
  return r.json()
}

export function liveRun(experimentId:string,options:Variables,onUpdate:(run:Run)=>void,onError:(message:string)=>void) {
  const socket = new WebSocket('ws://' + location.host + '/events')
  let active=true, end=false, stopRequested=false, timer=0
  let run:Run={schema:1,experimentId,runId:'',options,origin:'local',status:'running',events:[],samples:[],gc:[],diagnostics:[]}
  function publish() {
    if (active) onUpdate({...run,events:[...run.events],samples:[...run.samples],gc:[...run.gc],diagnostics:[...run.diagnostics]})
    timer=0
  }
  socket.onopen=()=>{
    socket.send(JSON.stringify({token:session(), experimentId,options}))
    if (stopRequested) socket.send('stop')
  }
  socket.onmessage=({data:raw})=>{
    if (!active || end) return
    const {type,data} = JSON.parse(raw)
    if (type==='start'||type==='end') Object.assign(run,data)
    if (type==='environment') run.environment=data
    if (type==='event') run.events.push(data)
    if (type==='sample') run.samples.push(data)
    if (type==='gc') run.gc.push(data)
    if (type==='diagnostic') run.diagnostics.push(data)
    if (type==='end') {
      end=true
      window.clearTimeout(timer)
      publish()
      socket.close()
    } else if (!timer) timer=window.setTimeout(publish,34)
  }
  socket.onclose=()=>{
    window.clearTimeout(timer)
    if (active&&!end) onError('连接已中断，子 JVM 将自动清理。请重新运行实验。')
  }
  return {
    stop() { stopRequested=true; if (socket.readyState===WebSocket.OPEN) socket.send('stop') },
    dispose() {active=false; window.clearTimeout(timer); socket.close()}
  }
}
