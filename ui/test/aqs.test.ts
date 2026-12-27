import {it,expect,describe} from 'vitest'
import {allowed,aqsTransition,scriptedAqs,startAqs,type AqsSnapshot,type AqsAction} from '../src/models/aqs'
import {coreLessons} from '../src/lessons/concurrencyCore'
import type { LabEvent } from '../src/types'
const snapshot=(e:LabEvent)=>e.view as AqsSnapshot
const source=coreLessons.find(l=>l.id==='aqs')!.source.split('\n')
describe('JDK 21 同步器教学模型',()=>{
  it('条件通知转移节点，持有者及头节点直到释放、重试后才依次改变',()=>{
    const steps=scriptedAqs('exclusive')
    const transfer=steps.find(e=>e.kind==='signal')!
    const s=snapshot(transfer)
    expect(s.queue).toEqual(['A'])
    expect(s.condition).toEqual([])
    expect(s.owner).toEqual('B')
    expect(s.state).toBe(1)
    expect(allowed(s,'A','try')).toBe(false)
    expect(allowed(s,'A','cancel')).toBe(false)
    const after=aqsTransition(transfer,'B','release')
    expect(snapshot(after).phase.A).toBe('woken')
    expect(allowed(snapshot(after),'A','cancel')).toBe(false)
    const stolen=aqsTransition(after,'C','try')
    const retry=aqsTransition(stolen,'A','try')
    expect(allowed(snapshot(retry),'A','cancel')).toBe(false)
    expect(snapshot(after).owner).toBeNull()
    const resumed=aqsTransition(after,'A','try')
    expect(resumed.kind).toBe('resume')
    expect(snapshot(resumed).owner).toBe('A')
    expect(snapshot(resumed).reacquiring).toEqual([])
    expect(snapshot(resumed).refLine).toBe(1718)
    expect(source[resumed.line-1]).toContain('changed.await()')
    expect(snapshot(after).queue).toEqual(['A'])
    expect(snapshot(steps.at(-1)!).state).toBe(0)
  })
  it('取消队首后清理队列可唤醒后继，即使互斥器仍被占用',()=>{
    let e=startAqs('exclusive')
    for(const [actor,op] of [['A','try'],['B','try'],['B','enqueue'],['B','park'],['C','try'],['C','enqueue'],['C','park'],['B','cancel']] as const)
      e=aqsTransition(e,actor,op)
    expect(snapshot(e)).toMatchObject({owner:'A',state:1,queue:['C'],phase:{C:'woken'},refLine:797})
    const retry=aqsTransition(e,'C','try')
    expect(retry.kind).toBe('retry')
    expect(allowed(snapshot(retry),'C','park')).toBe(true)
  })
  it('三人都在等待条件时提示已无人通知，回退后可另选通知路径',()=>{
    let e=startAqs('exclusive')
    for(const [actor,op] of [['A','try'],['A','await'],['B','try'],['B','await'],['C','try']] as const)
      e=aqsTransition(e,actor,op)
    const stuck=aqsTransition(e,'C','await')
    expect(stuck.message).toContain('无人能发出 signal')
    expect(stuck.threads).toEqual({A:'WAITING',B:'WAITING',C:'WAITING'})
    const signal=aqsTransition(e,'C','signal')
    expect(snapshot(signal)).toMatchObject({owner:'C',condition:['B'],queue:['A']})
  })
  it('未阻塞的队首可以复查，释放时无需假装已将它唤醒',()=>{
    let e=startAqs('exclusive')
    for(const [actor,op] of [['A','try'],['B','try'],['B','enqueue'],['B','try']] as const)e=aqsTransition(e,actor,op)
    expect(e.message).toContain('队首复查')
    expect(e.threads.B).toBe('RUNNABLE')
    const released=aqsTransition(e,'A','release')
    expect(snapshot(released).phase.B).toBe('queued')
    expect(allowed(snapshot(released),'B','park')).toBe(false)
    expect(snapshot(aqsTransition(released,'B','try')).owner).toBe('B')
  })
  it('许可耗尽直接返回负数，不能误报比较失败或把 state 写成负数',()=>{
    const shared=scriptedAqs('shared')
    const exhausted=shared.find(e=>e.kind==='shared-failed')!
    expect(shared.some(e=>e.kind==='cas-failed')).toBe(false)
    expect(snapshot(exhausted)).toMatchObject({state:0,refLine:707,phase:{C:'failed'}})
    expect(source[exhausted.line-1]).toContain('left < 0 || compareAndSetState')
    const retry=aqsTransition(aqsTransition(exhausted,'C','enqueue'),'C','try')
    expect(snapshot(retry).refLine).toBe(707)
    expect(source[retry.line-1]).toContain('left < 0')
    const cancel=aqsTransition(retry,'C','cancel')
    expect(source[cancel.line-1]).toContain('acquireSharedInterruptibly')
    expect(snapshot(cancel)).toMatchObject({state:0,holders:['A','B'],queue:[]})
    const failed=scriptedAqs('exclusive').find(e=>e.kind==='cas-failed')!
    expect(source[failed.line-1]).toContain('compareAndSetState(0, 1)')
  })
  it('允许非公平竞争，阻止误把 unpark 当作获得锁',()=>{
    let e=startAqs('exclusive')
    for(const [actor,op] of [['A','try'],['B','try'],['B','enqueue'],['B','park'],['A','release'],['C','try'],['B','try']] as const) e=aqsTransition(e,actor,op)
    expect(snapshot(e).owner).toBe('C')
    expect(snapshot(e).phase.B).toBe('queued')
    expect(snapshot(aqsTransition(e,'B','cancel')).queue).toEqual([])
  })
  it('共享许可守恒且同步队列内没有重复节点',()=>{
    const steps=scriptedAqs('shared')
    for(const e of steps) {
      const s=snapshot(e)
      expect(s.state+s.holders.length).toBe(2)
      expect(new Set(s.queue).size).toBe(s.queue.length)
      expect(s.owner).toBeNull()
    }
    expect(snapshot(steps.at(-1)!).state).toBe(2)
    const invalid:AqsAction[]=['await','release','cancel','park','enqueue','signal']
    for(const op of invalid)expect(()=>aqsTransition(steps[0],'A',op)).toThrow()
  })
})
