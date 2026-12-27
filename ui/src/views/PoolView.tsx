import { ArrowDown, Check, CircleAlert, Cpu, Hourglass, Inbox, ListOrdered, Send, X } from 'lucide-react'
import { useLayoutEffect, useRef, useState } from 'react'
import type { LabEvent, VisualProps } from '../types'
import type { PoolViewData } from '../models/pool'
import { time } from '../recording'

const taskId=(n:number)=>'#'+String(n).padStart(2,'0')
// A flight is tied to an observed operation. Never interpolate across missing frames
// when the user drags the scrubber or a busy live session coalesces multiple events.
function useTransfer(event:LabEvent,events:LabEvent[],index:number) {
  const host=useRef<HTMLDivElement>(null)
  const cursor=useRef(index)
  useLayoutEffect(()=>{
    const before=cursor.current
    cursor.current=index
    const root=host.current
    if (!root||Math.abs(index-before)!==1||matchMedia('(prefers-reduced-motion: reduce)').matches)return
    const reverse=index<before
    const step=Math.max(before,index)
    const operation=events[step]
    if(!operation)return
    const id=(operation.view as PoolViewData)?.task
    if(!id)return
    const source=root.querySelector('.source-node')
    const queue=root.querySelector('.queue-body')
    const rejected=root.querySelector('.rejection-branch button')
    const worker=Array.from(root.querySelectorAll<HTMLElement>('[data-worker]')).find(n=>n.dataset.worker===operation.actor)
    const queued=()=>events.slice(0,step).some(e=>['enqueue','dequeue'].includes(e.kind)&&(e.view as PoolViewData)?.task===id)
    let from:Element|null=source
    let to:Element|null=null
    let color='var(--accent)'
    switch(operation.kind){
      case 'enqueue':
        to=root.querySelector('[data-queue-task="'+id+'"]')??queue
        color='var(--blue)'
        break
      case 'start': case 'reuse':
        from=queued()?queue:source
        to=worker??null
        break
      case 'reject':
        to=rejected
        color='var(--red)'
        break
      case 'caller-runs':
        from=rejected
        to=source
        color='var(--amber)'
        break
      case 'complete': case 'fail':
        from=operation.actor==='main'?source:worker??null
        to=root.querySelector('[data-finished="'+id+'"]')??root.querySelector('.finish-tray')
        if(operation.kind==='fail')color='var(--red)'
        break
    }
    if (!from||!to)return
    const token=root.querySelector<HTMLElement>('.task-flight')
    if(!token)return
    const base=root.getBoundingClientRect()
    const location=(element:Element)=>{
      const r=element.getBoundingClientRect()
      return 'translate('+(r.left+r.width/2-base.left)+'px, '+(r.top+r.height/2-base.top)+'px)'
    }
    token.textContent=taskId(id)
    token.style.backgroundColor=color
    const flight=token.animate([
      {transform:location(from)+' scale(.75)',opacity:0},
      {offset:.14,opacity:1},
      {offset:.8,opacity:1},
      {transform:location(to)+' scale(1)',opacity:0}
    ],{duration:300,easing:'steps(9, end)',direction:reverse?'reverse':'normal'})
    return ()=>flight.cancel()
  },[event,events,index])
  return host
}

function FlowArrow({active,red=false}:{active:boolean;red?:boolean}) {
  return <svg aria-hidden className={'flow-arrow '+(active?'flow-active ':'')+(red?'flow-red':'')} viewBox="0 0 68 30" preserveAspectRatio="none">
    <path d="M0 15H62" strokeDasharray="4 4" vectorEffect="non-scaling-stroke"/>
    <path d="m56 10 6 5-6 5" fill="none" vectorEffect="non-scaling-stroke"/>
  </svg>
}

export function PoolView({event,events,index,mode,seek}:VisualProps & {seek:(i:number)=>void}) {
  const [task,setTask]=useState<number|null>(null)
  const root=useTransfer(event,events,index)
  const view=event.view as PoolViewData
  if(!view||!Array.isArray(view.workers)||!Array.isArray(view.queue))return <div className="stage-info">这一帧没有线程池快照</div>
  const {queue,workers,completed,rejected,dropped,failed}=view
  const {vars,kind}=event
  const cap=Number(vars.queueCapacity)
  const focus=view.callerTask??(Number(vars.submitted)||null)
  const rejecting=kind==='reject'||kind==='drop'
  const accepted=kind==='start'||kind==='reuse'||kind==='dequeue'
  const status=(id:number)=>id>Number(vars.submitted)?'尚未提交':dropped.includes(id)?'已丢弃':failed.includes(id)?'异常结束':completed.includes(id)?'已完成':queue.includes(id)?'排队中':workers.some(w=>w.task===id)||view.callerTask===id?'执行中':rejected.includes(id)?'拒绝处理':'已提交'
  const pick=(id:number)=>setTask(id===task?null:id)
  const metrics=[
    ['活跃线程',String(vars.active),' / '+vars.max,'green','正在执行任务的池内线程数 / maximumPoolSize'],
    ['核心线程',String(vars.core),'','','corePoolSize 是配置，当前池内有 '+vars.poolSize+' 个线程'],
    ['队列长度',String(vars.queued),cap?' / '+cap:'','blue','工作队列中的等待任务数，直接移交时没有存储位置'],
    ['已完成',String(vars.completed),'','','含异常结束与调用者执行的任务数'],
    ['拒绝次数',String(vars.rejected),'',Number(vars.rejected)?'red':'','拒绝处理器的触发次数，实际丢弃 '+vars.dropped+' 个任务'],
    ['平均等待',Number(vars.avgWaitMs).toFixed(1),' ms','','从提交到执行入口，按已开始的任务统计'],
    ['吞吐量',Number(vars.throughput).toFixed(1),' /s','','完成任务数 ÷ 首次提交至当前或最后一次结算的秒数']
  ]
  return <div ref={root} className="pool-view" data-testid="pool-view">
    <span className="task-flight" aria-hidden="true"/>
    <div className="pool-metrics">
      {metrics.map(([name,value,unit,tone,desc])=><div className={'metric '+tone} key={name} title={desc}>
        <div>{name}</div><strong>{value}<small>{unit}</small></strong>
      </div>)}
    </div>
    <div className="pool-flow-wrapper dotted">
      <div className="pool-flow">
        <section className="flow-source">
          <div className="diagram-label"><Send size={14}/>任务提交</div>
          <button disabled={!focus} className={'source-node '+(rejecting?'node-reject':'')} onClick={()=>focus&&pick(focus)}>
            <span className="tiny-mono">{view.callerTask?'调用者执行':view.shutdown?'已关闭':'main'}</span>
            <b key={focus}>{focus?taskId(focus):'—'}</b>
            <span>{vars.submitted} / {vars.taskCount} 已提交</span>
          </button>
          <div className={'rejection-branch '+(rejecting?'emphasis':'')}>
            <ArrowDown size={17}/>
            <button type="button" disabled={!rejected.length} onClick={()=>pick(rejected.at(-1)!)} title={'触发拒绝的任务 '+rejected.map(taskId).join('、')}>
              <CircleAlert size={14}/> 拒绝 {rejected.length}
            </button>
            <code>{vars.rejectionPolicy}</code>
          </div>
        </section>
        <FlowArrow active={kind==='submit'||kind==='enqueue'}/>
        <section className="queue-node">
          <div className="diagram-label"><ListOrdered size={15}/>工作队列 <span>{queue.length}/{cap}</span></div>
          <div className={'queue-body '+(cap>0&&queue.length===cap?'is-full':'')}>
            {cap===0?<div className="direct-transfer"><Inbox size={22}/>直接移交<br/>无存储容量</div>:
            Array.from({length:Math.min(4,cap)},(_,i)=>{
              const id=queue[i]
              const extra=i===3&&queue.length>4
              return <button key={id?'id'+id:'slot'+i} disabled={!id} data-queue-task={id} className={'queue-task '+(!id?'empty':'')+(id===view.task?' current':'')}
                onClick={()=>id&&pick(id)} title={extra?queue.slice(3).map(taskId).join(', '):'点击查看任务路径'}>
                {id?<><Hourglass size={13}/><b>{taskId(id)}</b><span>{extra?'+'+(queue.length-4):i===0?'队首':'等待'}</span></>:<span>空闲槽位</span>}
              </button>
            })}
          </div>
          <div className="queue-type" title={String(vars.queueType)}>{vars.queueType}</div>
        </section>
        <FlowArrow active={accepted||kind==='create'}/>
        <section className="worker-node">
          <div className="diagram-label"><Cpu size={15}/>工作线程 <span>{workers.length}/{vars.max}</span></div>
          <div className="worker-list">
            {Array.from({length:Math.max(workers.length,Math.min(4,Number(vars.max)))},(_,i)=>{
              const w=workers[i]
              if(!w)return <div key={'blank'+i} className="worker-chip not-created"><Cpu size={16}/><span>{view.shutdown?'已退出':'尚未创建'}</span></div>
              const start=w.task?events.slice(0,index+1).findLast(e=>(e.kind==='reuse'||e.kind==='start')&&(e.view as PoolViewData)?.task===w.task):undefined
              const elapsed=start?Math.max(0,event.atMs-start.atMs):0
              const percent=w.task&&start?Math.min(100,100*elapsed/Math.max(1,Number(vars.taskDuration))):0
              return <button key={w.name} data-worker={w.name} className={'worker-chip '+(w.task?'working ':'idle ')+(event.actor===w.name?'highlight':'')}
                title={w.state+' · 已接手 '+w.uses+' 次'+(start?' · 已过 '+time(elapsed)+'，进度条按配置的耗时估算':'')}
                disabled={!w.task} onClick={()=>w.task&&pick(w.task)}>
                <span className="worker-led"/><b>{w.name}</b><span className="worker-tag">{w.task?taskId(w.task):'空闲'}</span>
                <small>{w.task?(w.uses>1?'复用':'执行中'):(w.state==='NEW'?'新建':'等任务')}</small>
                <span className="worker-progress" style={{width:percent+'%'}}/>
              </button>
            })}
          </div>
        </section>
      </div>
      {task!=null&&<aside className="task-path">
        <div className="row"><b>任务 {taskId(task)}</b><span className="state-pill">{status(task)}</span><button className="icon-btn ml-auto" aria-label="关闭任务路径" onClick={()=>setTask(null)}><X size={15}/></button></div>
        <p>单击事件跳到对应时刻</p>
        {events.map((e,i)=>(e.view as PoolViewData)?.task===task&&<button className={'path-step '+(index===i?'selected':'')} key={i} onClick={()=>{seek(i);setTask(null)}}>
          <code>{time(e.atMs)}</code>{e.message}
        </button>)}
      </aside>}
    </div>
    <div className="pool-outcome">
      <span><Check size={14}/>完成</span>
      <div className="finish-tray">{completed.slice(-8).map(id=><button data-finished={id} key={id} onClick={()=>pick(id)} className={failed.includes(id)?'red':''}>{taskId(id)}</button>)}
        {!completed.length&&<small>等待任务结束</small>}{completed.length>8&&<small>共 {completed.length} 项</small>}</div>
      <span className="muted">{mode==='simulation'?'模型时钟':'线程采样'} · 点击任务追踪</span>
    </div>
  </div>
}
