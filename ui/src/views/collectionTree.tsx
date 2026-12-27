import { useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import type { ArrayView, TreeNode } from '../lessons/collectionModel'

type Dot = TreeNode & { x: number; depth: number; parent: string; label: string }

export function activateWithKeyboard(e: KeyboardEvent<SVGGElement>, pick: () => void) {
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault()
    pick()
  }
}

// Keep labels at native size by reducing space between nodes when the panel narrows.
export function useDiagramWidth() {
  const ref = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(Infinity)
  useLayoutEffect(() => {
    const element = ref.current
    if (!element || typeof ResizeObserver === 'undefined') return
    const style = getComputedStyle(element)
    setWidth(element.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight))
    const observer = new ResizeObserver(([entry]) => setWidth(Math.floor(entry.contentRect.width)))
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  return { ref, width }
}

// Same-level nodes are at least two in-order columns apart, so 22 px leaves room for a 42 px halo.
export function layoutTree(nodes: TreeNode[], root: string, heap = false, available = Infinity) {
  const lookup = new Map(nodes.map(node => [node.id, node]))
  const dots: Dot[] = []
  const visited = new Set<string>()
  const naturalGap = nodes.length <= 5 ? 64 : nodes.length <= 8 ? 51 : 43
  const gap = Math.max(22, Math.min(naturalGap, (available - 50) / Math.max(1, nodes.length - 1)))
  let deepest = 0
  function visit(id: string, parent: string, depth: number) {
    const current = lookup.get(id)
    if (!current || !id || visited.has(id) || depth >= 24) return
    visited.add(id)
    visit(current.left, id, depth + 1)
    deepest = Math.max(deepest, depth)
    dots.push({
      ...current, x: 25 + dots.length * gap, depth, parent,
      label: heap ? current.value : id,
    })
    visit(current.right, id, depth + 1)
  }
  visit(root, '', 0)
  const width = Math.max(0, dots.length - 1) * gap + 50
  const rowGap = deepest > 3 ? 38 : 47
  return { dots, width, height: deepest * rowGap + 49, rowGap }
}

function heapTree(view: ArrayView): TreeNode[] {
  return view.slots.slice(0, view.size).map((value, index) => ({
    id: String(index), value, red: false,
    left: 2 * index + 1 < view.size ? String(2 * index + 1) : '',
    right: 2 * index + 2 < view.size ? String(2 * index + 2) : '',
  }))
}

type DiagramProps = {
  nodes: TreeNode[]
  root: string
  focus: string
  token: string
  heap?: boolean
  changed?: Set<string>
}

export function TreeDiagram({ nodes, root, focus, token, heap = false, changed }: DiagramProps) {
  const [chosen, choose] = useState<{ token: string; id: string }>()
  const panel = useDiagramWidth()
  const { dots, width, height, rowGap } = layoutTree(nodes, root, heap, panel.width)
  const byId = new Map(dots.map(dot => [dot.id, dot]))
  const current = byId.get(chosen?.token === token ? chosen.id : focus) ?? byId.get(root)
  if (!current) return <div className="cl-note">当前快照缺少有效的根节点。</div>

  const related = [current.left, current.right, current.parent]
  const y = (dot: Dot) => dot.depth * rowGap + 25
  const label = (id: string) => byId.get(id)?.label ?? '∅'
  const path = [current]
  while (path[0].parent && path.length < 24) {
    const parent = byId.get(path[0].parent)
    if (!parent) break
    path.unshift(parent)
  }
  const pathIds = new Set(path.map(n => n.id))

  return <div className="cl-tree" ref={panel.ref}>
    <svg className="cl-tree-canvas" role="group" aria-label={heap ? '小顶堆结构' : '红黑树结构'}
      viewBox={['0 0', width, height].join(' ')} style={{ width, maxWidth: '100%', height: 'auto' }}>
      {dots.map(child => {
        const parent = byId.get(child.parent)
        if (!parent) return null
        return <line key={child.id} x1={parent.x} y1={y(parent)} x2={child.x} y2={y(child)}
          className={pathIds.has(child.id) ? 'cl-branch is-path' : 'cl-branch'}/>
      })}
      {dots.map(dot => {
        const active = dot.id === current.id
        const pick = () => choose({ token, id: dot.id })
        const color = heap ? 'heap' : dot.red ? 'red' : 'black'
        const caption = heap ? '下标 ' + dot.id + '，值 ' + dot.value
          : (dot.red ? '红色节点 ' : '黑色节点 ') + dot.id + '，值 ' + dot.value
        return <g key={dot.id} role="button" tabIndex={0} aria-label={caption} aria-pressed={active}
          className={'cl-choice cl-tree-node is-' + color + (active ? ' is-active' : '')
            + (related.includes(dot.id) ? ' is-related' : '') + (changed?.has(dot.id) ? ' is-changed' : '')}
          style={{ transform: 'translate(' + dot.x + 'px,' + y(dot) + 'px)' }}
          onKeyDown={e => activateWithKeyboard(e, pick)} onClick={pick}>
          <title>{caption + '，左 ' + label(dot.left) + '，右 ' + label(dot.right)}</title>
          <circle r={21} className="cl-halo" />
          <circle r={17} className="cl-tree-dot" />
          <text y={4} textAnchor="middle">{dot.label}</text>
        </g>
      })}
    </svg>
    <div className="cl-readout" aria-live="polite">
      <b>{heap ? '[' + current.id + '] ' + current.value : current.id + ' = ' + current.value}</b>
      <span>父 {label(current.parent)}</span>
      <span>左 {label(current.left)}</span>
      <span>右 {label(current.right)}</span>
      {!heap && <span className="cl-color"><i className={current.red ? 'cl-red' : 'cl-black'} />{current.red ? '红' : '黑'}</span>}
    </div>
    {!heap && <div className="cl-route">根到所选节点 <code>{path.map(n => n.id).join(' → ')}</code>
      <span>黑节点 {path.filter(n => !n.red).length}</span>
    </div>}
  </div>
}

export function HeapDiagram({ current, previous, token }: { current: ArrayView; previous?: ArrayView; token: string }) {
  const changed = new Set<string>()
  current.slots.forEach((item, i) => {
    if (item && item !== previous?.slots[i]) changed.add(String(i))
  })
  const nodes = heapTree(current)
  return <>
    <div className="cl-strip">
      <span>底层数组</span>
      <div className="cl-slots is-small">
        {current.slots.slice(0, current.size).map((slot, i) =>
          <div className={'cl-slot' + (changed.has(String(i)) ? ' is-new' : '')} key={i}>
            <strong>{slot}</strong><small>{i}</small>
          </div>)}
      </div>
    </div>
    <TreeDiagram nodes={nodes} root="0" focus={[...changed][0] ?? '0'} token={token} heap changed={changed}/>
    <div className="cl-trail">
      <span>比较次序</span>
      {current.comparisons.length ? current.comparisons.map((pair, i) =>
        <code key={i}>{pair}</code>) : <span>本步没有调用比较器</span>}
    </div>
  </>
}
