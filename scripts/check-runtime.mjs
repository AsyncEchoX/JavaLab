/** Integration tests for JavaLab's public application contract using an isolated test profile. */
import assert from 'node:assert/strict'
import {mkdir,mkdtemp,readdir} from 'node:fs/promises'
import {resolve,join} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import {startBackend,execute,root} from './backend.mjs'

const cache=resolve(root,'.cache')
await mkdir(cache,{recursive:true})
const data=await mkdtemp(join(cache,'服务验证 目录-'))
const server=await startBackend({data})
const headers={'X-JavaLab-Session':server.token,'Content-Type':'application/json'}
const notebook=server.url+'/api/notebook'
async function requestStatus(expected,url=notebook,opts={}) {
  const res=await fetch(url,{signal:AbortSignal.timeout(6000),...opts})
  assert.equal(res.status,expected,url)
  if(expected===200)return res.json()
  await res.body?.cancel()
}

async function denied(message,code) {
  return new Promise((accept,reject)=>{
    const socket=new WebSocket(server.url.replace('http:','ws:')+'/events')
    const alarm=setTimeout(()=>{socket.close();reject(new Error('会话检查超时'))},6000)
    socket.onopen=()=>socket.send(message)
    socket.onmessage=()=>reject(new Error('未授权会话不应返回任何实验数据'))
    socket.onclose=e=>{
      clearTimeout(alarm)
      if (e.code!==code) reject(new Error('关闭代码错误 '+e.code))
      else accept()
    }
  })
}
async function scratchIsEmpty(){
  const dir=join(data,'runs')
  for(let i=0;i<80;i++){
    const items=await readdir(dir).catch(error=>{if(error.code==='ENOENT')return [];throw error})
    if(items.length===0)return
    await delay(100)
  }
  throw new Error('断开后实验子目录未被清理')
}

try {
  await requestStatus(401)
  await requestStatus(401,server.url+'/api/source?path=java/util/HashMap.java')
  await requestStatus(403,notebook,{headers:{...headers,Origin:'https://example.invalid'}})
  await requestStatus(400,notebook+'/cas',{headers,method:'PUT',body:JSON.stringify({note:'a'.repeat(12001),favorite:false})})
  await requestStatus(413,notebook+'/cas',{headers,method:'PUT',body:JSON.stringify({note:'a'.repeat(100001),favorite:false})})
  const entry={note:'这是功能测试的本机笔记 🧪',favorite:true}
  assert.deepEqual(await requestStatus(200,notebook+'/cas',{headers,method:'PUT',body:JSON.stringify(entry)}),entry)
  assert.deepEqual(await requestStatus(200,notebook,{headers}),{cas:entry})
  await denied(JSON.stringify({token:'invalid',experimentId:'cas',options:{}}),1008)
  await denied('invalid JSON',1007)
  await scratchIsEmpty()

  let interrupted=false
  try {
    const result=await execute(server,'pool',{preset:'slow'},(type,_,socket)=>{
      if(type==='event'&&!interrupted){interrupted=true;socket.close()}
    })
    assert.equal(result.status,'cancelled')
  } catch(error) {
    assert.match(error.message,/实验被中断/)
  }
  assert.ok(interrupted)
  await scratchIsEmpty()
  const cas=await execute(server,'cas')
  assert.equal(cas.status,'completed')
  assert.equal(cas.events.at(-1).view.value,2)
  assert.ok(!JSON.stringify(cas).includes(entry.note))
  assert.ok(!JSON.stringify(cas).includes(server.token))
  await scratchIsEmpty()
  console.log('本机来源限制、会话、SQLite 边界、断线清理与恢复通过')
} finally {
  await server.close()
}

const reopened=await startBackend({data})
try{
  const headers={'X-JavaLab-Session':reopened.token}
  assert.notEqual(reopened.token,server.token)
  await requestStatus(401,reopened.url+'/api/notebook',{headers:{'X-JavaLab-Session':server.token}})
  const result=await requestStatus(200,reopened.url+'/api/notebook',{headers})
  assert.equal(result.cas.favorite,true)
  let stopped=false
  await execute(reopened,'pool',{preset:'slow'},type=>{
    if(type==='event'&&!stopped){stopped=true;void reopened.close()}
  }).catch(error=>{
    // HTTP upgrade succeeded and an actual worker event must precede any connection error.
    assert.ok(stopped)
    assert.match(error.message,/实验被中断|WebSocket 连接失败/)
  })
  assert.ok(stopped)
  await reopened.close()
  await scratchIsEmpty()
  console.log('跨进程保存、会话轮换与父进程退出清理通过')
} finally {await reopened.close()}
