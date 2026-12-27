import {useCallback, useEffect, useMemo, useRef, useState} from 'react'
import type {Mode, Variables} from './types'
import {builtIn,delayBetween,initialFrame,modelRun,runKey,type Run} from './recording'
import {liveRun} from './service'
import {playbackClock} from './models/playback'
import {byId,extractSource} from './catalog'
import {configuredPoolSource,poolDefaults,poolTimeline,type PoolConfig,type Preset} from './models/pool'
import {aqsTransition,scriptedAqs,startAqs,type AqsAction,type AqsMode} from './models/aqs'
import {collectionOptions,configuredCollectionSource} from './lessons/collections'

export type LabTab={
  mode:Mode; run?:Run; index:number; options:Variables; code?:string; error?:string; busy?:boolean
  aqsMode:AqsMode; useImported?:boolean; preset:Preset
}
const defaults=(id:string):LabTab=>({
  mode:byId.get(id)?.simulationOnly?'simulation':'replay',index:0,
  options:id==='pool'?poolDefaults('burst'):Object.fromEntries((collectionOptions[id]??[]).map(o=>[o.key,o.initial])),
  aqsMode:'exclusive',preset:'burst'
})
// A recording only carries options explicitly supplied to its worker. Restore the rest
// from the preset on every transition so the code, dialog and timeline stay together.
function replayOptions(id:string,preset:Preset,run?:Run):Variables {
  const base=id==='pool'?poolDefaults(preset):defaults(id).options
  const result:Variables={...base}
  if (run) for (const key of Object.keys(base)) {
    if (Object.hasOwn(run.options,key)) result[key]=run.options[key]
  }
  return result
}
type Update = Partial<LabTab>|((prior:LabTab)=>Partial<LabTab>)

export function useLab(startId:string,startTabs:string[],teaching:boolean) {
  const [active,setActive]=useState(startId)
  const [tabs,setTabs]=useState(startTabs)
  const [sessions,setSessions]=useState<Record<string,LabTab>>({})
  const [imported,setImported]=useState<Map<string,Run>>(new Map())
  const session=useMemo(()=>sessions[active]??defaults(active),[active,sessions])
  const {mode,preset,options,index,aqsMode,useImported}=session
  const [playing,setPlaying]=useState(false)
  const timing=useRef<{run:Run;speed:number;clock:ReturnType<typeof playbackClock>}|null>(null)
  const [speed,setSpeed]=useState(1)
  const [liveId,setLiveId]=useState<string|null>(null)
  const worker=useRef<ReturnType<typeof liveRun>|null>(null)
  const lesson=byId.get(active)!
  const pool=options as PoolConfig
  const source=useMemo(()=>extractSource(active==='pool'?configuredPoolSource(lesson.source,pool):
    lesson.group==='collections'?configuredCollectionSource(lesson,mode==='live'?options:session.run?.options??{}):lesson.source),
    [lesson,active,pool,mode,options,session.run?.options])
  const customSource=active==='bytecode'&&mode==='live'
  const displayed=customSource?session.code??source.code:active==='bytecode'&&typeof session.run?.options.source==='string'?session.run.options.source:source.code
  const key=runKey(active,preset)
  const patchFor=useCallback((id:string,update:Update)=>{
    setSessions(old=>{
      const prior=old[id]??defaults(id)
      return {...old,[id]:{...prior,...(typeof update==='function'?update(prior):update)}}
    })
  },[])
  const patch=useCallback((update:Update)=>patchFor(active,update),[active,patchFor])

  useEffect(()=>{
    if (session.run||session.error||mode==='live')return
    let ignore=false
    const accept=(run:Run)=>{
      if (!ignore)patch({run,index:mode==='simulation'?0:initialFrame(run),error:undefined,
        ...(mode==='replay'?{options:replayOptions(active,preset,run)}:{})})
    }
    if(mode==='simulation') {
      const alternate=active==='pool'?poolTimeline(pool):active==='aqs'?scriptedAqs(aqsMode):undefined
      accept(modelRun(lesson,alternate,active==='pool'?options:{}))
    } else if(useImported&&imported.has(key)) accept(imported.get(key)!)
    else void builtIn(active,preset).then(accept).catch(e=>{if(!ignore)patch({error:e.message})})
    return ()=>{ignore=true}
  },[active,session.run,session.error,mode,preset,lesson,imported,key,useImported,aqsMode,options,pool,patch])
  useEffect(()=>()=>worker.current?.dispose(),[])
  const run=session.run
  const last=Math.max(0,(run?.events.length??0)-1)
  const pos=Math.min(last,index)
  const event=run?.events[pos]
  const seek=useCallback((n:number)=>{
    setPlaying(false)
    patch({index:Math.max(0,Math.min(n,last))})
  },[last,patch])
  const toggle=useCallback(()=>{
    if(!run||session.busy||!run.events.length)return
    if(!playing&&pos===last)patch({index:0})
    setPlaying(v=>!v)
  },[run,session.busy,playing,pos,last,patch])
  useEffect(()=>{
    if(!playing||!run||!event){timing.current=null;return}
    if(last===pos){timing.current=null;setPlaying(false);return}
    // Teaching mode keeps even simultaneous events readable. Original timing
    // uses one clock per uninterrupted segment, including at non-unit speeds.
    if(teaching){
      timing.current=null
      const ms=delayBetween(event,run.events[pos+1],true,speed)
      const timer=window.setTimeout(()=>patch({index:pos+1}),ms)
      return ()=>window.clearTimeout(timer)
    }
    const previous=timing.current
    if(!previous||previous.run!==run||previous.speed!==speed||previous.clock.index!==pos){
      timing.current={run,speed,clock:playbackClock(run.events,pos,speed,performance.now())}
    }
    const {clock}=timing.current!
    const ms=clock.nextDelay(performance.now())
    if(ms===null){setPlaying(false);return}
    const timer=window.setTimeout(()=>patch({index:clock.advance(performance.now())}),ms)
    return ()=>window.clearTimeout(timer)
  },[playing,run,event,last,pos,teaching,speed,patch])
  const open=(id:string)=>{
    if(!byId.has(id))return
    setPlaying(false)
    setTabs(old=>old.includes(id)?old:[...old,id])
    setActive(id)
  }
  const close=(id:string)=>{
    if (id===liveId || tabs.length===1)return
    const rest=tabs.filter(t=>t!==id)
    if(active===id)open(rest[Math.min(tabs.indexOf(id),rest.length-1)])
    setTabs(rest)
    setSessions(old=>{const next={...old};delete next[id];return next})
  }
  const reset=(opts:Partial<LabTab>={})=>{
    if(session.busy)return
    setPlaying(false)
    patch({index:0,run:undefined,error:undefined,...opts})
  }
  const changeMode=(target:Mode)=>{
    if(lesson.simulationOnly && target!=='simulation'||target===mode)return
    const restore=target==='replay'?{options:replayOptions(active,preset,useImported?imported.get(key):undefined)}:{}
    reset({mode:target,...restore})
  }
  const changePreset=(preset:Preset)=>reset({preset,options:replayOptions('pool',preset,
    mode==='replay'&&useImported?imported.get(runKey('pool',preset)):undefined)})
  const setOptions=(options:Variables,mode:Mode)=>reset({options,mode})
  const start=()=>{
    if(liveId||mode!=='live'||worker.current)return
    const args=customSource?{source:displayed}:options
    const id=active
    setPlaying(false)
    patch({busy:true,run:undefined,error:undefined,index:0})
    setLiveId(id)
    worker.current=liveRun(id,args,run=>{
      const busy=run.status==='running'
      if (!busy) {worker.current=null;setLiveId(null)}
      patchFor(id,{run,busy,error:run.error,index:Math.max(0,run.events.length-1)})
    },error=>{
      worker.current=null;setLiveId(null)
      patchFor(id,{busy:false,error})
    })
  }
  const stop=()=>worker.current?.stop()
  function setCode(code:string) {
    if(session.busy)return
    patch({code,error:undefined,run:undefined,index:0})
    setPlaying(false)
  }
  function interact(actor:string,action:AqsAction) {
    if(!run||!event||mode!=='simulation')return
    const next=aqsTransition(event,actor,action)
    setPlaying(false)
    patch({run:modelRun(lesson,[...run.events.slice(0,pos+1),next]),index:pos+1})
  }
  function chooseAqs(aqsMode:AqsMode,empty=false) {
    reset({aqsMode,run:modelRun(lesson,empty?[startAqs(aqsMode)]:scriptedAqs(aqsMode))})
  }
  function importRuns(map:Map<string,Run>) {
    const first=map.values().next().value
    if(!first)return
    setImported(old=>new Map([...old,...map]))
    const id=first.experimentId
    const preset:Preset=id==='pool'?(first.options.preset as Preset??'burst'):'burst'
    const options=replayOptions(id,preset,first)
    patchFor(id,{mode:'replay',run:first,options,index:initialFrame(first),useImported:true,preset,error:undefined})
    open(id)
  }
  const selectImported=(useImported:boolean)=>{
    const record=imported.get(key)
    reset({useImported,options:replayOptions(active,preset,useImported?record:undefined)})
  }
  return {active,tabs,session,mode,preset,pool,options,source,customSource,displayed,lesson,run,last,pos,event,playing,speed,setSpeed,
    liveId,open,close,reset,changeMode,changePreset,setOptions,start,stop,seek,toggle,setCode,interact,chooseAqs,
    importRuns,hasImported:imported.has(key),selectImported,pause:()=>setPlaying(false)}
}
export type Lab = ReturnType<typeof useLab>
