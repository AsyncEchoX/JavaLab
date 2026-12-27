import {expect,it,describe} from 'vitest'
import {poolDefaults,poolError,poolTimeline,policies,queues,presets,configuredPoolSource,type Preset,type PoolViewData} from '../src/models/pool'
import {coreLessons} from '../src/lessons/concurrencyCore'

describe('可配置线程池模型',()=>{
  it('核心为零时先入队，复查发现没有工作线程才补建取任务的线程',()=>{
    const events=poolTimeline({...poolDefaults('burst'),corePoolSize:0,maximumPoolSize:1,taskCount:1})
    expect(events.slice(1,6).map(e=>e.kind)).toEqual(['submit','enqueue','create','dequeue','start'])
    expect(events[2].vars).toMatchObject({queued:1,poolSize:0})
    expect(events[3].vars).toMatchObject({queued:1,poolSize:1})
    expect(events[4].vars).toMatchObject({queued:0,poolSize:1})
    expect(events.at(-1)!.vars).toMatchObject({completed:1,dropped:0,poolSize:0})
  })
  it('线程工厂返回 NEW，执行操作的线程为 RUNNABLE，在任务间休眠时才是 TIMED_WAITING',()=>{
    const events=poolTimeline(poolDefaults('exception'))
    for(const event of events){
      expect(event.threads[event.actor]).toBe('RUNNABLE')
      const slots=(event.view as PoolViewData).workers
      if(event.kind==='create')expect(slots.at(-1)?.state).toBe('NEW')
      for(const worker of slots)expect(worker.state).toBe(event.threads[worker.name])
    }
    const second=events.filter(e=>e.kind==='submit')[1]
    expect(second.threads['W-1']).toBe('TIMED_WAITING')
    const fail=events.findIndex(e=>e.kind==='fail')
    expect(events.slice(fail,fail+3).map(e=>e.actor)).toEqual(['W-1','W-1','W-1'])
  })
  it('SynchronousQueue 由等待者直接接手，复用线程时仍能追踪交接且队列恒空',()=>{
    const events=poolTimeline({...poolDefaults('burst'),queueType:'SynchronousQueue',
      corePoolSize:1,maximumPoolSize:1,submitInterval:120,taskCount:2,taskDuration:50})
    expect(events.every(e=>e.vars.queued===0&&e.vars.queueCapacity===0)).toBe(true)
    const handoff=events.filter(e=>(e.view as PoolViewData).task===2)
    expect(handoff.map(e=>e.kind)).toEqual(['submit','enqueue','dequeue','reuse','complete'])
    expect(handoff[1].message).toContain('直接移交')
    expect(handoff[2].actor).toBe('W-1')
    expect(handoff[3].vars.avgWaitMs).toBe(0)
  })
  it('仅 AbortPolicy 抛拒绝异常，提前 shutdown 对应循环内的关闭调用',()=>{
    const source=coreLessons.find(l=>l.id==='pool')!.source.split('\n')
    for(const rejectionPolicy of policies){
      const events=poolTimeline({...poolDefaults('shutdown'),rejectionPolicy})
      expect(source[events.find(e=>e.kind==='shutdown')!.line-1]).toContain('if (closeEarly')
      const drops=events.filter(e=>e.kind==='drop')
      expect(drops).toHaveLength(5)
      for(const e of drops)expect(source[e.line-1].includes('catch (RejectedExecutionException')).toBe(rejectionPolicy==='AbortPolicy')
    }
  })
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
