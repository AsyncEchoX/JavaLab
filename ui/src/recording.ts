import type { LabEvent, Lesson, Variables } from './types'
import {poolError,poolDefaults,type Preset,type PoolConfig} from './models/pool'
import {isCollectionId,isCollectionView} from './lessons/collectionModel'
import {isJvmView} from './lessons/jvmModel'
import catalog from '../../catalog.json'

export type Sample = {
  atMs: number; heapUsed: number; heapCommitted: number; nonHeapUsed: number; threads: number
  peak: number; daemon: number; classes: number; gcCount: number; gcMs: number; cpuMs?: number
}
export type GcRow = {
  raw:string; uptimeMs?:number; phase?:string; pauseMs?:number; before?:number; after?:number; capacity?:number; id?:number
}
export type Environment = {
  os: string; osVersion: string; arch: string; java: string; vm: string; vendor: string
  processors: number; heapMaxBytes: number; collectors: string[]; flags: string[]
  recorder?: string; cpuModel?: string; memoryLimitBytes?: number; zone?: string; commit?:string; workflow?:string
}
export type Run = {
  schema: 1; runId: string; experimentId: string; origin: 'cloud'|'local'|'model'|'import'
  options: Variables; startedAt?: string; durationMs?: number; eventCount?: number
  status: 'running'|'completed'|'failed'|'timeout'|'cancelled'|'busy'|'invalid'|'output-limit'
  limits?: {heapMb:number; timeoutMs:number; workers:number; bytes:number}
  environment?: Environment; error?:string
  events: LabEvent[]; samples: Sample[]; gc: GcRow[]; diagnostics: string[]
}
export type ManifestRecord = {id:string;key:string;file:string;sha256:string;bytes:number;eventCount:number;durationMs:number}
export type Manifest = {schema:1;startedAt:string;recorder:string;origin:string;records:ManifestRecord[]}
export const byteSize = (n:number) => n < 1024 ? n + ' B' : n < 1024*1024 ? (n/1024).toFixed(1) + ' KiB' :
  n<1073741824?(n/1048576).toFixed(1) + ' MiB':(n/1073741824).toFixed(1)+' GiB'
export const time = (ms:number) => ms < 1000 ? ms.toFixed(1) + ' ms' : (ms/1000).toFixed(2) + ' s'
export const runKey = (id:string, preset:string) => id === 'pool' ? 'pool-' + preset : id

export function modelRun(lesson:Lesson, alternate?:LabEvent[], options:Variables = {}):Run {
  const events = alternate ?? lesson.steps?.map((s,i)=>({
    seq:i+1, atMs:i*800, kind:'model', actor:s.actor ?? '教学模型', message:s.message, line:s.line,
    vars:s.vars, threads:s.threads ?? {}, view:s.view
  })) ?? []
  return {schema:1, runId:'model-' + lesson.id, experimentId:lesson.id, origin:'model', options,
    events, eventCount:events.length, durationMs:events.at(-1)?.atMs, status:'completed', samples:[], gc:[], diagnostics:[]}
}

const object = (x:unknown):x is Record<string,unknown> => x !== null && typeof x === 'object' && !Array.isArray(x)
const finite = (x:unknown):x is number => typeof x === 'number' && Number.isFinite(x)
const str = (x:unknown):x is string => typeof x === 'string'
const strings = (x:unknown) => Array.isArray(x) && x.every(str)
const scalarMap = (x:unknown):x is Variables => object(x) && Object.values(x).every(v=>str(v)||finite(v)||typeof v==='boolean')
const positive=(x:unknown)=>finite(x)&&x>0
const nonnegative=(x:unknown)=>finite(x)&&x>=0
const simulationOnly=new Set(catalog.simulation)
const jvmExperiments=new Set(catalog.jvm)

function validateTree(value:unknown, depth=0) {
  if (depth > 24) throw new Error('记录结构过深')
  if (value && typeof value === 'object') {
    if (Object.keys(value).length > 4096) throw new Error('记录字段过多')
    for (const [key,child] of Object.entries(value)) {
      if (key === '__proto__' || key === 'prototype' || key === 'constructor') throw new Error('记录包含保留字段')
      validateTree(child,depth+1)
    }
  }
  if (typeof value === 'number' && !finite(value)) throw new Error('记录中有非法数值')
}

export function readRecording(data:unknown, ids:Set<string>, fromFile=false): Run {
  validateTree(data)
  if (!object(data) || data.schema!==1 || !str(data.runId) || !str(data.experimentId) || !ids.has(data.experimentId)
    || !scalarMap(data.options) || data.status!=='completed' || !Array.isArray(data.events) || !data.events.length
    || data.events.length>1500 || data.eventCount!==data.events.length || !nonnegative(data.durationMs)
    || !str(data.startedAt) || Number.isNaN(Date.parse(data.startedAt)))
    throw new Error('记录版本、实验编号或事件数量不合法')
  if (simulationOnly.has(data.experimentId)||!['cloud','local','import'].includes(String(data.origin)))
    throw new Error('只有完整的真实实验记录可以导入')
  if (data.experimentId!=='pool' && data.options.preset!==undefined)
    throw new Error('非线程池记录含有场景参数')
  if (data.experimentId!=='bytecode' && data.options.source!==undefined)
    throw new Error('只有字节码分析可以携带自定义源代码')
  if(data.experimentId==='pool') {
    const preset=(data.options.preset??'burst') as Preset
    if(typeof preset!=='string'||poolError({...poolDefaults(preset),...data.options} as PoolConfig))throw new Error('回放线程池参数无效')
  }
  if(data.options.source!==undefined && (!str(data.options.source)||new TextEncoder().encode(data.options.source).length>16_384))throw new Error('回放源码超过 16 KiB')
  let lastTime = 0
  for (const [i,e] of data.events.entries()) {
    if (!object(e) || e.seq!==i+1 || !finite(e.atMs) || e.atMs < lastTime || !str(e.message) || !str(e.actor)
      || !str(e.kind) || !scalarMap(e.vars) || !object(e.threads) || !Object.values(e.threads).every(str) ||
      !finite(e.line) || !Number.isInteger(e.line) || e.line<0) throw new Error('无效事件 #' + (i+1))
    if(fromFile && isCollectionId(data.experimentId) && !isCollectionView(e.view,data.experimentId))
      throw new Error('集合快照无效')
    if(fromFile && data.experimentId==='pool'){
      const v=e.view
      const id=(n:unknown)=>finite(n)&&Number.isInteger(n)&&n>0&&n<=32
      if(!object(v)||!Array.isArray(v.workers)||v.workers.length>16||
        !v.workers.every(w=>object(w)&&str(w.name)&&(w.task===null||id(w.task))&&str(w.state)&&finite(w.uses))||
        ![v.queue,v.completed,v.failed,v.rejected,v.dropped].every(a=>Array.isArray(a)&&a.length<=128&&a.every(id))||
        ![v.task,v.callerTask].every(t=>t===null||id(t))||
        ![e.vars.active,e.vars.queued,e.vars.max,e.vars.core,e.vars.taskCount,e.vars.avgWaitMs,e.vars.throughput,e.vars.queueCapacity].every(nonnegative))
        throw new Error('线程池记录缺少有效快照')
    }
    if(fromFile&&data.experimentId==='cas'){
      const v=e.view
      if(!object(v)||!finite(v.value)||!Array.isArray(v.attempts)||v.attempts.length>12||
        !v.attempts.every(a=>object(a)&&str(a.actor)&&finite(a.expected)&&finite(a.next)&&str(a.result)))throw new Error('CAS 记录缺少有效快照')
    }
    if(fromFile&&data.experimentId==='aqs'){
      const v=e.view
      if(!object(v)||!finite(v.state)||!(v.owner===null||str(v.owner))||!strings(v.queue)||!strings(v.condition))throw new Error('同步队列快照无效')
    }
    // Limit and recovery events deliberately carry scalar data only. No object graph
    // is allocated for the failure frame immediately after an OOM or stack overflow.
    const scalarFailure=e.view===undefined&&(data.experimentId==='oom'&&e.kind==='oom-caught'||
      data.experimentId==='stack-overflow'&&['stack-limit','stack-overflow','stack-recovered'].includes(e.kind))
    if(fromFile&&!scalarFailure&&(jvmExperiments.has(data.experimentId)||e.kind==='jfr')) {
      if (!isJvmView(e.view))throw new Error(e.kind==='jfr'?'JFR 事件格式无效':'JVM 快照无效')
      if ((e.kind==='jfr')!==(e.view.type==='jfr')||e.kind==='jfr'&&!['jit','g1'].includes(data.experimentId))
        throw new Error('JFR 事件与专题不匹配')
    }
    lastTime=e.atMs
  }
  const env = data.environment, lim = data.limits
  if (!object(env) || ![env.os,env.osVersion,env.arch,env.java,env.vendor,env.vm].every(str) ||
    !positive(env.processors) || !positive(env.heapMaxBytes) || !strings(env.flags) || !strings(env.collectors)
    || ![env.recorder,env.cpuModel,env.zone,env.commit,env.workflow].every(v=>v===undefined||str(v))
    || !(env.memoryLimitBytes===undefined||positive(env.memoryLimitBytes))
    || !object(lim) || ![lim.heapMb,lim.workers,lim.timeoutMs,lim.bytes].every(positive)) throw new Error('执行环境信息缺失')
  if (!Array.isArray(data.samples) || !data.samples.every(s=>object(s) &&
      [s.atMs,s.heapUsed,s.heapCommitted,s.nonHeapUsed,s.threads,s.peak,s.daemon,s.classes,s.gcCount,s.gcMs].every(finite)
      && (s.cpuMs===undefined||finite(s.cpuMs)))
    || !Array.isArray(data.gc) || !data.gc.every(g=>object(g) && str(g.raw) && [g.uptimeMs,g.id,g.before,g.after,g.pauseMs].every(v=>v===undefined||finite(v)) &&
      (g.phase===undefined || (str(g.phase) && [g.pauseMs,g.before,g.after,g.capacity].every(finite))))
    || !strings(data.diagnostics)) throw new Error('监测记录格式不正确')
  if (!fromFile && data.origin!=='cloud') throw new Error('内置回放缺少云端来源标记')
  return {...data,origin:fromFile?'import':'cloud'} as Run
}

let manifest:Promise<Manifest>|undefined
export async function builtIn(id:string,preset:string) {
  manifest ??= fetch('/recordings/index.json').then(r=>{
    if (!r.ok) throw new Error('未找到内置实验记录')
    return r.json()
  }).catch(e=>{manifest=undefined; throw e})
  const item = (await manifest).records.find(r=>r.key===runKey(id,preset))
  if (!item || item.id!==id || item.file!==item.key+'.json') throw new Error('找不到这项实验的录制文件')
  const response = await fetch('/recordings/'+item.file)
  if (!response.ok) throw new Error('无法读取离线记录')
  const bytes = await response.arrayBuffer()
  if (bytes.byteLength!==item.bytes || await digest(bytes)!==item.sha256) throw new Error('录制文件校验失败，请重新导入')
  return readRecording(JSON.parse(new TextDecoder().decode(bytes)),new Set([id]))
}

async function digest(bytes:ArrayBuffer) {
  const raw = new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))
  return [...raw].map(x=>x.toString(16).padStart(2,'0')).join('')
}

export async function importRecords(file:File, ids:Set<string>):Promise<Map<string,Run>> {
  if (file.size>16*1024*1024) throw new Error('导入文件不能超过 16 MiB')
  const raw = new Uint8Array(await file.arrayBuffer())
  const records = new Map<string,Run>()
  const parse = (data:Uint8Array) => {
    const run=readRecording(JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(data)),ids,true)
    const key=runKey(run.experimentId,String(run.options.preset ?? 'burst'))
    if (records.has(key)) throw new Error('重复的实验文件')
    records.set(key,run)
  }
  if (file.name.toLowerCase().endsWith('.json')) parse(raw)
  else {
    const {Unzip,UnzipInflate} = await import('fflate')
    let total=0
    const entries = new Map<string,Uint8Array>()
    const stream = new Unzip(entry=>{
      if (!/^(?:recordings\/)?[a-z0-9-]+\.json$/.test(entry.name)) return
      const name = entry.name.split('/').at(-1)!
      if (entries.size>=120 || entries.has(name) || (entry.originalSize ?? 0)>8*1024*1024)
        throw new Error('压缩包包含过多文件、重复名称或超大记录')
      const chunks:Uint8Array[]=[]
      let size=0
      entry.ondata = (err,chunk,final)=>{
        if (err) throw err
        total+=chunk.length
        size+=chunk.length
        if (size>8*1024*1024 || total>32*1024*1024) throw new Error('解压数据超过上限')
        chunks.push(chunk)
        if (final) {
          const full = new Uint8Array(size)
          let offset=0
          for (const part of chunks) {full.set(part,offset); offset+=part.length}
          entries.set(name,full)
        }
      }
      entry.start()
    })
    stream.register(UnzipInflate)
    for (let i=0;i<raw.length;i+=8192) stream.push(raw.subarray(i,i+8192),i+8192>=raw.length)
    const index = entries.get('index.json')
    if (!index) throw new Error('压缩包缺少 index.json')
    const list:Manifest=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(index))
    if (!list||list.schema!==1||!Array.isArray(list.records)||list.records.length>119) throw new Error('无效的回放索引')
    const filenames=new Set<string>()
    for (const entry of list.records) {
      if (!entry||!str(entry.key)||!str(entry.id)||entry.file!==entry.key+'.json'||!ids.has(entry.id)||filenames.has(entry.file))
        throw new Error('回放索引的文件名或实验编号无效')
      filenames.add(entry.file)
      const data=entries.get(entry.file)
      if (!data || data.byteLength!==entry.bytes || await digest(data.buffer as ArrayBuffer)!==entry.sha256) throw new Error('文件完整性检查失败')
      parse(data)
      const decoded=records.get(entry.key)
      if(!decoded||decoded.experimentId!==entry.id||decoded.eventCount!==entry.eventCount||decoded.durationMs!==entry.durationMs)
        throw new Error('回放索引与实际事件不一致')
    }
    if(filenames.size!==entries.size-1)throw new Error('压缩包存在未列入索引的记录')
  }
  if (!records.size) throw new Error('文件中没有完整记录')
  return records
}

export function initialFrame(run:Run):number {
  const targets:Record<string,string>={
    pool:'reject',aqs:'signal',cas:'cas','jvm-stack':'frame-return',hashmap:'put',
    bytecode:'model-step','stack-frame':'model-step',locals:'model-step','operand-stack':'model-step','method-call':'model-step'
  }
  const id=run.experimentId
  if(id==='thread-state') return Math.min(2,run.events.length-1)
  return Math.max(0,run.events.findIndex(e=>e.kind===targets[id]))
}

// In teaching mode simultaneous operations remain individually inspectable. Original timestamps stay visible.
export function delayBetween(a:LabEvent,b:LabEvent,teaching:boolean,speed:number) {
  const real=Math.max(0,b.atMs-a.atMs)
  return (teaching?Math.min(1800,Math.max(520,real)):real)/speed
}
