import { describe, it, expect } from 'vitest'
import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {zipSync} from 'fflate'
import {delayBetween,importRecords,readRecording,type Manifest,modelRun} from '../src/recording'
import {byId} from '../src/catalog'
import {reportHtml} from '../src/report'
import catalog from '../../catalog.json'

const load = (file:string)=>readFileSync(new URL('../../recordings/'+file, import.meta.url))
const index:Manifest = JSON.parse(load('index.json').toString())
const ids=new Set([...catalog.pool,...catalog.concurrency,...catalog.collections,...catalog.jvm])
const cas=JSON.parse(load('cas.json').toString())
describe('真实回放验证',()=>{
  it('所有可执行专题及五个线程池情景都有完整云端记录',()=>{
    expect(new Set(index.records.map(r=>r.id))).toEqual(ids)
    expect(index.records.filter(r=>r.id==='pool')).toHaveLength(5)
    expect(index.records).toHaveLength(63)
    for(const item of index.records) {
      const bytes=load(item.file)
      expect(bytes.length).toBe(item.bytes)
      expect(createHash('sha256').update(bytes).digest('hex')).toBe(item.sha256)
      const run=readRecording(JSON.parse(bytes.toString()),ids)
      expect(run.origin).toBe('cloud')
      expect(run.experimentId).toBe(item.id)
      expect(run.environment?.java).toMatch(/^21[.+]/)
      expect(run.events.length).toBe(item.eventCount)
      expect(run.samples.length).toBeGreaterThanOrEqual(2)
      expect(run.environment!.heapMaxBytes).toBeLessThanOrEqual(run.limits!.heapMb*1048576)
    }
  })
  it('拒绝篡改序号、超限或未完成的文件',()=>{
    expect(()=>readRecording({...cas,status:'running'},ids)).toThrow()
    expect(()=>readRecording({...cas,events:[...cas.events].reverse()},ids)).toThrow()
    expect(()=>readRecording({...cas,environment:{}},ids)).toThrow()
    expect(()=>readRecording({...cas,experimentId:'unknown'},ids)).toThrow()
    expect(()=>readRecording({...cas,events:Array(1501).fill(cas.events[0])},ids)).toThrow()
  })
  it('原理模型不能冒充实测或覆盖仅供模拟的课件',()=>{
    expect(()=>readRecording({...cas,origin:'model'},ids,true)).toThrow('真实实验')
    expect(()=>readRecording({...cas,experimentId:'copying'},new Set(['copying']),true)).toThrow('真实实验')
    expect(()=>readRecording({...cas,options:{preset:'slow'}},ids,true)).toThrow('场景参数')
    expect(()=>readRecording({...cas,options:{source:'class Demo {}'}},ids,true)).toThrow('自定义源代码')
  })
  it('校验外部集合结构、JFR 表格和监控指标',()=>{
    const map=JSON.parse(load('hashmap.json').toString())
    map.events[0].view={type:'hash',buckets:[]}
    expect(()=>readRecording(map,ids,true)).toThrow('集合快照')
    const g1=JSON.parse(load('g1.json').toString())
    g1.events.find((e:{kind:string})=>e.kind==='jfr').view.events[0].durationMs='12'
    expect(()=>readRecording(g1,ids,true)).toThrow('JFR')
    const bad=structuredClone(cas)
    bad.samples[0].cpuMs={value:12}
    expect(()=>readRecording(bad,ids,true)).toThrow('监测记录')
  })
  it('全部发行记录可从回放包再次导入并保留来源区分',async()=>{
    const parts=Object.fromEntries(['index.json',...index.records.map(x=>x.file)].map(name=>[name,load(name)]))
    const archive=new File([zipSync(parts).slice().buffer as ArrayBuffer],'Experiment-Recordings.zip')
    const imported=await importRecords(archive,ids)
    for(const item of index.records){
      const run=imported.get(item.key)
      expect(run?.origin).toBe('import')
      expect(run?.events).toHaveLength(item.eventCount)
      expect(run?.environment?.recorder).toBe(index.recorder)
    }
  })
  it('外部文件始终标为导入来源，ZIP 校验每条记录',async()=>{
    const entry = index.records.find(r=>r.id==='cas')!
    const zipped = (sha256:string) => new File([zipSync({
      'index.json':Buffer.from(JSON.stringify({...index,records:[{...entry,sha256}]})),
      'cas.json':load('cas.json')
    }).slice().buffer as ArrayBuffer], '实验.zip')
    expect((await importRecords(zipped(entry.sha256),ids)).get('cas')?.origin).toBe('import')
    await expect(importRecords(zipped('bad'),ids)).rejects.toThrow('完整性')
    const individual = new File([JSON.stringify(cas)],'cas.json')
    expect((await importRecords(individual,ids)).get('cas')?.origin).toBe('import')
    const mismatch=new File([zipSync({
      'index.json':Buffer.from(JSON.stringify({...index,records:[{...entry,id:'aqs'}]})),
      'cas.json':load('cas.json')
    }).slice().buffer as ArrayBuffer],'伪索引.zip')
    await expect(importRecords(mismatch,ids)).rejects.toThrow('不一致')
  })
  it('教学节奏拉开相同时间的事件，原速保留测量间隔',()=>{
    const [a,b]=cas.events
    expect(delayBetween(a,a,true,1)).toBe(520)
    expect(delayBetween(a,b,false,2)).toBe((b.atMs-a.atMs)/2)
  })
  it('报告转义输入代码、事件和笔记，保留模型与外部文件的来源',()=>{
    const lesson=byId.get('cas')!
    const markup='<script>例子 & "符号"</script>'
    const external=structuredClone(cas)
    external.events[0].message=markup
    const html=reportHtml(lesson,readRecording(external,ids,true),markup,markup)
    expect(html).toContain('外部导入')
    expect(html).not.toContain('<script>')
    expect(html).toContain('Content-Security-Policy')
    expect(html.match(/&lt;script&gt;/g)).toHaveLength(3)
    const model=reportHtml(lesson,modelRun(lesson),'class Main {}')
    expect(model).toContain('原理教学模拟')
    expect(model).not.toContain('个人笔记')
  })
  it('报告给出实测汇总和完整的已选 JFR 行',()=>{
    const g1=JSON.parse(load('g1.json').toString())
    const rows=g1.events.find((e:{kind:string})=>e.kind==='jfr').view.events
    rows[0].detail='<i>测试文字</i>'
    const html=reportHtml(byId.get('g1')!,readRecording(g1,ids,true),'')
    expect(html).toContain('JFR 事件摘要')
    expect(html).toContain('保留的 '+rows.length+' 条事件')
    expect(html).toContain('&lt;i&gt;测试文字&lt;/i&gt;')
    expect(html).toContain('已用堆采样峰值')
    expect(html).toContain('已完成')
    const pool=readRecording(JSON.parse(load('pool-saturation.json').toString()),ids)
    const report=reportHtml(byId.get('pool')!,pool,'')
    expect(report).toContain('拒绝回调')
    expect(report).toContain('已丢弃')
    expect(report).toContain(pool.events.at(-1)!.vars.throughput+' 个任务/秒')
  })
})
