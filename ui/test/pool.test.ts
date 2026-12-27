import {expect,it,describe} from 'vitest'
import {poolDefaults,poolError,poolTimeline,policies,queues,presets,configuredPoolSource,type Preset,type PoolViewData} from '../src/models/pool'
import {coreLessons} from '../src/lessons/concurrencyCore'

describe('可配置线程池模型',()=>{
  it('跨队列与拒绝策略组合，任务不丢账且池最终关闭',()=>{
    for (const queueType of queues) for (const rejectionPolicy of policies) for(const corePoolSize of [0,1,4]) {
      if (queueType==='SynchronousQueue'&&rejectionPolicy==='DiscardOldestPolicy') continue
      const c={...poolDefaults('burst'),queueType,rejectionPolicy,corePoolSize,keepAliveTime:0,submitInterval:0}
      const events=poolTimeline(c)
      const last=events.at(-1)!
      const s=last.view as PoolViewData
      expect(last.kind).toBe('terminated')
      expect(s.workers).toHaveLength(0)
      expect(new Set([...s.completed,...s.dropped]).size).toBe(c.taskCount)
      expect(s.dropped.length+s.completed.length).toBe(c.taskCount)
      expect(s.shutdown).toBe(true)
      expect(events.every((e,i)=>e.atMs>=(events[i-1]?.atMs??0)&&Number(e.vars.active)<=c.maximumPoolSize)).toBe(true)
    }
  })
  it('拒绝处理、异常替换、关闭后提交及核心超时对应不同事件',()=>{
    for(const preset of Object.keys(presets) as Preset[]) {
      const config=poolDefaults(preset)
      const events=poolTimeline(config)
      const last=events.at(-1)!
      if(preset==='saturation'){
        expect(last.vars.dropped).toBe(0)
        expect(events.some(e=>e.kind==='caller-runs')).toBe(true)
      }
      if(preset==='exception')expect(last.vars.failed).toBe(1)
      if(preset==='shutdown')expect(last.vars.dropped).toBe(5)
      if(preset==='burst')expect(events.find(e=>e.kind==='reject')?.vars.submitted).toBe(8)
    }
    const timeout=poolTimeline({...poolDefaults('burst'),allowCoreThreadTimeOut:true})
    expect(timeout.find(e=>e.kind==='shutdown')?.vars.poolSize).toBe(0)
  })
  it('校验资源预算，动态生成的代码行号保持稳定',()=>{
    const config=poolDefaults('slow')
    expect(poolError({...config,taskCount:32})).toContain('9500')
    expect(poolError({...config,maximumPoolSize:0})).toBeTruthy()
    expect(poolError({...config,queueType:'SynchronousQueue',rejectionPolicy:'DiscardOldestPolicy'})).toBeTruthy()
    const source=coreLessons.find(l=>l.id==='pool')!.source
    const adapted=configuredPoolSource(source,config)
    expect(adapted).toContain('Thread.sleep(850)')
    expect(adapted).toContain('new LinkedBlockingQueue<>(3)')
    expect(adapted.split('\n').length).toBe(source.split('\n').length)
  })
})
