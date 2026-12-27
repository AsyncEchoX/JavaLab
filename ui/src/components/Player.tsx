import {Pause,Play,RotateCcw,StepBack,StepForward,Timer,Square} from 'lucide-react'
import type {Lab} from '../useLab'
import {time} from '../recording'

export function Player({lab,teaching,changePace}:{lab:Lab;teaching:boolean;changePace:()=>void}) {
  const {run,event,last,pos,session,seek,toggle,playing,speed,setSpeed,mode}=lab
  if(!run||!event)return null
  const percent=last?pos/last*100:100
  return <section className="player" data-testid="player">
    <div className="now-event" title={event.message}>
      <code>{mode==='simulation'?'推演':time(event.atMs)}</code>
      <span>{event.message}</span>
    </div>
    <div className="transport">
      {session.busy?
        <button className="round-btn stop" aria-label="停止实验" onClick={lab.stop}><Square size={14} fill="currentColor"/></button>:
        <button className="round-btn" data-testid="play" aria-label={playing?'暂停':'播放'} title={playing?'暂停 (空格)':'播放 (空格)'} onClick={toggle}>
          {playing?<Pause size={16} fill="currentColor"/>:<Play size={16} fill="currentColor" style={{marginLeft:2}}/>}</button>}
      <button className="icon-btn" disabled={session.busy||pos===0} onClick={()=>seek(0)} aria-label="回到起点" title="回到起点 (Home)"><RotateCcw size={15}/></button>
      <button className="icon-btn" data-testid="previous" disabled={session.busy||pos===0} onClick={()=>seek(pos-1)} aria-label="上一步" title="上一步 (←)"><StepBack size={16} fill="currentColor"/></button>
      <button className="icon-btn" data-testid="next" disabled={session.busy||pos===last} onClick={()=>seek(pos+1)} aria-label="下一步" title="下一步 (→)"><StepForward size={16} fill="currentColor"/></button>
      <div className="timeline-range">
        <div className="track" style={{'--played':percent+'%'} as React.CSSProperties}>
          {last>0&&last<90&&run.events.map((e,i)=>i!==pos&&<i key={i} style={{left:(i/last*100)+'%'}} className={(i<pos?'past ':'')+(['fail','reject','cas-failed','cancel'].includes(e.kind)?'alert':'')}/>)}
        </div>
        <input type="range" aria-label="实验时间轴" data-testid="timeline" min={0} max={last} step={1} value={pos}
          disabled={session.busy} onChange={e=>seek(Number(e.target.value))}/>
      </div>
      <code className="step-position">{pos+1}<span> / {last+1}</span></code>
      <select className="small-select" value={speed} aria-label="播放倍速" onChange={e=>setSpeed(Number(e.target.value))}>
        {[.25,.5,1,1.5,2,4,8].map(n=><option key={n} value={n}>{n}×</option>)}
      </select>
      <button className={'pace-toggle '+(teaching?'on':'')} title={teaching?'教学节奏，将相邻操作拉开至至少 520 ms。点击按原始间隔播放':'按原始时间间隔播放。点击启用教学节奏'} onClick={changePace} aria-label="调整播放节奏"><Timer size={15}/><span>{teaching?'教学节奏':'原始间隔'}</span></button>
    </div>
  </section>
}
