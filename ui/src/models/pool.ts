import type {LabEvent, Variables} from '../types'

export const presets = {
  burst:'突发流量', slow:'慢任务', saturation:'队列饱和', exception:'线程异常', shutdown:'优雅关闭'
}
export type Preset=keyof typeof presets
export const queues=['ArrayBlockingQueue','LinkedBlockingQueue','SynchronousQueue'] as const
export const policies=['AbortPolicy','CallerRunsPolicy','DiscardPolicy','DiscardOldestPolicy'] as const
export type PoolConfig={
  preset:Preset; corePoolSize:number; maximumPoolSize:number; keepAliveTime:number; allowCoreThreadTimeOut:boolean
  queueType:typeof queues[number]; queueCapacity:number; submitInterval:number; taskDuration:number; taskCount:number
  rejectionPolicy:typeof policies[number]
}
export type PoolViewData={
  preset:Preset; queue:number[]; workers:{name:string;task:number|null;uses:number;state:string}[]
  task:number|null;callerTask:number|null;completed:number[];failed:number[];rejected:number[];dropped:number[]
  shutdown:boolean
}
export const poolNumbers = [
  ['corePoolSize','核心线程数',0,4],['maximumPoolSize','最大线程数',1,4],
  ['keepAliveTime','空闲存活时间 (ms)',0,1500],['queueCapacity','工作队列容量',1,32],
  ['submitInterval','提交间隔 (ms)',0,500],['taskDuration','任务耗时 (ms)',20,1000],
  ['taskCount','任务数量',1,32]
] as const
export function poolDefaults(preset:Preset):PoolConfig {
  const changes:Record<Preset,Partial<PoolConfig>>={
    burst:{},
    slow:{corePoolSize:1,maximumPoolSize:2,queueType:'LinkedBlockingQueue',taskDuration:850,taskCount:8,submitInterval:140},
    saturation:{corePoolSize:1,maximumPoolSize:2,queueCapacity:2,taskDuration:580,taskCount:10,submitInterval:20,rejectionPolicy:'CallerRunsPolicy'},
    exception:{taskCount:8,submitInterval:95,taskDuration:350},
    shutdown:{taskCount:10,submitInterval:85,taskDuration:500}
  }
  return {preset,corePoolSize:2,maximumPoolSize:4,keepAliveTime:480,allowCoreThreadTimeOut:false,
    queueType:'ArrayBlockingQueue',queueCapacity:3,submitInterval:45,taskDuration:420,taskCount:12,
    rejectionPolicy:'AbortPolicy',...changes[preset]}
}

export function poolError(c:PoolConfig):string {
  if (typeof c.allowCoreThreadTimeOut!=='boolean' || typeof c.preset!=='string' || !Object.hasOwn(presets,c.preset) || !queues.includes(c.queueType) || !policies.includes(c.rejectionPolicy)) return '队列、拒绝策略或场景无效'
  for(const [key,label,min,max] of poolNumbers) {
    if (!Number.isInteger(c[key])||c[key]<min||c[key]>max) return label+' 需是 '+min+' 至 '+max+' 的整数'
  }
  if (c.corePoolSize>c.maximumPoolSize) return '核心线程数不能超过最大线程数'
  if (c.allowCoreThreadTimeOut&&!c.keepAliveTime) return '允许核心线程超时时，空闲存活时间应大于 0'
  if(c.queueType==='SynchronousQueue'&&c.rejectionPolicy==='DiscardOldestPolicy')return 'SynchronousQueue 无队首可丢弃，请更换拒绝策略'
  const estimate=(c.taskCount-1)*c.submitInterval+Math.ceil(c.taskCount/Math.max(1,c.corePoolSize))*c.taskDuration+c.keepAliveTime
  return estimate>9500?'预计耗时上限 '+estimate+' ms 超出 9500 ms，请减少任务数、间隔或耗时':''
}

type Worker = {name:string;task:number|null;uses:number;deadline:number;idleSince:number}
const round=(n:number)=>Math.round(n*100)/100

/**
 * A discrete-event teaching scheduler. At the same timestamp, completions precede arrivals.
 * A ready worker consumes its offered task immediately. No scheduler latency is invented.
 */
export function poolTimeline(c:PoolConfig):LabEvent[] {
  const error=poolError(c)
  if (error) throw new Error(error)
  const cap=c.queueType==='SynchronousQueue'?0:c.queueCapacity
  const keep=c.allowCoreThreadTimeOut?0:c.corePoolSize
  const shutdownLine=c.preset==='shutdown'?20:25
  const events:LabEvent[]=[], workers:Worker[]=[], submittedAt:number[]=[]
  const queue:number[]=[],completed:number[]=[],failed:number[]=[],rejected:number[]=[],dropped:number[]=[]
  let now=0, arrivals=0, serial=0, next=0, started=0, waited=0, shutdown=false, settledAt=0
  let callerTask:number|null=null, callerEnd=Infinity
  const publish=(kind:string,actor:string,message:string,line:number,task:number|null=null)=>{
    // Snapshots represent the boundaries of the actions. Only between them does the task sleep.
    const slots=workers.map(w=>({
      name:w.name,task:w.task,uses:w.uses,
      state:kind==='create'&&w===workers.at(-1)?'NEW':w.name===actor?'RUNNABLE':
        w.task!==null||workers.length>keep?'TIMED_WAITING':'WAITING'
    }))
    const view:PoolViewData={preset:c.preset,workers:slots,queue:[...queue],task,callerTask,completed:[...completed],
      failed:[...failed],rejected:[...rejected],dropped:[...dropped],shutdown}
    const vars:Variables={active:slots.filter(w=>w.task!==null).length,core:c.corePoolSize,max:c.maximumPoolSize,poolSize:slots.length,queued:queue.length,
      submitted:arrivals,completed:completed.length,rejected:rejected.length,failed:failed.length,dropped:dropped.length,
      avgWaitMs:started?round(waited/started):0,throughput:completed.length?round(1000*completed.length/Math.max(1,settledAt||now)):0,
      queueCapacity:cap,queueType:c.queueType,rejectionPolicy:c.rejectionPolicy,keepAliveTime:c.keepAliveTime,
      allowCoreThreadTimeOut:c.allowCoreThreadTimeOut,submitInterval:c.submitInterval,taskDuration:c.taskDuration,taskCount:c.taskCount}
    const mainRunnable=callerTask===null&&arrivals<c.taskCount&&c.submitInterval===0
    events.push({seq:events.length+1,atMs:now,kind,actor,message,line,vars,view,
      threads:{main:mainRunnable?'RUNNABLE':'TIMED_WAITING',...Object.fromEntries(slots.map(w=>[w.name,w.state])),[actor]:'RUNNABLE'}})
  }
  const addWorker=(creator='main')=>{
    const w:Worker={name:'W-'+(++serial),task:null,uses:0,deadline:Infinity,idleSince:now}
    workers.push(w)
    publish('create',creator,(creator==='main'?'创建 ':creator+' 退出前补建 ')+w.name+'，尚未 start',7)
    return w
  }
  const start=(w:Worker,id:number)=>{
    waited+=now-submittedAt[id]
    started++
    w.task=id
    w.uses++
    w.deadline=now+c.taskDuration
    publish(w.uses===1?'start':'reuse',w.name,(w.uses===1?'开始执行':'复用线程执行')+' #'+id+'，等待 '+(now-submittedAt[id])+' ms',14,id)
  }
  const drainToIdle=()=>{
    while (queue.length) {
      const idle=workers.find(w=>w.task===null)
      if (!idle) break
      const id=queue.shift()!
      publish('dequeue',idle.name,'从队首取出 #'+id,4,id)
      start(idle,id)
    }
  }
  const retire=(w:Worker,why:string,line:number)=>{
    workers.splice(workers.indexOf(w),1)
    publish('retire',w.name,why+'，从池中移除 '+w.name,line)
  }
  const drop=(id:number,why:string)=>{
    dropped.push(id)
    publish('drop','main',why+'，丢弃 #'+id,c.rejectionPolicy==='AbortPolicy'?19:7,id)
  }
  const close=()=>{
    shutdown=true
    publish('shutdown','main','调用 shutdown，继续处理已接收的任务',shutdownLine)
  }
  const submit=(id:number)=>{
    submittedAt[id]=now
    publish('submit','main','提交任务 #'+id,13,id)
    if (!shutdown) {
      if (workers.length<c.corePoolSize) {start(addWorker(),id); return}
      if (queue.length<cap) {
        queue.push(id)
        publish('enqueue','main','工作队列接收 #'+id,4,id)
        if (!workers.length) addWorker()
        drainToIdle()
        return
      }
      const idle=workers.find(w=>w.task===null)
      if (idle&&cap===0) {
        publish('enqueue','main','将 #'+id+' 直接移交给等待者，不占用队列空间',4,id)
        publish('dequeue',idle.name,'直接接手 #'+id,4,id)
        start(idle,id)
        return
      }
      if (workers.length<c.maximumPoolSize) {start(addWorker(),id);return}
    }
    rejected.push(id)
    publish('reject','main',(shutdown?'线程池已关闭':'工作线程与队列均已饱和')+'，#'+id+' 触发 '+c.rejectionPolicy,7,id)
    if (shutdown || c.rejectionPolicy==='AbortPolicy'||c.rejectionPolicy==='DiscardPolicy') drop(id,shutdown?'关闭后拒绝':c.rejectionPolicy)
    else if (c.rejectionPolicy==='CallerRunsPolicy') {
      callerTask=id;callerEnd=now+c.taskDuration;started++
      publish('caller-runs','main','提交线程执行 #'+id+'，下一次提交延后',7,id)
    } else {
      drop(queue.shift()!,'移出队首')
      queue.push(id)
      publish('enqueue','main','重试后 #'+id+' 成功入队',4,id)
    }
  }
  publish('pool-open','main','离散事件模型。相同时刻先完成任务再提交，忽略操作系统调度耗时',5)
  for(let step=0;step<500;step++) {
    const done=completed.length+dropped.length===c.taskCount
    if (done && !settledAt) {
      settledAt=now
      publish('drain','main','已提交的任务都有结果',23)
    }
    if (shutdown||done&&workers.length<=keep) {
      if (!shutdown) close()
      if (!queue.length) for (const w of [...workers]) if(w.task===null) retire(w,'关闭回收',shutdownLine)
      if (done) break
    }
    const idle=workers.filter(w=>w.task===null).sort((a,b)=>a.idleSince-b.idleSince)[0]
    const expiry=idle&&workers.length>keep?idle.idleSince+c.keepAliveTime:Infinity
    const finish=Math.min(...workers.map(w=>w.deadline),callerEnd)
    const arrival=arrivals<c.taskCount&&callerTask===null?next:Infinity
    now=Math.max(now,Math.min(finish,arrival,expiry))
    if (!Number.isFinite(now)) throw new Error('教学调度无法继续')
    if (finish<=now) {
      for (const w of [...workers]) {
        if (w.deadline>now) continue
        const id=w.task!
        completed.push(id)
        w.task=null;w.idleSince=now;w.deadline=Infinity
        if (c.preset==='exception'&&id===1) {
          failed.push(id)
          publish('fail',w.name,'#1 抛出异常，工作线程将异常退出',16,id)
          retire(w,'异常退出',16)
          if (!shutdown||queue.length) addWorker(w.name)
        } else publish('complete',w.name,'任务 #'+id+' 已完成',17,id)
        drainToIdle()
      }
      if (callerEnd<=now) {
        const id=callerTask!
        completed.push(id)
        callerTask=null;callerEnd=Infinity;next=now+c.submitInterval
        publish('complete','main','提交者完成任务 #'+id,17,id)
      }
    } else if (idle&&expiry<=now) retire(idle,'达到空闲超时',8)
    else {
      submit(++arrivals)
      if (c.preset==='shutdown' && arrivals===Math.ceil(c.taskCount/2)) close()
      next=now+c.submitInterval
    }
  }
  if (completed.length+dropped.length!==c.taskCount || workers.length) throw new Error('教学调度未能收尾')
  publish('terminated','main','已终止，完成 '+completed.length+' 个，丢弃 '+dropped.length+' 个',26)
  return events
}

// Keep the displayed example executable and preserve line numbers for every parameter change.
export function configuredPoolSource(source:string,c:PoolConfig) {
  const queue=c.queueType==='SynchronousQueue'?'new SynchronousQueue<>()':'new '+c.queueType+'<>('+c.queueCapacity+')'
  return source.replace('new ArrayBlockingQueue<>(3)',queue)
    .replace('三个排队位置，正在运行的任务不占它',c.queueType==='SynchronousQueue'?'直接交接任务，没有存储容量':'最多等待 '+c.queueCapacity+' 个任务，执行中的任务不占队列')
    .replace('2, 4, 480, TimeUnit',c.corePoolSize+', '+c.maximumPoolSize+', '+c.keepAliveTime+', TimeUnit')
    .replace(/核心 2，最大 4，.*/,'核心 '+c.corePoolSize+'，最大 '+c.maximumPoolSize+'，空闲时间 '+c.keepAliveTime+' ms')
    .replace('new ThreadPoolExecutor.AbortPolicy()', 'new ThreadPoolExecutor.'+c.rejectionPolicy+'()')
    .replace('创建工作线程，饱和时抛出拒绝异常','使用默认线程工厂，拒绝策略为 '+c.rejectionPolicy)
    .replace('allowCoreThreadTimeOut(false)','allowCoreThreadTimeOut('+c.allowCoreThreadTimeOut+')')
    .replace(/关闭核心超时，.*/,c.allowCoreThreadTimeOut?'所有空闲线程都可超时退出':'空闲时按核心数量保留已创建的线程')
    .replace('failFirst = false, closeEarly = false','failFirst = '+(c.preset==='exception')+', closeEarly = '+(c.preset==='shutdown'))
    .replace('i <= 12','i <= '+c.taskCount).replace('有限地提交 12','有限地提交 '+c.taskCount)
    .replace('Thread.sleep(420)','Thread.sleep('+c.taskDuration+')')
    .replace('i == 6','i == '+Math.ceil(c.taskCount/2))
    .replace('i < 12','i < '+c.taskCount).replace('Thread.sleep(45)','Thread.sleep('+c.submitInterval+')')
    .replace('Thread.sleep(1800)','Thread.sleep('+Math.max(1800,c.keepAliveTime+Math.ceil(c.taskCount/Math.max(1,c.corePoolSize))*c.taskDuration+300)+')')
}
