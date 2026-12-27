import {lazy,Suspense,useEffect,useRef,useState} from 'react'
import {Activity,ChevronDown,ChevronUp,SquareTerminal,Rows3,Radio,Database} from 'lucide-react'
import {byteSize,time,type Run} from '../recording'
import type {Lab} from '../useLab'
import {measuredCpu,metrics,type Metric} from '../models/metrics'
import {JfrTable} from '../views/JvmView'

const Curve=lazy(()=>import('./Curve'))
const panels={events:['事件日志',SquareTerminal],performance:['性能曲线',Activity],gc:['GC 日志',Database],jfr:['JFR 事件',Radio],tools:['诊断信息',Rows3]} as const
type DockPanel=keyof typeof panels

function Events({run,pos,seek,busy}:{run:Run;pos:number;seek:(i:number)=>void;busy?:boolean}) {
  const log=useRef<HTMLDivElement>(null)
  useEffect(()=>{
    const node=log.current
    const active=node?.children[pos] as HTMLElement|undefined
    if(node && active){
      const rows=Math.max(0,Math.floor(node.clientHeight/active.offsetHeight))
      node.scrollTop=active.offsetTop-Math.floor((rows-1)/2)*active.offsetHeight-2
    }
  },[pos,run.runId])
  return <div className="event-log" ref={log} data-testid="events">
    {run.events.map((e,i)=>{
      const tone=['fail','reject','drop','problem','compile-error','cas-failed'].includes(e.kind)?'red':
        ['complete','acquire','release','terminated','signal'].includes(e.kind)?'green':e.kind==='enqueue'?'blue':'neutral'
      return <button key={e.seq} className={'log-row '+(i===pos?'selected':'')} onClick={()=>!busy&&seek(i)} title={e.message}>
        <span className={'event-dot '+tone}/><code>{run.origin==='model'?'第 '+e.seq+' 步':time(e.atMs)}</code>
        <b>{e.actor}</b><span>{e.message}</span>
      </button>
    })}
  </div>
}

function ChartBox({lab,small,dark}:{lab:Lab;small?:boolean;dark:boolean}) {
  const {run,pos,seek}=lab
  const [choice,setChoice]=useState<Metric>(lab.active==='pool'?'pool':'memory')
  if(!run?.events.length)return null
  const model=run.origin==='model'
  const isPool=lab.active==='pool'
  const metric=small||model||!isPool&&choice==='pool'?(isPool?'pool':'memory'):choice
  if(model&&!isPool)return <Empty>原理模型不采集 JVM 指标。真实实验回放或本机实测可查看性能曲线。</Empty>
  if(metric!=='pool'&&!run.samples.length)return <Empty>{run.status==='running'?'等待第一份 JVM 采样…':'本次记录没有 JVM 采样。'}</Empty>
  const missingCpu=metric==='cpu'&&!run.samples.some(s=>measuredCpu(s.cpuMs)!==null)
  return <div className={'chart-box '+(small?'small':'')}>
    <div className="chart-title">
      {small?<b>{model?'模型时钟':isPool?'调度趋势':'堆内存'}</b>:
        <div className="segmented">{(Object.keys(metrics) as Metric[]).filter(m=>(m!=='pool'||isPool)&&(!model||m==='pool')).map(m=>
          <button key={m} className={metric===m?'active':''} onClick={()=>setChoice(m)}>{{memory:'内存',threads:'线程',pool:'线程池',gc:'GC',cpu:'CPU'}[m]}</button>)}</div>}
      {metrics[metric].map(name=><span key={name}>{name}</span>)}
      {!small&&<small className="ml-auto">{model?'教学模型':metric==='pool'?'事件时间':'JMX · 平台线程采样'} · 单击曲线定位</small>}
    </div>
    {missingCpu?<Empty>本次记录未提供进程 CPU 时间。</Empty>:
      <Suspense fallback={null}><Curve run={run} pos={pos} seek={seek} metric={metric} dark={dark}/></Suspense>}
  </div>
}
function Empty({children}:{children:React.ReactNode}){return <div className="dock-empty">{children}</div>}

export function Dock({lab,dark,fold,folded}:{lab:Lab;dark:boolean;fold:()=>void;folded:boolean}) {
  const [panel,select]=useState<DockPanel>('events')
  const {run,pos,seek,session}=lab
  const jfr=run?.events.some(e=>e.kind==='jfr')
  return <section className={'dock '+(folded?'folded':'')}>
    <div className="dock-tabs">
      {(Object.keys(panels)as DockPanel[]).map(key=>{
        const [label,Icon]=panels[key]
        return <button key={key} data-testid={'dock-'+key} className={panel===key?'active':''} onClick={()=>{select(key);if(folded)fold()}}>
          <Icon size={14}/>{label}{key==='events'&&!!run?.events.length&&<span>{run.events.length}</span>}
        </button>
      })}
      <div className="ml-auto row muted dock-info">{run?.status==='running'?'采集中':run?.samples?.length?'JMX · '+run.samples.length+' 次采样':''}</div>
      <button className="icon-btn" onClick={fold} title={folded?'展开底栏':'收起底栏'} aria-label={folded?'展开底栏':'收起底栏'}>{folded?<ChevronUp size={16}/>:<ChevronDown size={16}/>}</button>
    </div>
    {!folded&&<div className="dock-body">
      {!run?<Empty>实验开始后，日志与监测数据会出现在这里。</Empty>:
        panel==='events'?<>
          <Events run={run} pos={pos} seek={seek} busy={session.busy}/>
          {(lab.active==='pool'||run.samples.length>0)&&<ChartBox key={lab.active} lab={lab} small dark={dark}/>}
        </>:panel==='performance'?<ChartBox key={lab.active} lab={lab} dark={dark}/>:
        panel==='gc'?(run.gc.length?<div className="gc-table" data-testid="gc-rows">
          <header><b>子 JVM 启动时间</b><b>GC 阶段</b><b>回收前 → 回收后</b><b>暂停</b></header>
          {run.gc.map((g,i)=><div key={i} title={g.raw}><code>{g.uptimeMs!=null?time(g.uptimeMs):'—'}</code>
            <span>{g.phase?('GC('+g.id+') '+g.phase):g.raw}</span>
            <code>{g.before!=null&&g.after!=null?byteSize(g.before)+' → '+byteSize(g.after):'—'}</code><code>{g.pauseMs!=null?g.pauseMs.toFixed(3)+' ms':'—'}</code></div>)}
        </div>:<Empty>{session.busy?'子 JVM 退出后解析本次 GC 日志。':'本次记录没有 GC 日志。可尝试 G1 真实实验。'}</Empty>):
        panel==='jfr'?(jfr?<div className="jfr-parent"><JfrTable events={run.events}/></div>:<Empty>G1 和 JIT 真实实验会记录 JFR 事件，请在这两个专题运行后查看。</Empty>):
        <pre className="diagnostics">{run.diagnostics.join('\n\n')||'本次没有额外诊断输出。G1、JIT 和内存实验会尝试用 jcmd 获取堆快照。'}{run.environment?'\n\nJVM 参数\n'+run.environment.flags.join(' '):''}</pre>}
    </div>}
  </section>
}
