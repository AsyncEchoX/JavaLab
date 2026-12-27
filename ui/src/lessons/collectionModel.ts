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

export function spreadHash(raw: number, concurrent = false) {
  const mixed = raw ^ (raw >>> 16)
  return concurrent ? mixed & 0x7fffffff : mixed
}

export function tableIndex(hash: number, capacity: number) {
  return capacity > 0 ? hash & (capacity - 1) : -1
}

// Imported recordings may contain unrelated frames. Bound all sizes before computing a diagram.
const object = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v)
const short = (v: unknown): v is string => typeof v === 'string' && v.length <= 128
const int = (v: unknown): v is number =>
  typeof v === 'number' && Number.isInteger(v) && v >= -2147483648 && v <= 2147483647
const list = (v: unknown, max: number): v is unknown[] => Array.isArray(v) && v.length <= max
const strings = (v: unknown, max: number) => list(v, max) && v.every(short)
const nodes = (v: unknown) =>
  list(v, 24) && v.every(n => object(n) && short(n.id) && short(n.value) && short(n.left) &&
    short(n.right) && typeof n.red === 'boolean')

export function isCollectionView(v: unknown): v is CollectionView {
  if (!object(v) || !short(v.operation)) return false
  switch (v.type) {
    case 'array': case 'heap': case 'deque':
      return list(v.slots, 64) && v.slots.every(short) && int(v.size) && v.size >= 0 &&
        v.size <= v.slots.length && int(v.head) && int(v.tail) && strings(v.comparisons, 32)
    case 'linked': case 'order':
      return short(v.focus) && short(v.removed) && list(v.nodes, 16) && v.nodes.every(n =>
        object(n) && short(n.id) && short(n.value) && short(n.prev) && short(n.next))
    case 'tree':
      return short(v.root) && short(v.focus) && nodes(v.nodes)
    case 'hash': case 'concurrent':
      return int(v.capacity) && v.capacity >= 0 && v.capacity <= 128 && int(v.threshold) &&
        int(v.raw) && int(v.spread) && int(v.index) && short(v.focus) && strings(v.probes, 32) &&
        list(v.buckets, 64) && v.buckets.every(b => object(b) && int(b.index) && short(b.root) && nodes(b.nodes))
    default: return false
  }
}
