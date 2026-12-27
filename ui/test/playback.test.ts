import {describe,it,expect} from 'vitest'
import {playbackClock} from '../src/models/playback'
import {measuredCpu} from '../src/models/metrics'

it('保留实测的零毫秒 CPU 时间，缺失值与 JVM 不支持的负数留空',()=>{
  expect([undefined,-.000001,0,1.2].map(measuredCpu)).toEqual([null,null,0,1.2])
})

describe('原始间隔回放',()=>{
  const marks=[100,100,102,134,150,190,500].map(atMs=>({atMs}))
  it('只合并同一刷新周期内已发生的事件，不把渲染耗时累加到下一帧',()=>{
    const clock=playbackClock(marks,0,1,2000)
    expect(clock.index).toBe(0)
    expect(clock.nextDelay(2000)).toBe(34)
    expect(clock.advance(2034)).toBe(3)
    expect(clock.nextDelay(2054)).toBe(14)
    expect(clock.advance(2068)).toBe(4)
    expect(clock.nextDelay(2078)).toBe(24)
    expect(clock.advance(2102)).toBe(5)
    expect(clock.nextDelay(2112)).toBe(288)
    expect(clock.advance(2400)).toBe(6)
    expect(clock.nextDelay(2400)).toBeNull()
  })
  it('从拖动位置或暂停位置按选定倍速重新计时',()=>{
    const fast=playbackClock(marks,5,2,500)
    expect(fast.nextDelay(510)).toBe(145)
    const slow=playbackClock(marks,5,.25,8000)
    expect(slow.nextDelay(8000)).toBe(1240)
    expect(slow.advance(9240)).toBe(6)
  })
  it('渲染延迟时追到当前时间，不修改记录或丢弃可单步访问的中间帧',()=>{
    const clock=playbackClock(marks,0,1,0)
    expect(clock.nextDelay(120)).toBe(0)
    expect(clock.advance(121)).toBe(5)
    expect(clock.nextDelay(146)).toBe(254)
    expect(marks.map(e=>e.atMs)).toEqual([100,100,102,134,150,190,500])
  })
})
