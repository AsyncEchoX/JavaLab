import { describe, expect, it } from 'vitest'
import catalog from '../../catalog.json'
import { collectionOptions, collectionsLessons } from '../src/lessons/collections'
import { isCollectionView, spreadHash, tableIndex } from '../src/lessons/collectionModel'

describe('集合实验教学数据', () => {
  it('目录、参数和课程严格对应', () => {
    expect(collectionsLessons.map(l => l.id)).toEqual(catalog.collections)
    expect(Object.keys(collectionOptions)).toEqual(catalog.collections)
    for (const options of Object.values(collectionOptions)) {
      for (const { min, max, initial } of options) {
        expect(initial).toBeGreaterThanOrEqual(min)
        expect(initial).toBeLessThanOrEqual(max)
      }
    }
  })

  it.each(collectionsLessons)('$id 的步骤指向可解释的源码行，图形数据完整', lesson => {
    const lines = lesson.source.split('\n')
    expect(lesson.group).toBe('collections')
    expect(lesson.reference.path).toMatch(/^java\/util\/(concurrent\/)?\w+\.java$/)
    expect(lesson.reference.line).toBeGreaterThan(0)
    expect(lesson.questions.length).toBeGreaterThanOrEqual(2)
    expect(lesson.pitfalls.length).toBeGreaterThanOrEqual(2)
    for (const line of lines.filter(s => !/^\s*[});]+\s*$/.test(s))) {
      expect(line).toMatch(/\/\/\s*.+/)
    }
    expect(lesson.steps!.length).toBeGreaterThanOrEqual(4)
    for (const step of lesson.steps!) {
      expect(lines[step.line - 1]).toContain('//')
      expect(step.actor).toBe('教学模型')
      const v = step.view
      if (!isCollectionView(v)) throw new Error('模拟步骤缺少合法的集合快照')
      if (v.type === 'hash' || v.type === 'concurrent') {
        expect(v.index).toBe(tableIndex(spreadHash(v.raw, v.type === 'concurrent'), v.capacity))
        for (const b of v.buckets) {
          expect(b.index).toBeGreaterThanOrEqual(0)
          expect(b.index).toBeLessThan(v.capacity)
          if (b.root) expect(b.nodes.find(n => n.id === b.root)?.red).toBe(false)
        }
      }
      if (v.type === 'deque') {
        expect(v.tail).toBe((v.head + v.size) % v.slots.length)
        expect(v.slots[v.tail]).toBe('')
      }
      if (v.type === 'order' || v.type === 'linked') {
        v.nodes.forEach((n, i) => {
          expect(n.prev).toBe(v.nodes[i - 1]?.id ?? '')
          expect(n.next).toBe(v.nodes[i + 1]?.id ?? '')
        })
      }
    }
  })

  it('正确处理 32 位补码、尚未分配的表和 ConcurrentHashMap 的符号位', () => {
    expect(spreadHash(65541)).toBe(65540)
    expect(tableIndex(65540, 16)).toBe(4)
    expect(spreadHash(-1)).toBe(-65536)
    expect(spreadHash(-2147483648)).toBe(-2147450880)
    expect(spreadHash(-2147483648, true)).toBe(32768)
    expect(tableIndex(-65536, 0)).toBe(-1)
    for (const length of [2, 4, 8, 16, 32, 64]) {
      for (const value of [-2147483648, -70000, -1, 0, 15, 65541, 2147483647]) {
        const idx = tableIndex(spreadHash(value), length)
        expect(idx).toBeGreaterThanOrEqual(0)
        expect(idx).toBeLessThan(length)
      }
    }
  })

  it('拒绝缺字段或超大图形，避免导入数据触发无界绘制', () => {
    expect(isCollectionView(null)).toBe(false)
    expect(isCollectionView({ type: 'hash', operation: 'put', capacity: 16 })).toBe(false)
    const hash = collectionsLessons.find(l => l.id === 'hashmap')!.steps![1].view as object
    expect(isCollectionView({ ...hash, capacity: 1_000_000_000 })).toBe(false)
    expect(isCollectionView({ ...hash, buckets: [{ index: 0, nodes: [null] }] })).toBe(false)
  })
})
