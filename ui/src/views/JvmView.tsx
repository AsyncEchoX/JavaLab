import { useState } from 'react'
import { Activity, ArrowRight, Boxes, Cpu, FileStack, MemoryStick, Search, TriangleAlert } from 'lucide-react'
import type { LabEvent, VisualProps } from '../types'
import { byteSize } from '../recording'
import { isJvmView, type CollectorView, type JfrRow, type JvmLayout, type JvmPools, type JvmStage } from '../lessons/jvmModel'
import { BytecodeDiagram, OperandDiagram } from './JvmBytecodeView'
import { GraphDiagram, StackDiagram } from './JvmGraphView'
import './jvm.css'

type Props = VisualProps & { seek?: (index: number) => void }
const bytes = (value: unknown) => typeof value === 'number' && value >= 0 ? byteSize(value) : '—'

// Older recordings carry the GC identifier in the diagnostic text. Parse the
// exact number so GC #1 cannot also select #10, #11 and unrelated time fields.
const gcNumber = (row: JfrRow) => /^GC #(\d+)\b/.exec(row.detail)?.[1]

function JfrRows({ rows, event }: { rows: JfrRow[]; event: LabEvent }) {
  const [search, setSearch] = useState('')
  const [type, setType] = useState('')
  const [gc, setGc] = useState('')
  const count = Number(event.vars.recorded)
  const selection = event.vars.selection
  const names = [...new Set(rows.map(r => r.name))]
  const gcIds = [...new Set(rows.map(gcNumber).filter((id): id is string => !!id))].sort((a, b) => Number(a) - Number(b))
  const term = search.trim().toLocaleLowerCase()
  const matches = rows.filter(r => (!type || r.name === type)
    && (!gc || gcNumber(r) === gc)
    && (r.name + ' ' + r.detail + ' ' + r.start).toLocaleLowerCase().includes(term))
  const legacy = names.includes('jdk.Compilation') && !selection
  const clipped = count > rows.length
  return <div className="jv-jfr">
    <div className="jv-jfr-filters">
      <label><Search size={14}/><input aria-label="筛选 JFR 事件" value={search} placeholder="方法名、GC 编号、原因"
        onChange={e => setSearch(e.target.value)}/></label>
      {names.length > 1 && <select aria-label="JFR 事件类型" value={type} onChange={e => setType(e.target.value)}>
        <option value="">全部类型</option>
        {names.map(name => <option key={name} value={name}>{name.replace(/^jdk\./, '')}</option>)}
      </select>}
      {gcIds.length > 0 && <select aria-label="GC 编号" value={gc} onChange={e => setGc(e.target.value)}>
        <option value="">全部 GC</option>
        {gcIds.map(id => <option key={id} value={id}>GC #{id}</option>)}
      </select>}
      <span>{matches.length} / {rows.length} 条</span>
    </div>
    {(clipped || legacy) && <div className="jv-note">
      {clipped && <>匹配 {count} 条，保留{selection === 'latest' ? '最近 ' : ' '}{rows.length} 条详情。
        {gcIds.length > 0 && '编号可能不全，可对照 GC 日志。'}</>}
      {legacy && '本记录仅统计编译尝试，未保存成功标记。'}
    </div>}
    {matches.length ? <div className="jv-table-wrapper">
      <table>
        <thead><tr><th>开始时间 · UTC</th><th>时长 / ms</th><th>事件与详情</th></tr></thead>
        <tbody>{matches.map((row, i) => <tr key={i} className={row.detail.includes('JvmDiagnostics.hot ') ? 'jv-live-row' : ''}>
          <td title={row.start}><code>{row.start.slice(11, 23).replace('Z', '')}</code></td>
          <td><code>{row.durationMs > 0 && row.durationMs < .001 ? '<0.001' : row.durationMs.toFixed(3)}</code></td>
          <td><b>{row.name}</b><div>{row.detail}</div></td>
        </tr>)}</tbody>
      </table>
    </div> : <p className="jv-note">{rows.length ? '没有符合筛选条件的事件。' : '本次录制没有捕获匹配事件。'}</p>}
  </div>
}

/** Shared with the lower diagnostic panel. Only events actually present in the run are shown. */
export function JfrTable({ events }: { events: LabEvent[] }) {
  const event = events.findLast(e => e.kind === 'jfr')
  const view = event?.view
  return event && isJvmView(view) && view.type === 'jfr'
    ? <JfrRows key={view.events[0]?.name + '/' + view.events[0]?.start} rows={view.events} event={event}/>
    : <div className="jv-note jv-jfr-empty">本段没有 JFR 详情。G1 和 JIT 在录制结束后提供事件表。</div>
}

function Pipeline({ view, event, events, lesson, seek }: Props & { view: JvmStage }) {
  const loading = lesson.id === 'delegation'
  const stages = view.stages.map((label, i) => {
    const pos = events.findIndex(item => isJvmView(item.view) && item.view.type === 'pipeline' && item.view.index === i)
    return <div key={i} className="jv-stage-item">
      {i > 0 && <ArrowRight size={14} aria-hidden/>}
      <button type="button" className="jv-stage" disabled={!seek || pos < 0} aria-current={view.index === i ? 'step' : undefined}
        title={seek && pos >= 0 ? '查看首次对应事件' : label} onClick={() => seek?.(pos)}>
        <code>{String(i + 1).padStart(2, '0')}</code><span>{label}</span>
      </button>
    </div>
  })
  return <>
    <div className="jv-top"><b><FileStack size={15}/>{loading ? '定义加载器' : lesson.title}</b><span>{event.actor}</span></div>
    <div className="jv-process">
      <div className="jv-pipeline">{stages}</div>
      <code className="jv-focus" key={view.focus}>{view.focus}</code>
      <div className="jv-pairs">{Object.entries(event.vars).map(([k, v]) =>
        <span key={k}>{k}<b>{String(v)}</b></span>)}</div>
      {loading && <div className="jv-note">高亮表示返回类型的定义加载器。子加载器的 findClass 命中次数单独计数。</div>}
    </div>
  </>
}

function LayoutDiagram({ view, mode, index }: Props & { view: JvmLayout }) {
  const [choice, choose] = useState<{ index: number; focus: number }>()
  const focus = choice?.index === index ? choice.focus : view.index
  const region = view.regions[focus]
  const byOffset = Array.from({ length: view.bytes }, (_, i) => view.regions.findIndex(r =>
    r.offset <= i && i < r.offset + r.bytes))
  return <>
    <div className="jv-top"><b><Boxes size={15}/>对象布局</b>
      <span>{mode === 'simulation' ? '布局示例' : 'JOL 探测'} · {view.bytes} B · {view.alignment} B 对齐</span></div>
    <div className="jv-layout">
      <div>
        <div className="jv-mini-title">字节偏移 · 每行 8 B</div>
        <div className="jv-bytes">
          {byOffset.map((i, offset) => {
            const r = view.regions[i]
            return <button key={offset} type="button" aria-label={'偏移 ' + offset + '，' + (r?.label ?? '空')}
              title={(r?.label ?? '空') + ' · ' + offset + ' B'} aria-pressed={i === focus} disabled={!r}
              className={r?.kind === 'padding' ? 'jv-pad' : r?.kind === 'header' ? 'jv-header-byte' : ''}
              onClick={() => choose({ index, focus: i })}>{offset}</button>
          })}
        </div>
      </div>
      <div className="jv-regions">
        {view.regions.map((r, i) => <button key={i} type="button" aria-pressed={focus === i}
          onClick={() => choose({ index, focus: i })}><code>{r.label}</code><span>{r.bytes} B</span></button>)}
      </div>
    </div>
    {region && <div className="jv-readout"><strong>{region.label}</strong>
      <span>偏移 {region.offset} – {region.offset + region.bytes - 1} B</span><span>共 {region.bytes} B</span></div>}
    <div className="jv-note">点选字节查看归属。浅大小不包含 ref 指向的对象。禁用动态附加时，对齐与浅大小由 JOL 估算。</div>
  </>
}

function MemoryDiagram({ event, view }: Props & { view: JvmPools }) {
  const [heap, setHeap] = useState(true)
  const pools = view.pools.filter(p => (p.area === 'HEAP') === heap)
  const vars = event.vars
  return <>
    <div className="jv-top"><b><MemoryStick size={16}/>内存池快照</b><span>MXBean · {vars.threads} 个平台线程</span></div>
    <div className="jv-metrics">
      <span>堆已用<b>{bytes(vars.heapUsed)}</b></span><span>堆已提交<b>{bytes(vars.heapCommitted)}</b></span>
      <span>非堆已用<b>{bytes(vars.nonHeapUsed)}</b></span>
    </div>
    <div className="jv-pool-heading">
      <div className="jv-switch">
        <button type="button" onClick={() => setHeap(true)} aria-pressed={heap}>堆</button>
        <button type="button" onClick={() => setHeap(false)} aria-pressed={!heap}>非堆</button>
      </div>
      <small>已用 / 已提交</small>
    </div>
    <div className="jv-pools">
      {pools.map((pool, i) => {
        const used = pool.committed > 0 ? Math.min(100, Math.max(0, 100 * pool.used / pool.committed)) : 0
        return <div className="jv-pool" key={i} title={'上限 ' + bytes(pool.max)}>
          <div><b>{pool.name}</b><code>{bytes(pool.used)} / {bytes(pool.committed)}</code></div>
          <div className="jv-pool-bar"><i style={{ width: used + '%' }}/></div>
        </div>
      })}
    </div>
    <div className="jv-readout">
      {view.collectors.map((gc, i) => <span key={i} title={gc.name}>{gc.name.replace(/^G1 /, '')}
        <b> {gc.count < 0 ? '—' : gc.count + ' 次'} · {gc.timeMs < 0 ? '—' : gc.timeMs + ' ms'}</b></span>)}
    </div>
    <div className="jv-note">各池依次采样。收集器计数和时间为 JVM 启动以来累计值。</div>
  </>
}

function longest(cells: string[]) {
  let current = 0, best = 0
  for (const cell of cells) {
    current = cell === '.' ? current + 1 : 0
    best = Math.max(best, current)
  }
  return best
}

function CollectorDiagram({ view, index, events }: Props & { view: CollectorView }) {
  const [need, setNeed] = useState(4)
  const copying = view.algorithm === 'copying'
  const compact = view.algorithm === 'mark-compact'
  const finished = index === events.length - 1
  const final = copying ? view.to : view.heap
  const largest = longest(final)
  const diagram = (values: string[], label: string, target: boolean) => <div className="jv-chunk">
    <div className="jv-mini-title">{label}</div>
    <div className="jv-cells">{values.map((value, i) => {
      const isEmpty = value === '.', marked = view.marked.includes(value)
      const focus = target ? i === view.destination : i === view.focus || compact && i === view.destination
      return <div key={i} className={(isEmpty ? 'jv-free' : marked ? 'jv-marked' : '') + (focus ? ' jv-focus-cell' : '')}>
        <b>{isEmpty ? '·' : value}</b><span>{i}</span>
      </div>
    })}</div>
  </div>
  return <>
    <div className="jv-top"><b><Boxes size={16}/>{view.phase}</b><span className="jv-model">算法教学模型</span></div>
    <div className="jv-collector-info"><code>{view.links}</code><span>已访问 <b>{view.marked.join(' · ') || '—'}</b></span></div>
    {diagram(view.heap, copying ? '原区域 · From' : '堆 · 每格为一个槽', false)}
    {copying && diagram(view.to, '目标区 · To', true)}
    {finished ? <div className="jv-allocation">
      <div><span>可用 {final.filter(v => v === '.').length} 槽</span><span>最长连续 <b>{largest}</b> 槽</span></div>
      <label>尝试连续分配 <input type="range" min={1} max={8} step={1} value={need} aria-label="申请连续槽位数量"
        onChange={e => setNeed(Number(e.target.value))}/>{need} 槽</label>
      <strong className={need > largest ? 'jv-danger' : ''}>{need > largest ? '无法连续放入' : '可放入连续空间'}</strong>
    </div> : <div className="jv-note">实心格为对象，点号为空槽。青色表示已访问，外框标出本次处理位置。末步可尝试分配。</div>}
  </>
}

function JitDiagram({ events, event, index }: Props) {
  const points = events.slice(0, index + 1).filter(e => e.kind === 'jit-warmup')
  const times = points.map(e => Number(e.vars.totalCompilationMs)).filter(t => Number.isFinite(t) && t >= 0)
  const baseline = times[0] ?? 0
  const delta = Math.max(1, ...times.map(t => t - baseline))
  const calls = Number(event.vars.calls)
  return <>
    <div className="jv-top"><b><Cpu size={16}/>热点预热</b><span>CompilationMXBean</span></div>
    <div className="jv-metrics">
      <span>hot 调用<b>{Number.isFinite(calls) ? calls.toLocaleString() : '—'}</b></span>
      <span>编译累计<b>{times.length ? times.at(-1) + ' ms' : '不可用'}</b></span>
      <span>校验值<b>{event.vars.checksum}</b></span>
    </div>
    <div className="jv-mini-title">相对首个样本的编译时间增量 · ms</div>
    <div className="jv-jit-bars">{times.map((t, i) =>
      <div key={i}><b>{t - baseline}</b><i style={{ height: (t - baseline) * 100 / delta + '%' }}/><span>#{i}</span></div>)}</div>
    <div className="jv-note">计时覆盖整个 JVM，末步的 JFR 表可核对本次捕获的目标方法编译事件。</div>
  </>
}

function ErrorDiagram({ event, lesson }: Props) {
  const depth = event.vars.depth ?? event.vars.lastDepth
  const failure = event.vars.error
  const heap = lesson.id === 'oom'
  return <>
    <div className="jv-top"><b><TriangleAlert size={15}/>{heap ? '堆上限' : '递归深度'}</b><span>隔离子 JVM</span></div>
    <div className="jv-process">
      <code className={failure ? 'jv-danger' : ''}>{String(failure ?? (depth === 0 ? '已展开调用栈' : '递归上限 ' + event.vars.limit))}</code>
      <div className="jv-pairs">{Object.entries(event.vars).map(([key, value]) =>
        <span key={key}>{key}<b>{String(value)}</b></span>)}</div>
      <div className="jv-note">{heap ? '错误发生后先解除引用，再记录已成功分配的载荷量。' : '记录最后进入的层数，同一段代码在不同运行时会有差异。'}</div>
    </div>
  </>
}

function Body(props: Props) {
  const { event, lesson } = props
  const v = event.view
  if (!isJvmView(v)) {
    if (lesson.id === 'oom' || lesson.id === 'stack-overflow') return <ErrorDiagram {...props}/>
    return <div className="jv-note">这条记录没有可解析的 JVM 快照。{event.message}</div>
  }
  switch (v.type) {
    case 'stack': return <StackDiagram {...props} view={v}/>
    case 'graph': return <GraphDiagram {...props} view={v}/>
    case 'bytecode': return <BytecodeDiagram {...props} view={v}/>
    case 'operands': return <OperandDiagram view={v}/>
    case 'pipeline': return <Pipeline {...props} view={v}/>
    case 'memory': return <MemoryDiagram {...props} view={v}/>
    case 'layout': return <LayoutDiagram {...props} view={v}/>
    case 'collector': return <CollectorDiagram {...props} view={v}/>
    case 'jit': return <JitDiagram {...props}/>
    case 'jfr': return <>
      <div className="jv-top"><b><Activity size={15}/>JFR 事件</b>
        <span>{event.vars.hotCompilations !== undefined ? 'hot 编译尝试 ' + event.vars.hotCompilations + ' 次'
          + (event.vars.hotSucceeded !== undefined ? ' · 成功 ' + event.vars.hotSucceeded + ' 次' : '') : '按开始时间排列'}</span></div>
      <JfrRows rows={v.events} event={event}/>
    </>
  }
}

export function JvmView(props: Props) {
  return <section className="jv-lab" data-jvm={props.lesson.id} aria-label={props.lesson.title}>
    <div className="jv-pane" key={props.lesson.id + props.mode}><Body {...props}/></div>
  </section>
}
