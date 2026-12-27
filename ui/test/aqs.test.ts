import {it,expect,describe} from 'vitest'
import {allowed,aqsTransition,scriptedAqs,startAqs,type AqsSnapshot,type AqsAction} from '../src/models/aqs'
import type { LabEvent } from '../src/types'
const snapshot=(e:LabEvent)=>e.view as AqsSnapshot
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
    expect(snapshot(aqsTransition(after,'A','try')).owner).toBe('A')
    expect(snapshot(after).queue).toEqual(['A'])
    expect(snapshot(steps.at(-1)!).state).toBe(0)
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
