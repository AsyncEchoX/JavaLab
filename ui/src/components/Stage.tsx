import {Cloud, Cpu, FlaskConical, Play, RotateCcw, SlidersHorizontal, Square, ShieldCheck, Info, Star, Download, AlertCircle} from 'lucide-react'
import {title} from '../catalog'
import type {Lab} from '../useLab'
import type {Mode} from '../types'
import {presets,type Preset} from '../models/pool'
import {PoolView} from '../views/PoolView'
import {ConcurrencyView} from '../views/ConcurrencyView'
import {CollectionsView} from '../views/CollectionsView'
import {JvmView} from '../views/JvmView'
import {ViewBoundary} from './Common'
import {Player} from './Player'

type Props = {
  lab:Lab;showJdk:(line?:number)=>void;teaching:boolean;changePace:()=>void;configure:()=>void;showCode:()=>void
}
export function ModeStrip({lab,starred,favorite,showEnv,report}:{lab:Lab;starred:boolean;favorite:()=>void;showEnv:()=>void;report:()=>void}) {
  const {mode,session,lesson,run}=lab
  const modes={replay:['云端回放',Cloud],live:['本机实测',Cpu],simulation:['原理模拟',FlaskConical]} as const
  const imported=run?.origin==='import'
  return <div className="mode-strip">
    <div className="segmented modes">
      {(Object.keys(modes) as Mode[]).map(m=>{
        const [label,Icon]=modes[m]
        return <button key={m} aria-pressed={m===mode} data-testid={'mode-'+m} className={m===mode?'active':''}
          disabled={session.busy||!!lesson.simulationOnly&&m!=='simulation'} title={lesson.simulationOnly&&m!=='simulation'?'该 GC 算法仅提供原理模拟':label}
          onClick={()=>lab.changeMode(m)}>
          <Icon size={15}/>{m==='replay'&&imported?'导入回放':label}
        </button>
      })}
    </div>
    <button className="provenance" onClick={showEnv} data-testid="environment" aria-label="实验来源与执行环境">
      <span className={'status-light '+mode}/>
      {mode==='simulation'?'教学模型 · 非实测':mode==='live'&&!run?.environment?'独立子 JVM · JDK 21':
        (imported?'外部导入':mode==='replay'?'云端预录':'本机采集')+(run?.environment?' · '+run.environment.os+' · JDK '+run.environment.java.split('+')[0]:'')}
      <Info size={13}/>
    </button>
    {mode==='replay'&&lab.hasImported&&<button className="sub-link import-toggle" onClick={()=>lab.selectImported(!imported)}>{imported?'返回内置':'查看导入'}</button>}
    <span className="ml-auto"/>
    <button className="icon-btn" title={starred?'取消收藏':'收藏实验'} aria-label={starred?'取消收藏':'收藏实验'} onClick={favorite} data-testid="favorite"><Star size={17} className={starred?'star-fill':''}/></button>
    <button className="btn export" data-testid="export" onClick={report} disabled={!run?.events.length||session.busy}><Download size={15}/>导出报告</button>
  </div>
}

export function Stage({lab,showJdk,teaching,changePace,configure,showCode}:Props) {
  const {active,lesson,run,session,mode,event,pos,preset,liveId}=lab
  const configurable=active==='pool'||lesson.group==='collections'
  const begin=()=>{
    if(active==='bytecode')showCode()
    lab.start()
  }
  const startLabel=active==='bytecode'?'编译分析':run?'重新运行':'运行实验'
  const vis=run&&event?{lesson,event,events:run.events,index:pos,mode}:null
  const budget=active==='oom'?'32 MiB':active==='stack-overflow'?'512 KiB 栈':'128 MiB'
  const canStart=!liveId&&(!lab.customSource||!!lab.displayed.trim()&&new TextEncoder().encode(lab.displayed).length<=16384)
  return <section className="stage" data-origin={run?.origin} data-status={run?.status} data-lesson={active}>
    <div className="stage-heading">
      <h1 title={lesson.title}>{title(active)}</h1>
      <div className="ml-auto row">
        {active==='pool'&&<select className="preset-select" data-testid="presets" disabled={session.busy} value={preset} onChange={e=>lab.changePreset(e.target.value as Preset)} aria-label="线程池场景">
          {(Object.keys(presets)as Preset[]).map(key=><option value={key} key={key}>{presets[key]}</option>)}
        </select>}
        {configurable&&<button className="btn compact" data-testid="parameters" onClick={configure} disabled={session.busy}><SlidersHorizontal size={14}/>参数</button>}
        {mode==='live'&&(session.busy?<button className="btn compact danger" data-testid="stop-live" onClick={lab.stop}><Square size={13} fill="currentColor"/>停止</button>:
          <button className="btn compact primary" data-testid="start-live" onClick={begin} disabled={!canStart}>{run?<RotateCcw size={13}/>:<Play size={13} fill="currentColor"/>}{startLabel}</button>)}
      </div>
    </div>
    {session.error&&<div className="session-alert"><AlertCircle size={15}/>{session.error}
      {mode==='replay'&&<button onClick={()=>lab.reset()} className="sub-link">重试</button>}</div>}
    <div className="visual-area">
      {vis&&run?<ViewBoundary resetKey={run.runId+'-'+pos}>
        {lesson.group==='pool'?<PoolView key={run.runId} {...vis} seek={lab.seek}/>:
        lesson.group==='collections'?<CollectionsView key={active} {...vis}/>:
        lesson.group==='jvm'?<JvmView key={active} {...vis} seek={lab.seek}/>:
        <ConcurrencyView key={active} {...vis} showJdk={showJdk} seek={lab.seek} interact={lab.interact} chooseAqs={lab.chooseAqs}/>}
      </ViewBoundary>:mode==='live'&&!session.busy?<div className="preflight dotted">
        <div className="preflight-inner"><Cpu size={25}/><h2>{lesson.title}</h2><p>{lesson.summary}</p>
          <div className="budget"><ShieldCheck size={16}/>子 JVM · {budget} · 最多 4 个工作线程 · 15 秒超时</div>
          {lesson.resource&&<small>{lesson.resource}</small>}
          {active==='bytecode'&&<p>在右侧输入一个完整 Java 类（最多 16 KiB）。优先演示 <code>static int run()</code>，只编译和推演，不加载用户类。</p>}
          {liveId?<button className="btn" onClick={()=>lab.open(liveId)}>已有实验运行中 · 返回 {title(liveId)}</button>:
          <button className="btn primary" disabled={!canStart} onClick={begin}><Play size={14} fill="currentColor"/>{startLabel}</button>}
        </div></div>:<div className="stage-info">{session.error?'没有可展示的事件':session.busy?'正在启动隔离子 JVM…':'正在读取离线记录…'}</div>}
    </div>
    <Player lab={lab} teaching={teaching} changePace={changePace}/>
  </section>
}
