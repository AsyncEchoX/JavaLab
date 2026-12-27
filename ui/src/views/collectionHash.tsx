import { useState } from 'react'
import { Calculator, ChevronRight, RotateCcw, X } from 'lucide-react'
import { isCollectionView, spreadHash, tableIndex } from '../lessons/collectionModel'
import type { Bucket, HashView } from '../lessons/collectionModel'
import type { LabEvent } from '../types'
import { TreeDiagram } from './collectionTree'

function binary(n: number) {
  return (n >>> 0).toString(2).padStart(32, '0')
}

function BitRow({ label, value, count = 0 }: { label: string; value: number; count?: number }) {
  const digits = binary(value)
  return <div className="cl-bits">
    <span>{label}</span>
    <code title={'0x' + (value >>> 0).toString(16).toUpperCase().padStart(8, '0')}>
      <span>{digits.slice(0, 16)}</span>
      <span>{digits.slice(16, 32 - count)}</span><b>{digits.slice(32 - count)}</b>
    </code>
    <strong>{value}</strong>
  </div>
}

function HashMath({ raw, capacity, nullKey = false }: { raw: number; capacity: number; nullKey?: boolean }) {
  const mixed = spreadHash(raw)
  const bits = Math.max(0, Math.min(16, Math.floor(Math.log2(capacity || 1))))
  return <div className="cl-math">
    {nullKey ? <div className="cl-note">空键不调用 hashCode()，直接取 0。</div> : <>
      <BitRow label="h" value={raw}/>
      <BitRow label="h >>> 16" value={raw >>> 16}/>
    </>}
    <BitRow label={nullKey ? 'hash' : '异或 hash'} value={mixed} count={bits}/>
    {capacity > 0 && <>
      <BitRow label="掩码 n − 1" value={capacity - 1} count={bits}/>
      <BitRow label="按位与 &" value={tableIndex(mixed, capacity)} count={bits}/>
    </>}
  </div>
}

function CalculatorPanel({ raw, capacity }: { raw: number; capacity: number }) {
  const [input, setInput] = useState(String(raw))
  const [n, setN] = useState(capacity)
  const value = Number(input)
  const valid = /^-?\d+$/.test(input) && Number.isInteger(value) && value >= -2147483648 && value <= 2147483647
  const index = tableIndex(spreadHash(value), n)
  const digits = binary(value)
  return <div className="cl-calculator">
    <div className="cl-math-controls">
      <label>原始 h
        <input aria-label="试算原始哈希" type="text" inputMode="numeric" value={input} maxLength={11}
          onChange={e => setInput(e.target.value)} aria-invalid={!valid} />
      </label>
      <label>表长 n
        <select aria-label="试算表长" value={n} onChange={e => setN(Number(e.target.value))}>
          {[1, 2, 4, 8, 16, 32, 64, 128].map(length => <option key={length}>{length}</option>)}
        </select>
      </label>
      <button type="button" className="cl-action" onClick={() => { setInput(String(raw)); setN(capacity) }}>
        <RotateCcw size={13} />重置
      </button>
      {valid && <output className="cl-answer" aria-live="polite">桶号 {index}</output>}
    </div>
    {valid ? <>
      <div className="cl-note">点按二进制位切换 0 和 1，左上角是符号位。试算不会改动桶数组，切换步骤后重置。</div>
      <div className="cl-toggles" aria-label="切换哈希值的二进制位">
        {Array.from(digits, (bit, i) => <button type="button" key={i} aria-pressed={bit === '1'}
          aria-label={'第 ' + (31 - i) + ' 位'} title={'第 ' + (31 - i) + ' 位'}
          onClick={() => setInput(String(value ^ (1 << (31 - i))))}>{bit}</button>)}
      </div>
      <HashMath raw={value} capacity={n}/>
    </> : <div role="alert" className="cl-warning">请输入 −2147483648 到 2147483647 的整数。</div>}
  </div>
}

function BucketGrid({ view, selected, choose }: {
  view: HashView
  selected: number
  choose: (n: number) => void
}) {
  if (!view.capacity) return <div className="cl-empty">
    <code>table = null</code>
    <span>尚未分配桶数组</span>
    <small>首次分配的目标长度为 {view.threshold}，写入后再查看实际桶位。</small>
  </div>
  const bins = new Map(view.buckets.map(b => [b.index, b]))
  return <div className="cl-bucket-grid" style={{ '--cl-columns': Math.min(16, view.capacity) } as React.CSSProperties}>
    {Array.from({ length: view.capacity }, (_, i) => {
      const count = bins.get(i)?.nodes.length ?? 0
      const caption = i + ' 号桶，' + count + ' 个节点'
      return <button type="button" key={i} className={'cl-bucket' + (count ? ' has-data' : '') + (view.index === i ? ' is-target' : '')}
        title={caption} aria-label={caption} aria-pressed={selected === i} onClick={() => choose(i)}>
        <strong>{count || '·'}</strong><small>{i}</small>
      </button>
    })}
  </div>
}

function Chain({ bucket, focus, probes }: { bucket?: Bucket; focus: string; probes: string[] }) {
  if (!bucket?.nodes.length) return <span className="cl-note">空桶，首节点为 null</span>
  return <div className="cl-chain">
    {bucket.nodes.map((item, i) => <div className="cl-chain-segment" key={item.id}>
      {i > 0 && <ChevronRight size={13} aria-hidden="true" />}
      <div className={'cl-kv' + (item.id === focus ? ' is-active' : '') + (probes.includes(item.id) ? ' was-probed' : '')}>
        <b>{item.id}</b><span>{item.value}</span>
      </div>
    </div>)}
  </div>
}

function BucketInspector({ view, selection }: { view: HashView; selection: number }) {
  const bucket = view.buckets.find(b => b.index === selection)
  return <div className="cl-inspector">
    <code>table[{selection}]</code><span aria-hidden="true">→</span>
    <Chain bucket={bucket} focus={view.focus} probes={view.probes}/>
  </div>
}

function SplitDetail({ view, oldCapacity }: { view: HashView; oldCapacity: number }) {
  const after = oldCapacity < view.capacity
  const tracked = [1, 1 + oldCapacity, 1 + 2 * oldCapacity]
  const observed = new Map(view.buckets.flatMap(bin => bin.nodes.map(node => [Number(node.id), bin.index] as const)))
  return <div className="cl-split">
    <div className="cl-label"><b>原 1 号桶</b><span>{after ? '扩容后的实际去向' : '表长翻倍时的去向预测'}</span></div>
    <div className="cl-split-row">
      {tracked.map(key => {
        if (!observed.has(key)) return null
        const bit = spreadHash(key) & oldCapacity
        const destination = after ? observed.get(key) : bit + 1
        return <div className={'cl-migration' + (bit ? ' is-high' : '')} key={key}>
          <b>键 {key}</b>
          <code>{key} &amp; {oldCapacity} = {bit}</code>
          <span>{bit ? '迁至' : '留在'}桶 {destination}</span>
        </div>
      })}
    </div>
  </div>
}

function CollisionTree({ view, token }: { view: HashView; token: string }) {
  const bucket = view.buckets.find(b => b.index === view.index)
  if (!bucket) return <div className="cl-note">该桶暂时没有节点。</div>
  return <>
    <div className="cl-label">
      <b>table[{view.index}]　{bucket.root ? '红黑树' : '链表'}</b>
      <span>{bucket.root ? '根 ' + bucket.root + '　点选节点查看链接' : '节点数 ' + bucket.nodes.length}</span>
    </div>
    {bucket.root ? <>
      <TreeDiagram nodes={bucket.nodes} root={bucket.root} focus={view.focus} token={token}/>
      <div className="cl-order"><span>next 链</span><code>{bucket.nodes.map(n => n.id).join(' → ')}</code></div>
    </> : <>
      <div className="cl-list-stage"><Chain bucket={bucket} focus={view.focus} probes={view.probes}/></div>
      <div className="cl-explain">
        <div><b>追加新键</b>已有 8 个链表节点时，继续 put 不同的冲突键会尝试树化。</div>
        <div><b>表长门槛</b>长度小于 64 时优先扩容。</div>
        <div><b>普通删除</b>结合树形判断退化，不能单独根据节点数 6 断定。</div>
      </div>
    </>}
  </>
}

function ConcurrentWrites({ view, events, index }: { view: HashView; events: LabEvent[]; index: number }) {
  const rounds = events.slice(0, index + 1).filter(({ vars: { A, B, round } }) =>
    typeof round === 'number' && Number.isInteger(round) && round >= 1 && round <= 16 &&
    typeof A === 'number' && typeof B === 'number' && Math.min(A, B) === round * 2 - 1 && Math.max(A, B) === round * 2
  ).slice(-16)
  const last = rounds.at(-1)?.vars
  return <>
    <div className="cl-writers">
      {['A', 'B'].map(writer => <div className="cl-writer" key={writer}>
        <span>更新 {writer}</span><strong>{last?.[writer] ?? '—'}</strong><code>merge 返回值</code>
      </div>)}
      <div className="cl-writer is-result">
        <span>键 K 当前值</span><strong>{view.buckets[0]?.nodes[0]?.value ?? '∅'}</strong>
        <code>{view.index < 0 ? '尚未写入' : 'table[' + view.index + ']'}</code>
      </div>
    </div>
    <div className="cl-label"><b>每轮的生效顺序</b><span>此处比较返回值</span></div>
    <div className="cl-rounds">
      {rounds.length === 0 && <span className="cl-note">{view.capacity ? '缺少有效的轮次与返回值' : '等待第一轮更新'}</span>}
      {rounds.map((row, i) => {
        const aFirst = Number(row.vars.A) < Number(row.vars.B)
        return <div key={i} className="cl-round">
          <small>第 {row.vars.round} 轮</small>
          <b>{aFirst ? 'A' : 'B'} <span>→</span> {aFirst ? 'B' : 'A'}</b>
        </div>
      })}
    </div>
    <div className="cl-note">每次只加 1。返回值较小的操作先对这个键生效，每轮两次更新完成后才取样。</div>
  </>
}

export function HashDiagram({ id, view, events, index, token }: {
  id: string; view: HashView; events: LabEvent[]; index: number; token: string
}) {
  const [chosen, setChosen] = useState<{ token: string; slot: number }>()
  const [calculate, showCalculation] = useState(false)
  const split = id === 'hashmap-resize'
  const initial = split ? 1 : view.index
  const selected = chosen?.token === token && chosen.slot < view.capacity ? chosen.slot : initial

  if (id === 'hashmap-tree') return <CollisionTree view={view} token={token}/>
  if (id === 'concurrenthashmap') return <ConcurrentWrites view={view} events={events} index={index}/>

  const first = events[0]?.view
  const previous = events[index - 1]?.view
  const prior = id === 'hashmap' && isCollectionView(previous, id) && previous.type === 'hash' ? previous : undefined
  const oldCapacity = split && isCollectionView(first, id) && first.type === 'hash' ? first.capacity : view.capacity
  const n = view.capacity || view.threshold
  return <>
    <div className="cl-label">
      <b>{id === 'hashmap' ? (view.capacity ? '32 位哈希定位' : '预先计算扰动值') : split ? '分桶位置' : '桶内链表'}</b>
      <button type="button" className="cl-action" aria-expanded={calculate} onClick={() => showCalculation(!calculate)}>
        {calculate ? <X size={13}/> : <Calculator size={13}/>}
        {calculate ? '关闭试算' : '哈希试算'}
      </button>
    </div>
    {calculate && <CalculatorPanel key={token + '/' + view.raw + '/' + n} raw={view.raw} capacity={n}/>}
    {id === 'hashmap' && !calculate && <HashMath raw={view.raw} capacity={view.capacity} nullKey={view.focus === 'null'}/>}
    {prior?.capacity === 0 && prior.threshold === 1 && view.capacity === 2 &&
      <div className="cl-note">首次写入先分配 1 个桶，负载阈值为 0。同一次 put 又触发扩容，返回时已有 2 个桶。</div>}
    {prior && prior.capacity > 0 && prior.capacity < view.capacity &&
      <div className="cl-note">新增映射后超过原阈值 {prior.threshold}，表长从 {prior.capacity} 增至 {view.capacity}。桶号按扩容后的位置显示。</div>}
    {view.capacity > 0 && <div className="cl-caption">
      <span>桶内节点数 · 点击下标查看</span>
      <code>{selected !== view.index && '查看桶 ' + selected + ' · '}目标桶 {view.index}</code>
    </div>}
    <BucketGrid view={view} selected={selected} choose={slot => setChosen({ token, slot })} />
    {selected >= 0 && <BucketInspector view={view} selection={selected}/>}
    {id === 'hashmap-collision' && <div className="cl-order">
      <span>本次 equals 调用</span>
      <code>{view.probes.length ? view.probes.join(' → ') : '0 次'}</code>
    </div>}
    {split && <SplitDetail view={view} oldCapacity={oldCapacity}/>}
  </>
}
