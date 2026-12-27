import {measuredCpu,metrics,type Metric} from '../models/metrics'
import {useEffect,useRef} from 'react'
import {init,use} from 'echarts/core'
import {LineChart} from 'echarts/charts'
import {GridComponent,TooltipComponent,MarkLineComponent} from 'echarts/components'
import {CanvasRenderer} from 'echarts/renderers'
import type {Run} from '../recording'

use([LineChart,GridComponent,TooltipComponent,MarkLineComponent,CanvasRenderer])
function points(run:Run,metric:Metric):[number,...(number|null)[]][] {
  if(metric==='pool')return run.events.map(e=>[e.atMs,Number(e.vars.active),Number(e.vars.queued)])
  return run.samples.map(s=>{
    if(metric==='memory')return [s.atMs,s.heapUsed/1048576,s.heapCommitted/1048576]
    if(metric==='threads')return [s.atMs,s.threads,s.daemon]
    if(metric==='gc')return [s.atMs,s.gcCount]
    return [s.atMs,measuredCpu(s.cpuMs)]
  })
}

export default function Curve({run,pos,metric,dark,seek}:{run:Run;pos:number;metric:Metric;dark:boolean;seek:(i:number)=>void}){
  const host=useRef<HTMLDivElement>(null)
  const graph=useRef<ReturnType<typeof init>|null>(null)
  const cb=useRef({run,seek})
  cb.current={run,seek}
  useEffect(()=>{
    const ch=init(host.current!,undefined,{renderer:'canvas'})
    graph.current=ch
    const resize=new ResizeObserver(()=>ch.resize({animation:{duration:0}}))
    resize.observe(host.current!)
    ch.getZr().on('click',e=>{
      const time=ch.convertFromPixel({xAxisIndex:0},e.offsetX)
      const current=cb.current
      const next=current.run.events.findIndex(event=>event.atMs>=Number(time))
      if(current.run.status!=='running')current.seek(next<0?current.run.events.length-1:next)
    })
    return ()=>{resize.disconnect();ch.dispose();graph.current=null}
  },[])
  useEffect(()=>{
    const data=points(run,metric)
    if(!graph.current||!data.length)return
    const axisColor=dark?'#93a5bd':'#7687a0'
    const css=getComputedStyle(host.current!)
    graph.current.setOption({
      animation:false,
      textStyle:{fontFamily:'Segoe UI, Microsoft YaHei UI, sans-serif',fontSize:11},
      color:[css.getPropertyValue('--teal').trim(),css.getPropertyValue('--blue').trim()],
      grid:{left:45,right:18,top:12,bottom:22,outerBoundsMode:'none'},
      tooltip:{trigger:'axis',confine:true,renderMode:'richText',transitionDuration:0,
        valueFormatter:(v:number|null)=>typeof v==='number'&&Number.isFinite(v)?Number(v.toFixed(2)).toString():'未采集'},
      xAxis:{type:'value',min:0,max:Math.max(1,...data.map(v=>v[0])),splitNumber:5,
        axisLabel:{color:axisColor,fontSize:10,hideOverlap:true,formatter:(n:number)=>Number((n/1000).toFixed(3))+'s'},
        axisPointer:{label:{formatter:({value}:{value:number})=>Number(value).toFixed(1)+' ms'}},
        splitLine:{show:false},axisLine:{lineStyle:{color:css.getPropertyValue('--line').trim()}}},
      yAxis:{type:'value',min:0,splitNumber:3,minInterval:1,axisLabel:{color:axisColor,fontSize:10,hideOverlap:true},
        splitLine:{lineStyle:{type:'dashed',color:css.getPropertyValue('--line').trim()}}},
      series:metrics[metric].map((name,i)=>({
        name,type:'line',data:data.map(v=>[v[0],v[i+1]]),step:metric==='pool'?'end':false,
        lineStyle:{width:1.8},symbol:'circle',showSymbol:data.length<20,symbolSize:4,emphasis:{disabled:true},
        areaStyle:i===0?{opacity:0.065}:undefined,
        markLine:i===0&&run.events[pos]?{silent:true,symbol:'none',label:{show:false},
          lineStyle:{color:axisColor,type:'dashed',width:1},data:[{xAxis:run.events[pos].atMs}]}:undefined
      }))
    },{notMerge:true,lazyUpdate:true})
  },[run,pos,dark,metric])
  return <div className="curve-canvas" ref={host} data-testid="chart"/>
}
