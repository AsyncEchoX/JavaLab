import { useId, useState } from 'react'
import { ArrowDownLeft, ArrowUpRight, GitFork, Layers3, RotateCcw } from 'lucide-react'
import { isJvmView, type JvmEdge, type JvmFrames, type JvmGraph, type JvmNode } from '../lessons/jvmModel'
import { roots } from '../lessons/jvmObjects'
import type { VisualProps } from '../types'

type Interactive = VisualProps & { seek?: (index: number) => void }
type Pick = { token: string; id: string }

export function StackDiagram({ view, events, event, index, mode, seek }: Interactive & { view: JvmFrames }) {
  const [selection, pick] = useState<Pick>()
  const [answer, reveal] = useState('')
  const token = [index, mode, event.atMs].join('-')
  const frames = view.frames
  const selected = selection?.token === token ? Number(selection.id) : 0
  const frame = frames[selected] ?? frames[0]
  const returning = event.kind === 'frame-return' || event.kind === 'frame-resume' || event.kind === 'stack-empty'
    || mode === 'simulation' && event.vars.result !== undefined
  const values = events.slice(0, 32).map(e => isJvmView(e.view) && e.view.type === 'stack' ? e.view.frames.length : 0)
  const highest = Math.max(1, ...values)
  const answerKey = token + '/' + selected
  return <>
    <div className="jv-top">
      <b><Layers3 size={16}/>调用栈 <code>sum</code></b>
      <span>{view.source} · {frames.length} 帧</span>
    </div>
    <div className="jv-stack-main">
      <div className="jv-frames">
        <div className="jv-frame-direction">
          {returning ? <ArrowDownLeft size={14}/> : <ArrowUpRight size={14}/>}
          {returning ? '返回方向' : '调用方向'}<span>栈顶在上</span>
        </div>
        {frames.map((f, i) => {
          const position = frames.length - i
          return <button type="button" className={'jv-frame' + (i === 0 ? ' jv-frame-current' : '')}
            key={position} aria-pressed={i === selected} onClick={() => pick({ token, id: String(i) })}>
            <span>#{position}</span><code>{f.method}({f.n})</code><small>{i === 0 ? '栈顶' : '待返回'}</small>
          </button>
        })}
        <div className="jv-caller"><span>调用方</span><code>{event.vars.result !== undefined && !frames.length
          ? '收到 ' + event.vars.result : '未计入帧数'}</code></div>
      </div>
      <div className="jv-frame-info">
        {frame ? <>
          <div className="jv-mini-title">选中帧 · #{frames.length - selected}</div>
          <code className="jv-frame-name">{frame.method}({frame.n})</code>
          <div className="jv-row"><span>参数 n</span><code>{frame.n}</code></div>
          {frame.bci !== undefined && <div className="jv-row" title="含埋点的实验方法中的字节码偏移">
            <span>实测 BCI</span><code>{frame.bci}</code></div>}
          <div className="jv-row"><span>返回给</span>
            <code>{frames[selected + 1] ? 'sum(' + frames[selected + 1].n + ')' : '调用方'}</code></div>
          {selected === 0 && event.vars.partial !== undefined &&
            <div className="jv-row"><span>下层返回</span><code>{event.vars.partial}</code></div>}
          {selected === 0 && event.vars.result !== undefined &&
            <div className="jv-row"><span>准备返回</span><code>{event.vars.result}</code></div>}
          {frame.n > 0 && frame.n <= 16 && <button type="button" className="jv-guess" onClick={() =>
            reveal(answer === answerKey ? '' : answerKey)} aria-expanded={answer === answerKey}>
            {answer === answerKey ? '按公式推算 · ' + frame.n + ' × ' + (frame.n + 1) + ' ÷ 2 = ' +
              frame.n * (frame.n + 1) / 2 : '预测这层的返回值'}</button>}
        </> : <>
          <div className="jv-mini-title">当前没有 sum 帧</div>
          <code className="jv-frame-name">{event.vars.result !== undefined ? '返回 ' + event.vars.result : 'sum(4)'}</code>
          <span className="jv-note">{event.vars.result !== undefined ? '已回到调用者，线程仍可继续执行。' : '推进一步，观察第一个调用入栈。'}</span>
        </>}
      </div>
    </div>
    <div className="jv-depth"><span>帧深</span>
      <div>{values.map((depth, i) => <button type="button" key={i} disabled={!seek}
        aria-label={'事件 ' + (i + 1) + '，' + depth + ' 帧'} title={'事件 ' + (i + 1) + ' · ' + depth + ' 帧'}
        aria-current={i === index ? 'step' : undefined} onClick={() => seek?.(i)}>
        <i style={{ height: Math.max(6, depth * 100 / highest) + '%' }}/>
      </button>)}</div>
      <span>峰值 {Math.max(0, ...values)}</span>
    </div>
    <div className="jv-note">点选栈帧查看参数与返回去向。下层调用尚未完成时，上一层仍保留自己的 n。</div>
  </>
}

const width = 126
const height = 60
const x = (node: JvmNode) => 70 + node.column * 192
const y = (node: JvmNode) => 40 + node.row * 96
const shorten = (value: string) => value.length > 12 ? value.slice(0, 11) + '…' : value

function Link({ from, to, edge, marker, paired, dim }: {
  from: JvmNode; to: JvmNode; edge: JvmEdge; marker: string; paired: boolean; dim: boolean
}) {
  const dx = x(to) - x(from), dy = y(to) - y(from)
  let path: string, tx: number, ty: number
  if (!dx && !dy) return null
  if (!dx) {
    const sy = y(from) + Math.sign(dy) * (height / 2 + 2)
    const ey = y(to) - Math.sign(dy) * (height / 2 + 5)
    path = 'M' + x(from) + ' ' + sy + ' V' + ey
    tx = x(from) + 16
    ty = (sy + ey) / 2 + 4
  } else {
    const sign = Math.sign(dx)
    const sx = x(from) + sign * (width / 2 + 2)
    const ex = x(to) - sign * (width / 2 + 5)
    const sy = y(from) + (paired ? -sign * 13 : 0)
    const ey = y(to) + (paired ? -sign * 13 : -Math.sign(dy) * 16)
    const mid = (sx + ex) / 2
    path = 'M' + sx + ' ' + sy + ' C' + mid + ' ' + sy + ' ' + mid + ' ' + ey + ' ' + ex + ' ' + ey
    tx = mid + Math.sign(dy) * 13
    ty = (sy + ey) / 2 + (paired && sign < 0 ? 15 : -7)
  }
  const cls = edge.kind === 'strong' ? 'strong' : edge.kind === 'queue' ? 'queue' : 'weak'
  return <g className={'jv-link jv-' + cls + (dim ? ' jv-dim' : '')}>
    <path d={path} markerEnd={'url(#' + marker + '-' + cls + ')'}/>
    <text x={tx} y={ty} textAnchor="middle">{shorten(edge.label)}</text>
  </g>
}

type Hypothesis = { field: boolean; local: boolean }

function RootWhatIf({ paths, change }: { paths: Hypothesis; change: (value?: Hypothesis) => void }) {
  const { field, local } = paths
  return <div className="jv-hypothesis">
    <strong>独立假设</strong>
    <label><input type="checkbox" checked={field} onChange={e => change({ ...paths, field: e.target.checked })}/>静态字段</label>
    <label><input type="checkbox" checked={local} onChange={e => change({ ...paths, local: e.target.checked })}/>局部变量</label>
    <b>{field || local ? '强可达 · ' + (Number(field) + Number(local)) + ' 条路径' : '可成为回收候选'}</b>
    <button type="button" aria-label="恢复本帧的根路径假设" title="恢复本帧" onClick={() => change()}><RotateCcw size={13}/></button>
  </div>
}

function Strengths({ graph, chosen, select }: { graph: JvmGraph; chosen?: JvmNode; select: (node: JvmNode) => void }) {
  const item = (node: JvmNode) => <button type="button" onClick={() => select(node)} aria-pressed={node === chosen}
    className={'jv-ref-box jv-ref-' + (['root', 'weak', 'object', 'candidate', 'empty'].includes(node.role) ? node.role : 'object')}>
    <b>{node.label}</b><code>{node.detail}</code>
  </button>
  return <div className="jv-strengths">
    {graph.nodes.filter(node => node.column === 0).map((from, i) => {
      const to = graph.nodes.find(node => node.column === 1 && node.row === from.row)
      const edge = graph.edges.find(e => e.from === from.id && e.to === to?.id)
      return to && <div key={i} className="jv-strength">
        {item(from)}
        {edge ? <span className={edge.kind === 'strong' ? 'jv-strong' : 'jv-weak'}>{edge.label}</span>
          : <span>已断开</span>}
        {item(to)}
      </div>
    })}
  </div>
}

export function GraphDiagram(props: VisualProps & { view: JvmGraph }) {
  return <GraphScene key={[props.lesson.id, props.mode, props.index, props.event.atMs].join('/')} {...props}/>
}

function GraphScene({ view: source, lesson, mode, event }: VisualProps & { view: JvmGraph }) {
  const marker = 'jv' + useId().replace(/[^a-zA-Z0-9]/g, '')
  const [selection, pick] = useState('')
  const [whatIf, setWhatIf] = useState<Hypothesis>()
  const rootMap = lesson.id === 'gc-roots'
  const strengthMap = lesson.id === 'reference-types' && source.nodes.length === 8
  const initial = (id: string) => source.edges.some(e => e.from === id && e.kind === 'strong')
  const paths = whatIf ?? { field: initial('static'), local: initial('local') }
  // A hypothetical branch is always pre-GC, and never mutates the underlying observation.
  const view = whatIf ? roots(paths.field, paths.local) : source
  const nodes = view.nodes
  const chosen = nodes.find(n => n.id === selection)
  const select = (node: JvmNode) => pick(chosen === node ? '' : node.id)
  const peakX = Math.max(0, ...nodes.map(n => n.column)) * 192 + 140
  const peakY = Math.max(0, ...nodes.map(n => n.row)) * 96 + 80
  const incoming = view.edges.filter(e => e.to === chosen?.id)
  const outgoing = view.edges.filter(e => e.from === chosen?.id)
  const lookup = (id: string) => nodes.find(n => n.id === id)
  return <>
    <div className="jv-top">
      <b><GitFork size={15}/>{rootMap ? '根路径追踪' : '对象与引用'}</b>
      <span>{whatIf ? '假设分支 · 回收前' : mode === 'simulation' ? '教学模型' : '按代码关系绘图'}</span>
    </div>
    <div className="jv-legend"><span><i/>强引用</span>
      {(rootMap || strengthMap) && <span><i className="jv-dash"/>{rootMap ? '弱引用' : '非强引用'}</span>}
      {view.edges.some(e => e.kind === 'queue') && <span><i className="jv-notification"/>入队记录</span>}
      {rootMap && <b>强路径 {whatIf ? Number(paths.field) + Number(paths.local) : event.vars.strongPaths}</b>}</div>
    {strengthMap ? <Strengths graph={view} chosen={chosen} select={select}/> : <div className="jv-graph-area">
      <svg role="group" aria-label="可点选的对象引用图" viewBox={'0 0 ' + peakX + ' ' + peakY}
        style={{ width: 'min(100%, ' + Math.round(peakX * 1.15) + 'px)' }}>
        <defs>
          {['strong', 'weak', 'queue'].map(cls => <marker key={cls} id={marker + '-' + cls} orient="auto"
            markerWidth="7" markerHeight="6" refX="6" refY="3" viewBox="0 0 7 6">
            <path d="M0 0 7 3 0 6Z" className={'jv-marker jv-' + cls}/>
          </marker>)}
        </defs>
        {view.edges.map((edge, i) => {
          const from = lookup(edge.from), to = lookup(edge.to)
          return from && to && <Link key={i} edge={edge} from={from} to={to} marker={marker}
            paired={view.edges.some(other => other.from === edge.to && other.to === edge.from)}
            dim={!!chosen && chosen.id !== from.id && chosen.id !== to.id}/>
        })}
        {nodes.map((node, i) => {
          const role = ['root', 'weak', 'object', 'empty', 'candidate'].includes(node.role) ? node.role : 'object'
          return <g role="button" tabIndex={0} key={i} aria-pressed={chosen === node}
            aria-label={node.label + '，' + node.detail} className={'jv-node jv-node-' + role}
            transform={'translate(' + x(node) + ',' + y(node) + ')'} onClick={() => select(node)}
            onKeyDown={e => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); select(node) } }}>
            <title>{node.label + ' · ' + node.detail}</title>
            <rect x={-width / 2} y={-height / 2} width={width} height={height} rx="9"/>
            <text textAnchor="middle" y="-4">{shorten(node.label)}</text>
            <text textAnchor="middle" y="16" className="jv-detail">{shorten(node.detail)}</text>
          </g>
        })}
      </svg>
    </div>}
    {chosen ? <div className="jv-readout" aria-live="polite">
      <strong>{chosen.label}</strong>
      <span>{chosen.detail}</span>
      {incoming.map((e, i) => <code key={'i' + i}>← {lookup(e.from)?.label} · {e.label}</code>)}
      {outgoing.map((e, i) => <code key={'o' + i}>→ {lookup(e.to)?.label} · {e.label}</code>)}
      {!incoming.length && !outgoing.length && <span>当前没有连线</span>}
    </div> : whatIf ? <div className="jv-readout">
      仅改变回收前的强路径。推进、回退或重置可返回原步骤。
    </div> : rootMap ? <div className="jv-readout">
      <span>弱引用 <strong>{event.vars.weakCleared ? '已清除' : '未清除'}</strong></span>
      <span>队列 <strong>{event.vars.dequeued ? '已取到通知' : '尚未取到'}</strong></span>
      <span>{event.vars.dequeued ? '取出的是弱引用对象。' : '点选节点查看连接'}</span>
    </div> : <div className="jv-note">{strengthMap && lookup('t1')?.role === 'object'
      ? '此时四个目标均由 owners 数组强持有。图中只画出各自被观察的引用。'
      : '点选节点查看直接关系。连线仅表示本例中跟踪的引用。'}</div>}
    {rootMap && mode === 'simulation' && <RootWhatIf paths={paths} change={setWhatIf}/>}
  </>
}
