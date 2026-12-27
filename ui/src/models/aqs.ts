import type { LabEvent } from '../types'

export type AqsMode = 'exclusive' | 'shared'
export type AqsAction = 'try'|'enqueue'|'park'|'release'|'cancel'|'await'|'signal'
type Phase = 'failed'|'queued'|'parked'|'woken'|'transferred'
export type AqsSnapshot = {
  state:number
  owner:string|null
  queue:string[]
  condition:string[]
  mode:AqsMode
  holders:string[]
  reacquiring:string[]
  phase:Record<string,Phase>
  refLine:number
  head:boolean
}
export const actions:Record<AqsAction,string> = {
  try:'尝试获取', enqueue:'入队', park:'阻塞', release:'释放', cancel:'取消等待', await:'await', signal:'signal'
}
export const phaseNames:Record<Phase,string> = {
  failed:'申请失败',queued:'已入队',parked:'阻塞中',woken:'唤醒待试',transferred:'已转移'
}

export function startAqs(mode:AqsMode):LabEvent {
  const exclusive=mode==='exclusive'
  const initial:AqsSnapshot={mode,state:exclusive?0:2,owner:null,queue:[],condition:[],phase:{},holders:[],reacquiring:[],refLine:554,head:false}
  return describe(initial,'初始',exclusive?'互斥器尚未被持有，state 为 0':'共享同步器有两份可用许可，state 为 2',exclusive?24:47,1,'init')
}

function describe(s:AqsSnapshot,actor:string,message:string,line:number,seq:number,kind:string):LabEvent {
  const threads:Record<string,string>={}
  for(const name of ['A','B','C']) {
    threads[name]=s.condition.includes(name)||s.phase[name]==='parked'||s.phase[name]==='transferred'?'WAITING':'RUNNABLE'
  }
  return {seq,atMs:(seq-1)*760,kind,actor,message,line,
    vars:{state:s.state,mode:s.mode,owner:s.owner??'无',queued:s.queue.length,condition:s.condition.length,
      'OpenJDK 21 行号':s.refLine},
    threads,view:s}
}

export function allowed(s:AqsSnapshot,actor:string,action:AqsAction):boolean {
  const p=s.phase[actor], held=s.holders.includes(actor)
  if (s.condition.includes(actor)) return false
  switch (action) {
    case 'try':return !held && (!p || p==='woken' || p==='failed' || p==='queued' && s.queue[0]===actor)
    case 'enqueue':return p==='failed'
    case 'park':return p==='queued' && !(s.queue[0]===actor && (s.mode==='exclusive'?s.state===0:s.state>0))
    case 'release':return held
    // A signalled condition waiter must reacquire even when interrupted (21 GA L1718).
    case 'cancel':return s.queue.includes(actor) && !s.reacquiring.includes(actor)
    case 'await':return s.mode==='exclusive' && held
    case 'signal':return s.mode==='exclusive' && held && s.condition.length>0
  }
}

/**
 * An explicit three-actor teaching model, not an inspection of private JDK fields.
 * Exclusive is non-reentrant. Shared permits are balanced per actor in this example.
 * refLine references OpenJDK jdk-21+35 AbstractQueuedSynchronizer.java.
 */
export function aqsTransition(prev:LabEvent,actor:string,action:AqsAction):LabEvent {
  const s = structuredClone(prev.view as AqsSnapshot)
  if (!['A','B','C'].includes(actor) || !allowed(s,actor,action)) throw new Error('该线程当前不能执行此操作')
  const exclusive=s.mode==='exclusive'
  const next=(message:string,line:number,refLine:number,kind:string=action) => {
    s.refLine=refLine
    return describe(s,actor,message,line,prev.seq+1,kind)
  }
  const wake=()=>{
    const first=s.queue[0]
    if (!first) return ''
    const parked=s.phase[first]==='parked'||s.phase[first]==='transferred'
    if (parked) s.phase[first]='woken'
    return parked?'，唤醒 '+first+'。它仍需重新获取':'，队首 '+first+' 可以重试'
  }
  switch(action) {
    case 'try':{
      const available=exclusive?s.state===0:s.state>0
      if (!available) {
        if (s.queue.includes(actor)) {
          const check=s.phase[actor]==='woken'?'唤醒后重试':'队首复查'
          s.phase[actor]='queued'
          return next(check+(exclusive?'时互斥器已被占用':'时许可不足')+'，仍在队首，可以阻塞等待',
            exclusive?8:18,exclusive?709:707,'retry')
        }
        s.phase[actor]='failed'
        if(exclusive)return next('CAS 期望 0，当前值为 1，独占获取失败',8,568,'cas-failed')
        return next('剩余许可为 0，tryAcquireShared 直接返回 -1。未执行 CAS，state 保持为 0',18,707,'shared-failed')
      }
      const fromQueue=s.queue[0]===actor
      const resuming=s.reacquiring.includes(actor)
      if (fromQueue) s.queue.shift()
      delete s.phase[actor]
      s.reacquiring=s.reacquiring.filter(a=>a!==actor)
      s.holders.push(actor)
      if (exclusive) {s.owner=actor;s.state=1}
      else s.state--
      if (resuming) return next(actor+' 重新获得互斥器，节点成为新的 head。await 返回后还需复查业务条件',36,1718,'resume')
      const result=exclusive?actor+' 通过 CAS 把 state 从 0 改为 1，成为独占持有者':actor+' 获得一份许可，剩余 '+s.state
      return next(result+(fromQueue?'。成功的队首节点成为新的 head':'')+(!exclusive&&fromQueue?wake():''),
        exclusive?9:18,fromQueue?717:568,'acquire')
    }
    case 'enqueue':
      s.head=true
      s.queue.push(actor)
      s.phase[actor]='queued'
      return next(actor+' 通过尾指针 CAS 加入同步队列，尚未阻塞',exclusive?28:56,741)
    case 'park':
      s.phase[actor]='parked'
      return next('标记 WAITING 并复查获取条件，随后通过 LockSupport.park 等待',
        s.reacquiring.includes(actor)?36:exclusive?28:56,754)
    case 'release':
    case 'await':{
      s.holders=s.holders.filter(h=>h!==actor)
      if(exclusive){s.owner=null;s.state=0}
      else s.state++
      if(action==='await'){
        s.condition.push(actor)
        if(s.condition.length===3)return next('三个线程都在等待条件，已无人能发出 signal。回退一步，让最后一名持有者先通知其他线程',36,1559,'condition-wait')
        return next(actor+' 进入条件队列并完全释放互斥器'+wake(),36,1559,'condition-wait')
      }
      return next((exclusive?'释放互斥器，state 回到 0':'归还一个许可，state 变为 '+s.state)+wake(),exclusive?14:22,exclusive?1058:1145)
    }
    case 'cancel':{
      const first=s.queue[0]===actor
      s.queue=s.queue.filter(item=>item!==actor)
      delete s.phase[actor]
      // cleanQueue calls signalNext(head) after unlinking its cancelled successor, even if held (L797).
      const successor=first&&s.queue.length>0
      return next('取消可中断获取，清理已取消的节点'+(successor?wake():''),exclusive?29:56,successor?797:822)
    }
    case 'signal':{
      const waiter=s.condition.shift()!
      s.head=true
      s.queue.push(waiter)
      s.reacquiring.push(waiter)
      s.phase[waiter]='transferred'
      return next('将 '+waiter+' 从条件队列移到同步队列。'+actor+' 仍持有互斥器',44,1506)
    }
  }
}

export function scriptedAqs(mode:AqsMode) {
  const timeline=[startAqs(mode)]
  const actions:(readonly [string,AqsAction])[]=mode==='exclusive'?[
    ['A','try'],['B','try'],['B','enqueue'],['B','park'],['C','try'],['C','enqueue'],['C','park'],['C','cancel'],
    ['A','await'],['B','try'],['B','signal'],['B','release'],['A','try'],['A','release']
  ]:[
    ['A','try'],['B','try'],['C','try'],['C','enqueue'],['C','park'],['A','release'],['C','try'],['B','release'],['C','release']
  ]
  for (const [actor,action] of actions) timeline.push(aqsTransition(timeline.at(-1)!,actor,action))
  return timeline
}
