import { useState } from 'react'
import type { LabEvent, VisualProps } from '../types'
import { isCollectionView } from '../lessons/collectionModel'
import type { ArrayView, CollectionView, LinkView } from '../lessons/collectionModel'
import { activateWithKeyboard, HeapDiagram, TreeDiagram, useDiagramWidth } from './collectionTree'
import { HashDiagram } from './collectionHash'
import './collections.css'

function metrics(v: CollectionView): [string, number | string][] {
  switch (v.type) {
    case 'array': return [['size', v.size], ['容量', v.slots.length], ['空槽', v.slots.length - v.size]]
    case 'heap': return [['size', v.size], ['堆顶', v.slots[0]], ['比较', v.comparisons.length]]
    case 'deque': return [['head', v.head], ['tail', v.tail], ['数组长度', v.slots.length]]
    case 'linked': case 'order': return [['size', v.nodes.length], ['首', v.nodes[0]?.id], ['尾', v.nodes.at(-1)?.id ?? '∅']]
    case 'tree': return [['size', v.nodes.length], ['根', v.root]]
    case 'concurrent': return [['表长', v.capacity], ['sizeCtl', v.threshold]]
    case 'hash': return [
      ['size', v.buckets.reduce((sum, bin) => sum + bin.nodes.length, 0)],
      ['表长', v.capacity], [v.capacity ? '阈值' : '分配目标', v.threshold],
    ]
  }
}

function ArrayDiagram({ view, previous, events, index, token }: {
  view: ArrayView; previous?: ArrayView; events: LabEvent[]; index: number; token: string
}) {
  const [selection, select] = useState<{ token: string; cell: number }>()
  const capacity = view.slots.length
  const path: number[] = []
  for (const event of events.slice(0, index + 1)) {
    const v = event.view
    if (isCollectionView(v) && v.type === 'array' && path.at(-1) !== v.slots.length) path.push(v.slots.length)
  }
  const changed = (i: number) => previous?.slots[i] !== view.slots[i] && (view.slots[i] || previous?.slots[i])
  const selected = selection?.token === token && selection.cell < capacity ? selection.cell : view.slots.findIndex((_, i) => changed(i))
  return <>
    <div className="cl-label"><b>elementData</b><span>下标从 0 开始</span></div>
    {capacity === 0 ? <div className="cl-empty">
      <code>Object[0]</code>
      <span>底层数组目前为空</span>
      <small>{view.operation === 'trimToSize()' ? '空表主动收缩后，底层数组长度也变为 0。'
        : '无参构造后首次追加，会按默认容量申请 10 个槽。'}</small>
    </div> : <div className="cl-slots">
      {view.slots.map((value, i) => <button type="button" key={i} aria-label={'下标 ' + i + '，' + (value || '空槽')}
        aria-pressed={selected === i} onClick={() => select({ token, cell: i })}
        className={'cl-slot' + (value ? '' : ' is-empty') + (changed(i) ? ' is-new' : '')}>
        <strong>{value || '·'}</strong><small>{i}</small>
      </button>)}
    </div>}
    {selected >= 0 && <div className="cl-readout" aria-live="polite">
      <b>elementData[{selected}]</b>
      <span>{selected < view.size ? '值为 ' + view.slots[selected] : '空槽，下标已超出 list.get 可访问范围'}</span>
    </div>}
    <div className="cl-order"><span>已观察到的容量</span><code>{path.join(' → ') || capacity}</code></div>
  </>
}

function LinkDiagram({ view, token, lru }: { view: LinkView; token: string; lru: boolean }) {
  const [picked, setPicked] = useState<{ token: string; id: string }>()
  const nodes = view.nodes
  const ordered = view.type === 'order'
  const current = nodes.find(n => n.id === (picked?.token === token ? picked.id : view.focus)) ?? nodes[0]
  const panel = useDiagramWidth()
  const stride = Math.max(58, Math.min(102, (panel.width + 14) / nodes.length))
  const width = Math.max(154, nodes.length * stride - 14)
  const x = (i: number) => width / 2 + (i - (nodes.length - 1) / 2) * stride
  const half = Math.min(31, stride / 2 - 11)
  const start = half + 2, end = stride - half - 2
  const arrows = `M${start} -7 H${end} m-6 -5 l6 5 -6 5 M${end} 7 H${start} m6 -5 l-6 5 6 5`
  return <>
    <div className="cl-label">
      <b>{lru ? '最近使用顺序' : ordered ? '访问链' : '双向链表'}</b>
      <span>{view.removed ? <strong className="cl-warning">{lru ? '淘汰 ' : '移除 '}{view.removed}</strong> : '点选节点查看指针'}</span>
    </div>
    <div className="cl-list-stage" ref={panel.ref}>
      <svg role="group" aria-label="双向节点图" viewBox={'0 0 ' + width + ' 118'} style={{ width, maxWidth: '100%', height: 'auto' }}>
        {nodes.map((node, i) => {
          const active = node.id === current?.id
          const pick = () => setPicked({ token, id: node.id })
          const first = i === 0
          const last = i === nodes.length - 1
          return <g className={'cl-choice cl-link' + (active ? ' is-active' : '')}
            role="button" tabIndex={0} aria-pressed={active} aria-label={'节点 ' + node.id}
            onKeyDown={e => activateWithKeyboard(e, pick)} onClick={pick} key={node.id}
            style={{ transform: 'translate(' + x(i) + 'px,58px)' }}>
            <title>{node.id + '，前驱 ' + (node.prev || '无') + '，后继 ' + (node.next || '无')}</title>
            {!last && <path className="cl-pointer" d={arrows}/>}
            <rect className="cl-link-box" x={-half} y="-25" width={half * 2} height="50" rx="8"/>
            <text textAnchor="middle" className="cl-link-id" y={ordered ? 0 : 6}>{node.id}</text>
            {ordered && <text textAnchor="middle" className="cl-index" y={17}>{node.value}</text>}
            {first && <text textAnchor="middle" y={-36} className="cl-end">{lru ? 'LRU' : ordered ? 'head' : 'first'}</text>}
            {last && <text textAnchor="middle" y={44} className="cl-end">{lru ? 'MRU' : ordered ? 'tail' : 'last'}</text>}
          </g>
        })}
      </svg>
    </div>
    {current && <div className="cl-readout" aria-live="polite">
      <b>{current.id}{current.value && ' = ' + current.value}</b>
      <span>{ordered ? 'before' : 'prev'} → {current.prev || 'null'}</span>
      <span>{ordered ? 'after' : 'next'} → {current.next || 'null'}</span>
    </div>}
    {lru && <div className="cl-note">从左向右，依次是最久未使用到最近使用的条目。</div>}
  </>
}

function DequeDiagram({ view, token }: { view: ArrayView; token: string }) {
  const [picked, setPicked] = useState<{ token: string; cell: number }>()
  const n = view.slots.length
  const selected = picked?.token === token && picked.cell < n ? picked.cell : view.head
  const logical = Array.from({ length: view.size }, (_, i) => (view.head + i) % n)
  return <div className="cl-deque">
    <svg role="group" aria-label="环形数组，顺时针为下标递增方向" viewBox="0 0 244 244">
      <circle cx="122" cy="122" r="86" className="cl-orbit"/>
      <text x="122" y="117" textAnchor="middle" className="cl-size">{view.size}</text>
      <text x="122" y="139" textAnchor="middle" className="cl-index">队列元素</text>
      {view.slots.map((item, i) => {
        const angle = (i / n) * 2 * Math.PI
        const x = (r: number) => 122 + Math.sin(angle) * r
        const y = (r: number) => 122 - Math.cos(angle) * r
        const pick = () => setPicked({ token, cell: i })
        return <g role="button" tabIndex={0} key={i} aria-label={'下标 ' + i + '，' + (item || '空槽')}
          aria-pressed={selected === i} onClick={pick} onKeyDown={e => activateWithKeyboard(e, pick)}
          className={'cl-choice cl-ring' + (i === view.head ? ' is-head' : '') + (i === view.tail ? ' is-tail' : '')
            + (selected === i ? ' is-active' : '') + (!item ? ' is-empty' : '')}
          style={{ transform: 'translate(' + x(86) + 'px,' + y(86) + 'px)' }}>
          <circle r={18.5} className="cl-halo"/>
          <circle r={15} className="cl-ring-dot"/>
          <text y="5" textAnchor="middle" className="cl-ring-label">{item || '·'}</text>
          <text x={x(111) - x(86)} y={y(111) - y(86) + 4} textAnchor="middle" className="cl-index">{i}</text>
        </g>
      })}
    </svg>
    <div className="cl-ring-notes">
      <div className="cl-label"><b>顺时针读取</b></div>
      <div className="cl-note"><i className="cl-head-pin"/>head = {view.head}　队首</div>
      <div className="cl-note"><i className="cl-tail-pin"/>tail = {view.tail}　下次尾插</div>
      <div className="cl-order"><span>逻辑顺序</span><code>{logical.map(i => view.slots[i]).join(' → ') || '∅'}</code></div>
      <div className="cl-readout" aria-live="polite"><b>槽 {selected}</b>
        <span>{view.slots[selected] ? '逻辑位置 ' + logical.indexOf(selected) : '空槽'}</span>
      </div>
    </div>
  </div>
}

function Diagram({ view, previous, token, ...props }: VisualProps & {
  view: CollectionView; previous?: CollectionView; token: string
}) {
  const { lesson, events, index } = props
  switch (view.type) {
    case 'array':
      return <ArrayDiagram view={view} previous={previous?.type === 'array' ? previous : undefined}
        events={events} index={index} token={token}/>
    case 'deque': return <DequeDiagram view={view} token={token}/>
    case 'heap': return <HeapDiagram current={view} previous={previous?.type === 'heap' ? previous : undefined} token={token}/>
    case 'linked': case 'order': return <LinkDiagram view={view} token={token} lru={lesson.id === 'lru'}/>
    case 'hash': case 'concurrent':
      return <HashDiagram id={lesson.id} view={view} events={events} index={index} token={token}/>
    case 'tree': return <>
      <div className="cl-label"><b>红黑树</b><span>点选节点核对父子关系</span></div>
      <TreeDiagram nodes={view.nodes} root={view.root} focus={view.focus} token={token}/>
      <div className="cl-order"><span>中序遍历</span><code>{view.nodes.map(n => n.id).join(' → ')}</code></div>
    </>
  }
}

export function CollectionsView(props: VisualProps) {
  const { lesson, event, events, index, mode } = props
  const view = event.view
  if (!isCollectionView(view, lesson.id)) {
    return <div className="cl-lab"><div className="cl-note">当前事件没有可解析的集合快照。{event.message}</div></div>
  }
  const prev = events[index - 1]?.view
  const previous = isCollectionView(prev, lesson.id) ? prev : undefined
  const token = [lesson.id, mode, index, event.atMs, view.operation].join('/')
  return <div className="cl-lab" data-collection={lesson.id} aria-label={lesson.title}>
    <div className="cl-diagram" key={lesson.id}>
      <div className="cl-head">
        <code>{view.operation}</code>
        <div className="cl-metrics">
          {metrics(view).map(([key, value]) => <span key={key}>{key} <b>{value}</b></span>)}
        </div>
      </div>
      <Diagram {...props} view={view} previous={previous} token={token}/>
    </div>
  </div>
}
