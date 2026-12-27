import { describe, expect, it } from 'vitest'
import catalog from '../../catalog.json'
import { collectionOptions, collectionsLessons } from '../src/lessons/collections'
import { isCollectionId, isCollectionView, spreadHash, tableIndex } from '../src/lessons/collectionModel'
import type { ArrayView, HashView, LinkView, TreeView } from '../src/lessons/collectionModel'

const frame = (id: string, index: number) => structuredClone(collectionsLessons.find(l => l.id === id)!.steps![index].view)

describe('集合实验教学数据', () => {
  it('目录、参数和课程严格对应', () => {
    expect(collectionsLessons.map(l => l.id)).toEqual(catalog.collections)
    expect(Object.keys(collectionOptions)).toEqual(catalog.collections)
    expect(catalog.collections.every(isCollectionId)).toBe(true)
    expect(['pool', 'cas', 'toString', '__proto__'].some(isCollectionId)).toBe(false)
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

  it('复算哈希与桶位置，拒绝错误表长、阈值、桶号和重复节点', () => {
    const view = frame('hashmap', 1) as HashView
    const bucket = view.buckets[0]
    for (const defect of [
      { capacity: 15 }, { threshold: 16 }, { raw: -2147483649 }, { spread: 65541 }, { index: 5 },
      { buckets: [{ ...bucket, index: 5 }] }, { buckets: [{ ...bucket, index: 16 }] },
      { buckets: [bucket, bucket] }, { buckets: [{ ...bucket, nodes: [...bucket.nodes, ...bucket.nodes] }] },
    ]) expect(isCollectionView({ ...view, ...defect }, 'hashmap')).toBe(false)
    expect(isCollectionView(view, 'hashmap-collision')).toBe(false)
    expect(isCollectionView(view, 'arraylist')).toBe(false)
    const split = frame('hashmap-resize', 4) as HashView
    split.buckets[0].nodes[1].id = '9'
    expect(isCollectionView(split, 'hashmap-resize')).toBe(false)
  })

  it('区分桶内 next 次序和树的中序次序，检查空悬子节点、环及红黑性质', () => {
    const view = frame('hashmap-tree', 1) as HashView
    const bucket = view.buckets[0]
    expect(isCollectionView(view, 'hashmap-tree')).toBe(true)
    for (const defect of [{ left: 'K4' }, { right: 'K0' }, { left: 'K6', right: 'K2' }, { red: true }]) {
      const nodes = bucket.nodes.map(n => n.id === bucket.root ? { ...n, ...defect } : n)
      expect(isCollectionView({ ...view, buckets: [{ ...bucket, nodes }] }, 'hashmap-tree')).toBe(false)
    }
    const tree = frame('treemap', 2) as TreeView
    expect(isCollectionView({ ...tree, nodes: [...tree.nodes].reverse() }, 'treemap')).toBe(false)
    tree.nodes[0].red = true
    expect(isCollectionView(tree, 'treemap')).toBe(false)
  })

  it('校验数组有效区、堆序、环形首尾位置和双向链', () => {
    const array = frame('arraylist', 1) as ArrayView
    array.slots[2] = '3'
    expect(isCollectionView(array, 'arraylist')).toBe(false)
    const heap = frame('priorityqueue', 2) as ArrayView
    heap.slots[0] = '99'
    expect(isCollectionView(heap, 'priorityqueue')).toBe(false)
    const deque = frame('arraydeque', 3) as ArrayView
    for (const defect of [{ head: -1 }, { tail: 5 }, { tail: 1 }, { slots: [], head: 0, tail: 0, size: 0 }]) {
      expect(isCollectionView({ ...deque, ...defect }, 'arraydeque')).toBe(false)
    }
    const linked = frame('linkedlist', 1) as LinkView
    linked.nodes[1].prev = 'B'
    expect(isCollectionView(linked, 'linkedlist')).toBe(false)
  })
})
