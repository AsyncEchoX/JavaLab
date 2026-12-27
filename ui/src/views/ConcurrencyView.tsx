import { ArrowRight, ArrowRightLeft, ArrowUpRight, Check, CircleDashed, CornerDownRight, KeyRound, LockKeyhole, Network, RotateCcw, X } from 'lucide-react'
import {useState} from 'react'
import type {LabEvent,VisualProps} from '../types'
import type {Lab} from '../useLab'
import {allowed,actions,phaseNames,type AqsAction,type AqsSnapshot} from '../models/aqs'

const meanings:Record<string,[string,string,string]>={
  NEW:['新建','构造完成，等待 start()','neutral'],
  RUNNABLE:['可运行','可能正在运行，也可能在等待 CPU','green'],
  BLOCKED:['阻塞','等待进入 synchronized 监视器','red'],
  WAITING:['等待','await() 等待闸门开放','blue'],
  TIMED_WAITING:['限时等待','可以提前唤醒，或在超时后继续','amber'],
  TERMINATED:['已终止','run() 已退出，不能再次 start()','neutral']
}
export function StateTag({state}:{state:string}) {
  const description=Object.hasOwn(meanings,state)?meanings[state]:undefined
  return <span className={'state-pill '+(description?.[2]??'neutral')} title={description?.[0]}>{state}</span>
}

type Controls = Pick<Lab,'interact'|'chooseAqs'|'seek'>
type Props = VisualProps & Controls & {showJdk:(line?:number)=>void}
export function ConcurrencyView(props:Props) {
  const {lesson}=props
  if(lesson.id==='aqs')return <Aqs {...props}/>
  if(lesson.id==='cas')return <CAS {...props}/>
  if(lesson.id==='thread-state')return <States {...props}/>
  return <SwimLanes {...props}/>
}

function Aqs({event,mode,interact,chooseAqs,showJdk}:Props) {
  const [actor,setActor]=useState('A')
  const s=event.view as AqsSnapshot
  if(!s||!Array.isArray(s.queue)||!Array.isArray(s.condition))return <div className="stage-info">该帧缺少同步器快照</div>
  const teaching=mode==='simulation'&&s.phase
  const shared=s.mode==='shared'
  const operation:Record<string,[string,string,number]>={
    init:['state','初始化',554],'shared-init':['state','设置初始许可',554],
    acquire:shared?['tryAcquireShared','取得许可',707]:['tryAcquire','CAS(0, 1) 成功',709],
    'cas-failed':['tryAcquire','CAS(0, 1) 失败',568],
    'shared-failed':['tryAcquireShared','许可不足',707],
    retry:[shared?'tryAcquireShared':'tryAcquire','重新检查条件',shared?707:709],
    enqueue:['casTail','加入同步队列',741],'shared-queue':['casTail','排队等待许可',741],
    cancel:['cancelAcquire','取消等待',822],park:['LockSupport.park','阻塞',754],
    'condition-wait':['await','等待条件',1559],signal:['signal','通知并转移',1506],
    resume:['await','重新获取后返回',1718],
    release:shared?['releaseShared','归还许可',1145]:['release','释放互斥器',1058],
    'shared-acquire':['tryAcquireShared','取得许可',707],'shared-release':['releaseShared','归还许可',1145]
  }
  const [method,result,anchor]=Object.hasOwn(operation,event.kind)?operation[event.kind]:['AQS','观察同步状态',670]
  const ref=teaching?s.refLine:anchor
  const actorState=(a:string)=>s.holders?.includes(a)?'已获取':s.condition.includes(a)?'条件等待':s.phase?.[a]?phaseNames[s.phase[a]]:'可竞争'
  return <div className="concurrent-stage dotted aqs-stage">
    <div className="aqs-meta">
      <span className="model-flag">{teaching?'可操作的教学模型':'实测队列快照 · 节点为示意'}</span>
      <button className="source-link" onClick={()=>showJdk(ref)}>OpenJDK 21 GA · L{ref}<ArrowUpRight size={13}/></button>
    </div>
    <div className="aqs-center">
      <div className="aqs-lock">
        <div className="aqs-counter"><span>state</span><b key={s.state}>{s.state}</b></div>
        <div className="aqs-owner"><span>{shared?<KeyRound size={16}/>:<LockKeyhole size={15}/>}{shared?'共享模式 · 剩余许可':'独占模式 · 当前持有者'}</span>
          <b>{shared?(s.state+' / 2'+(s.holders?.length?' · '+s.holders.join('、')+' 持有':'')):(s.owner??'未持有')}</b></div>
        <div className="aqs-compare"><code>{method}</code>
          <span className={['cas-failed','shared-failed','cancel'].includes(event.kind)?'red':'green'}>{result}</span>
        </div>
      </div>
      <div className="aqs-line"><span>同步队列 <small>{s.queue.length}</small></span>
        <div className="node-track">
          {(s.head||s.queue.length>0)?<div className="aqs-sentinel" title="教学图只表示逻辑队首，不读取实际 head 引用">head</div>:null}
          {s.queue.map(name=><div className="aqs-chain" key={name}><ArrowRightLeft size={17}/><div className="aqs-waiter"><b>{name}</b><small>{s.phase?.[name]?phaseNames[s.phase[name]]:event.threads[name]??'等待获取'}</small></div></div>)}
          {!s.queue.length&&<small>暂无等待线程</small>}
        </div>
      </div>
      {!shared&&<div className="aqs-line condition"><span>条件队列 <small>{s.condition.length}</small></span>
        <div className="node-track">
          {s.condition.map(name=><div className="aqs-waiter" key={name}><b>{name}</b><small>Condition</small></div>)}
          {!s.condition.length&&<small>{event.kind==='signal'?'等待者已转移，需重新竞争锁':'持锁时调用 await() 加入'}</small>}
          <CornerDownRight size={17} className="ml-auto"/>
        </div>
      </div>}
      {shared&&<div className="aqs-line"><span>许可分配</span><div className="node-track">{[1,2].map(n=><span className={'permit '+(s.state>=n?'free':'')} key={n}>{s.state>=n?'可用':'占用'}</span>)}<small>返回负数表示获取失败</small></div></div>}
    </div>
    {teaching?<div className="aqs-controls">
      <div className="row">
        <div className="segmented">{(['exclusive','shared'] as const).map(m=><button key={m} className={m===s.mode?'active':''} onClick={()=>chooseAqs(m)}>{m==='shared'?'共享':'独占'}</button>)}</div>
        <div className="actor-picker">{['A','B','C'].map(a=><button key={a} className={a===actor?'chosen':''} onClick={()=>setActor(a)} aria-pressed={a===actor}>{a} <small>{actorState(a)}</small></button>)}</div>
        <button className="icon-btn ml-auto" onClick={()=>chooseAqs(s.mode,true)} title="从空同步器开始手动实验" aria-label="重置同步器"><RotateCcw size={15}/></button>
      </div>
      <div className="aqs-actions">{(Object.keys(actions) as AqsAction[]).map(a=>
        <button key={a} className="btn compact" disabled={!allowed(s,actor,a)} onClick={()=>interact(actor,a)}>{actions[a]}</button>)}</div>
      <small>选线程后操作，保留当前帧以前的历史。单击模式可恢复演示序列。</small>
    </div>:<div className="aqs-foot">这里展示自定义同步器的监控结果。切换至「原理模拟」可指定 A、B、C 的操作。</div>}
  </div>
}

type Attempt={actor:string;expected:number;next:number;result:'pending'|'success'|'failure'}
function CAS({event,events,index,seek}:Props) {
  const data=event.view as {value:number;attempts:Attempt[]}
  const attempts=data?.attempts??[]
  const find=(i:number)=>events.findIndex(e=>(e.view as typeof data)?.attempts?.[i]?.result!=='pending'&&(e.view as typeof data)?.attempts?.[i])
  return <div className="concurrent-stage dotted cas-stage" data-testid="cas-view">
    <div className="cmp-header"><span>两个线程 · 各自加一</span><span>已成功 <b className="green">{attempts.filter(a=>a.result==='success').length}</b>　失败 <b className="red">{attempts.filter(a=>a.result==='failure').length}</b></span></div>
    <div className="cmp-center">
      <div className="cmp-actors">{['A','B'].map(name=>{
        const list=attempts.filter(a=>a.actor===name)
        const a=list.at(-1)
        return <div key={name} className={'cmp-node '+(event.actor===name?'cmp-current ':'')+(a?.result??'')}>
          <header><b>线程 {name}</b><small>{list.length>1?'重试':'本地快照'}</small></header>
          <div><span>期望值<strong>{a?.expected??'—'}</strong></span><ArrowRight size={16}/><span>新值<strong>{a?.next??'—'}</strong></span></div>
          <code>{!a?'尚未读取':a.result==='pending'?'等待 CAS':a.result==='success'?'更新成功':'比较失败'}</code>
        </div>
      })}</div>
      <svg className="cmp-arrows" viewBox="0 0 120 240" preserveAspectRatio="none">
        {['A','B'].map((n,i)=>{
          const a=attempts.filter(a=>a.actor===n).at(-1)
          return <path key={n} className={a?.result} d={i?'M0 182 H37 C65 182 50 137 83 137 H117 l-8 -5 M117 137 l-8 5':'M0 58 H37 C65 58 50 103 83 103 H117 l-8 -5 M117 103 l-8 5'}/>
        })}
      </svg>
      <div className="cmp-value">
        <code>AtomicInteger</code><b key={data?.value}>{data?.value??event.vars.value}</b><span>共享内存中的值</span>
      </div>
    </div>
    <div className="cmp-attempts"><code>compareAndSet</code>
      {attempts.map((a,i)=><button key={i} disabled={find(i)<0} className={a.result} onClick={()=>seek(find(i))} title="跳到本次比较">
        {a.actor}({a.expected}, {a.next}) {a.result==='success'?<Check size={14}/>:a.result==='failure'?<X size={14}/>:<CircleDashed size={13}/>}</button>)}
      {!attempts.length&&<span>等待线程读取共享值</span>}
      <span className="ml-auto">{index+1} / {events.length}</span>
    </div>
  </div>
}

function States({event,events,index,seek}:Props) {
  const current=String(event.vars.state)
  return <div className="concurrent-stage dotted state-stage">
    <div className="cmp-header"><span>Thread.State · 六次采样</span><StateTag state={current}/></div>
    <div className="state-path">
      {events.map((e,i)=>{
        const val=String(e.vars.state)
        const [name,desc,tone]=Object.hasOwn(meanings,val)?meanings[val]:['未识别状态','', 'neutral']
        return <button className={'state-box '+tone+(index===i?' here':'')+(i>index?' future':'')} key={i} onClick={()=>seek(i)}>
          <span className="ordinal">{i+1}</span><div><b>{name}</b><code>{val}</code></div><small>{desc}</small>
          {i!==events.length-1&&<ArrowRight size={17}/>}
        </button>
      })}
    </div>
    <div className="aqs-foot">箭头表示观察顺序。阻塞结束后可能短暂经过 RUNNABLE，实际线程可以跳过部分状态。</div>
  </div>
}

function SwimLanes({events,event,index,seek,lesson}:Props) {
  const actors=[...new Set(events.flatMap(e=>Object.keys(e.threads)))].slice(0,8)
  const prev=events[index-1]
  return <div className="concurrent-stage dotted lane-stage">
    <div className="cmp-header"><span><Network size={15}/> {actors.length?'线程状态取样':'事件顺序'}</span><span>每列一次观察 · 可点击跳转</span></div>
    <div className="lane-center">
      <div className="lane-table">
        <div className="lane"><span>事件</span><div className="lane-row ticks">{events.map((e,i)=><button key={e.seq} className={i===index?'cursor':''} onClick={()=>seek(i)}>{e.seq}</button>)}</div><small>当前状态</small></div>
        {(actors.length?actors:[...new Set(events.map(e=>e.actor))]).map(actor=><div className={'lane '+(event.actor===actor?'speaking':'')} key={actor}>
          <span title={actor}>{actor}</span>
          <div className="lane-row">{events.map((e,i)=>{
            const state=e.threads[actor]
            return <button key={e.seq} onClick={()=>seek(i)} title={e.seq+' · '+actor+' '+(state??'未采样')+' · '+e.message}
              className={(i===index?'cursor ':'')+(meanings[state]?.[2]??'neutral')+(i>index?' future':'')}>
              <i className={state?'solid':''}/>{e.actor===actor&&<b/>}
            </button>
          })}</div>
          {event.threads[actor]?<StateTag state={event.threads[actor]}/>:<small>—</small>}
        </div>)}
      </div>
      {lesson.id==='deadlock'&&event.vars.cycle===true&&<div className="cycle-warning">A 等待 B 持有的锁 <ArrowRightLeft size={18}/> B 等待 A 持有的锁</div>}
      {lesson.id==='producer-consumer'&&Array.isArray((event.view as {queue?:number[]})?.queue)&&<div className="channel"><b>生产者</b><ArrowRight size={16}/>{(event.view as {queue:number[]}).queue.map(v=><span key={v}>{v}</span>)}<ArrowRight size={16}/><b>消费者</b></div>}
      <div className="live-vars">{Object.entries(event.vars).slice(0,8).map(([key,val])=><div key={key} className={prev&&prev.vars[key]!==val?'changed':''}>
        <span>{key}</span><b key={String(val)} title={String(val)}>{String(val)}</b></div>)}</div>
    </div>
    <div className="aqs-foot">{lesson.summary}</div>
  </div>
}
