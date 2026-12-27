/** Mirrors the immutable snapshots in CollectionSnapshots.java. "" denotes an unused slot or null link. */
export type ArrayView = {
  type: 'array' | 'heap' | 'deque'
  operation: string
  slots: string[]
  size: number
  head: number
  tail: number
  comparisons: string[]
}
export type Link = { id: string; value: string; prev: string; next: string }
export type LinkView = {
  type: 'linked' | 'order'
  operation: string
  nodes: Link[]
  focus: string
  removed: string
}
export type TreeNode = { id: string; value: string; left: string; right: string; red: boolean }
export type TreeView = { type: 'tree'; operation: string; root: string; focus: string; nodes: TreeNode[] }
export type Bucket = { index: number; nodes: TreeNode[]; root: string }
export type HashView = {
  type: 'hash' | 'concurrent'
  operation: string
  capacity: number
  threshold: number
  buckets: Bucket[]
  focus: string
  raw: number
  spread: number
  index: number
  probes: string[]
}
export type CollectionView = ArrayView | LinkView | TreeView | HashView

const viewKinds = new Map<string, CollectionView['type']>([
  ['arraylist', 'array'], ['linkedlist', 'linked'], ['linkedhashmap', 'order'], ['lru', 'order'],
  ['hashmap', 'hash'], ['hashmap-collision', 'hash'], ['hashmap-resize', 'hash'], ['hashmap-tree', 'hash'],
  ['concurrenthashmap', 'concurrent'], ['priorityqueue', 'heap'], ['treemap', 'tree'], ['arraydeque', 'deque'],
])

export function isCollectionId(id: string) {
  return viewKinds.has(id)
}

export function spreadHash(raw: number, concurrent = false) {
  const mixed = raw ^ (raw >>> 16)
  return concurrent ? mixed & 0x7fffffff : mixed
}

export function tableIndex(hash: number, capacity: number) {
  return capacity > 0 ? hash & (capacity - 1) : -1
}

// Imported frames use only the bounded scalar data from CollectionSnapshots.java.
// Reject inconsistent shapes before SVG layout, even for files with a correct archive checksum.
const object = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v)
const short = (v: unknown): v is string => typeof v === 'string' && v.length <= 128
const int = (v: unknown): v is number =>
  typeof v === 'number' && Number.isInteger(v) && v >= -2147483648 && v <= 2147483647
const list = (v: unknown, max: number): v is unknown[] => Array.isArray(v) && v.length <= max
const strings = (v: unknown, max: number): v is string[] => list(v, max) && v.every(short)
const numberLabel = (v: unknown): v is string => short(v) && /^-?\d{1,3}$/.test(v)
const keyLabel = (v: unknown): v is string => short(v) && /^(?:K?\d{1,3}|K|null)$/.test(v)
const nodes = (v: unknown): v is TreeNode[] =>
  list(v, 24) && v.length > 0 && v.every(n => object(n) && keyLabel(n.id) && numberLabel(n.value) &&
    short(n.left) && short(n.right) && typeof n.red === 'boolean')

// Numeric TreeMap keys and Comparable<K> collision keys have the same strict numeric ordering.
// HashMap's next chain may differ from in-order traversal. Only TreeMap stores nodes in sorted order.
function redBlackTree(entries: TreeNode[], root: string, treeMap: boolean) {
  const lookup = new Map(entries.map(node => [node.id, node]))
  if (lookup.size !== entries.length || lookup.get(root)?.red !== false) return false
  const seen = new Set<string>()
  let index = 0
  function height(id: string, low: number, high: number, parentRed: boolean): number {
    if (id === '') return 0
    const node = lookup.get(id)
    if (!node || seen.has(id) || (parentRed && node.red)) return -1
    const n = Number(treeMap ? id : id.slice(1))
    if (!(low < n && n < high) || id !== (treeMap ? '' : 'K') + n) return -1
    seen.add(id)
    const left = height(node.left, low, n, node.red)
    if (left < 0 || (treeMap && entries[index++] !== node)) return -1
    const right = height(node.right, n, high, node.red)
    return left === right ? left + (node.red ? 0 : 1) : -1
  }
  return height(root, -Infinity, Infinity, false) > 0 && seen.size === entries.length
}

function hashShape(v: Record<string, unknown>, lessonId?: string) {
  const { capacity, threshold, raw, spread, index, focus, probes, buckets } = v
  const concurrent = v.type === 'concurrent'
  if (!int(capacity) || capacity < 0 || capacity > 128 || (capacity & (capacity - 1)) !== 0 ||
    !int(threshold) || !int(raw) || spread !== spreadHash(raw, concurrent) || index !== tableIndex(spread, capacity) ||
    !keyLabel(focus) || !strings(probes, 32) || !probes.every(keyLabel) || !list(buckets, 64)) return false
  if (!capacity) {
    if (buckets.length || probes.length || focus !== 'K') return false
    if (concurrent) return threshold === 0 && raw === 75
    return (!lessonId || lessonId === 'hashmap') && threshold > 0 && threshold <= 128 &&
      (threshold & (threshold - 1)) === 0
  }
  if (threshold !== Math.floor(capacity * 0.75) || buckets.length === 0) return false
  const occupied = new Set<number>()
  const keys = new Set<string>()
  for (const b of buckets) {
    if (!object(b) || !int(b.index) || b.index < 0 || b.index >= capacity || occupied.has(b.index) ||
      !short(b.root) || !nodes(b.nodes)) return false
    occupied.add(b.index)
    if (b.root) {
      if (capacity < 64 || concurrent || (lessonId && lessonId !== 'hashmap-tree') ||
        !redBlackTree(b.nodes, b.root, false)) return false
    } else if (b.nodes.some(n => n.left || n.right || n.red)) return false
    for (const node of b.nodes) {
      if (keys.has(node.id) || (node.id === focus && b.index !== index)) return false
      keys.add(node.id)
      if (node.id === 'null' && b.index !== 0) return false
      if (lessonId === 'hashmap-resize' && (!numberLabel(node.id) ||
        tableIndex(spreadHash(Number(node.id)), capacity) !== b.index)) return false
    }
  }
  if (keys.size > threshold) return false
  switch (lessonId) {
    case 'hashmap': return (focus === 'K' || (focus === 'null' && raw === 0)) &&
      keys.has(focus) && keys.has('K') && keys.size === (keys.has('null') ? 2 : 1)
    case 'hashmap-tree': case 'hashmap-collision':
      return raw === (lessonId === 'hashmap-tree' ? 1 : 5) && occupied.size === 1 && occupied.has(index) &&
        /^K\d+$/.test(focus) && [...keys].every(k => /^K\d+$/.test(k))
    case 'hashmap-resize': return String(raw) === focus && keys.has(focus)
    case 'concurrenthashmap': return raw === 75 && focus === 'K' && keys.size === 1 && keys.has('K')
    default: return true
  }
}

export function isCollectionView(v: unknown, lessonId?: string): v is CollectionView {
  if (!object(v) || !short(v.operation) || !v.operation.trim()) return false
  if (lessonId !== undefined && v.type !== viewKinds.get(lessonId)) return false
  switch (v.type) {
    case 'array': case 'heap': case 'deque': {
      const { slots, size, head, tail, comparisons } = v
      if (!strings(slots, 64) || !int(size) || size < 0 || size > slots.length ||
        !int(head) || !int(tail) || !strings(comparisons, 32)) return false
      const length = slots.length
      if (v.type === 'deque') {
        if (head < 0 || head >= length || size >= length || tail !== (head + size) % length) return false
        return slots.every((item, i) => (i - head + length) % length < size ? /^[A-Z]$/.test(item) : item === '')
      }
      if (head !== -1 || tail !== -1 || !slots.every((item, i) => i < size ? numberLabel(item) : item === '')) return false
      return v.type === 'array' || (size > 0 && slots.slice(1, size).every((item, i) => Number(slots[i >> 1]) <= Number(item)))
    }
    case 'linked': case 'order': {
      const { nodes: links } = v
      if (!short(v.focus) || !short(v.removed) || !list(links, 16) || !links.length ||
        !links.every((n): n is Link => object(n) && short(n.id) && /^[A-Z]$/.test(n.id) && short(n.prev) && short(n.next) &&
          (v.type === 'order' ? numberLabel(n.value) : n.value === ''))) return false
      const ids = links.map(n => n.id)
      return new Set(ids).size === ids.length && !ids.includes(v.removed) &&
        links.every((n, i) => n.prev === (ids[i - 1] ?? '') && n.next === (ids[i + 1] ?? ''))
    }
    case 'tree':
      return short(v.root) && short(v.focus) && nodes(v.nodes) && redBlackTree(v.nodes, v.root, true)
    case 'hash': case 'concurrent': return hashShape(v, lessonId)
    default: return false
  }
}
