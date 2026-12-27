import { describe, it, expect } from 'vitest'
import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {zipSync} from 'fflate'
import {delayBetween,importRecords,readRecording,type Manifest} from '../src/recording'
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
  })
  it('教学节奏拉开相同时间的事件，原速保留测量间隔',()=>{
    const [a,b]=cas.events
    expect(delayBetween(a,a,true,1)).toBe(520)
    expect(delayBetween(a,b,false,2)).toBe((b.atMs-a.atMs)/2)
  })
})
