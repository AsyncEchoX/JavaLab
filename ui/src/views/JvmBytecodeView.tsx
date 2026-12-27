import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowDownToLine, ChevronRight, CircleAlert, FileCode2, Layers3 } from 'lucide-react'
import { isJvmView, pausedCaller, type BytecodeView, type Method, type Registers, type Slot, type TeachingFrame } from '../lessons/jvmModel'
import type { LabEvent } from '../types'

function slots(method: Method | undefined, state: Registers) {
  const pc = state.nextPc >= 0 ? state.nextPc : state.pc
  return state.locals.map((value, i) => {
    const name = method?.table.find(l => l.slot === i && l.start <= pc && pc < l.end)?.name
    const expired = !name && value !== null && method?.table.some(l => l.slot === i && l.end <= pc)
    return { name: name ?? (expired ? '范围外' : value === null ? '未写入' : '无调试名'), value, expired }
  })
}

function Values({ locals, stack }: {
  locals: { name: string; value: Slot; expired?: boolean }[]; stack: Slot[]
}) {
  return <div className="jv-registers">
    <div className="jv-reg-box">
      <div className="jv-reg-title">局部变量槽 <code>{locals.length}</code></div>
      {locals.length === 0 && <small>没有局部槽</small>}
      {locals.map(({ name, value, expired }, i) => <div key={i} className="jv-slot">
        <span>{i}</span><code title={name}>{name}</code>
        {expired ? <s title="变量已离开调试范围。划线值是模型中上次写入的旧值。">{value}</s>
          : <b title={String(value ?? '未写入')}>{value ?? '—'}</b>}
      </div>)}
    </div>
    <div className="jv-reg-box">
      <div className="jv-reg-title">操作数栈 <code>{stack.length}</code></div>
      <div className="jv-op-stack">
        {stack.length ? stack.map((value, i) => <div key={i} className="jv-value">
          <span>{i === stack.length - 1 ? '栈顶' : i}</span><code title={String(value)}>{value}</code>
        </div>) : <div className="jv-value jv-vacant">空栈</div>}
      </div>
    </div>
  </div>
}

function Calls({ calls, selected, choose }: { calls: string[]; selected?: number; choose?: (depth: number) => void }) {
  return <div className="jv-calls">
    <Layers3 size={14} aria-hidden/>
    {calls.length === 0 && <span>调用已返回 · 保留退出前的槽位</span>}
    {calls.map((name, i) => <span key={i}>
      {i > 0 && <ChevronRight size={12} aria-hidden/>}
      {choose && calls.length > 1 ? <button type="button" aria-pressed={i === selected}
        aria-label={'第 ' + (i + 1) + ' 层 ' + name + (i === calls.length - 1 ? '，活动帧' : '，等待返回')}
        title={i === calls.length - 1 ? '跟随活动帧' : '查看这个调用者保留的槽和栈'}
        onClick={() => choose(i)}><code>{name}</code></button> : <code>{name}</code>}
    </span>)}
  </div>
}

export function OperandDiagram({ view }: { view: TeachingFrame }) {
  return <>
    <div className="jv-top"><b>操作数推演</b><span className="jv-model">教学示意</span></div>
    <Calls calls={view.calls}/>
    <div className="jv-instruction"><ArrowDownToLine size={16}/><code>{view.instruction}</code></div>
    <div className="jv-teaching-registers"><Values
      locals={Object.entries(view.locals).map(([name, value]) => ({ name, value: typeof value === 'boolean' ? String(value) : value }))}
      stack={view.stack}/></div>
  </>
}

function isCode(view: unknown): view is BytecodeView {
  return isJvmView(view) && view.type === 'bytecode'
}

function Instructions({ method, state, events, index, seek }: {
  method: Method; state?: Registers; events: LabEvent[]; index: number; seek?: (n: number) => void
}) {
  const codeList = useRef<HTMLDivElement>(null)
  const current = state?.pc ?? -1
  const next = state?.nextPc ?? -1
  const positions = useMemo(() => {
    const result = new Map<number, number[]>()
    events.forEach((item, i) => {
      const view = item.view
      if (!isCode(view) || !view.state) return
      const previous = events[i - 1]?.view
      // A call or return switches the active frame. The preceding state's nextPc
      // still identifies the executed instruction in the frame that just yielded.
      const transition = view.state.pc < 0 && item.kind === 'model-step' && isCode(previous) ? previous.state : undefined
      const bci = transition?.nextPc ?? view.state.pc
      if (bci < 0 || (transition ?? view.state).method !== method.key) return
      const rows = result.get(bci) ?? []
      rows.push(i)
      result.set(bci, rows)
    })
    return result
  }, [events, method.key])
  useEffect(() => {
    const list = codeList.current
    if (!list) return
    const row = list.querySelector<HTMLElement>('[data-bci="' + (current >= 0 ? current : next) + '"]')
    if (row) list.scrollTop = Math.max(0, row.offsetTop - list.clientHeight / 2 + row.offsetHeight / 2)
    else list.scrollTop = 0
  }, [method.key, current, next])
  return <div className="jv-instructions" ref={codeList} aria-label="字节码指令">
    {method.ops.length === 0 && <p className="jv-note">该方法没有 Code 指令。</p>}
    {method.ops.map((op, n) => {
      const rows = positions.get(op.pc)
      const target = rows?.find(i => i > index) ?? rows?.[0]
      const active = current === op.pc
      const upcoming = !active && op.pc === next
      return <button key={n} type="button" data-bci={op.pc} className={active ? 'jv-chosen' : upcoming ? 'jv-next' : ''}
        disabled={!seek || target === undefined} aria-current={active ? 'step' : undefined}
        title={op.text + (seek && target !== undefined ? ' · 跳到该操作后的记录' : '')}
        onClick={() => target !== undefined && seek?.(target)}>
        <span>{upcoming ? '→' : ''}{op.pc}</span><code>{op.text}</code><small>{op.line ? 'L' + op.line : ''}</small>
      </button>
    })}
  </div>
}

function Table({ method, state }: { method: Method; state?: Registers }) {
  const pc = state ? state.nextPc >= 0 ? state.nextPc : state.pc : -1
  return <>
    <div className="jv-table-wrapper">
      <table>
        <thead><tr><th>槽号</th><th>名称</th><th>描述符</th><th>有效范围</th><th>模型值</th></tr></thead>
        <tbody>{method.table.map((local, i) => {
          const live = local.start <= pc && pc < local.end
          return <tr key={i} className={live ? 'jv-live-row' : ''}>
            <td>{local.slot}</td><td><code>{local.name}</code></td><td>{local.descriptor}</td>
            <td>[{local.start}, {local.end})</td><td>{live ? state?.locals[local.slot] ?? '—' : '—'}</td>
          </tr>
        })}</tbody>
      </table>
      {!method.table.length && <p className="jv-note">该方法没有 LocalVariableTable 表项。</p>}
    </div>
    <div className="jv-note">范围以字节码偏移计，左端包含、右端不包含。表由 javac 生成，值来自推演。</div>
  </>
}

type Tab = 'trace' | 'table' | 'raw'

export function BytecodeDiagram({ view, event, events, index, seek }: {
  view: BytecodeView; event: LabEvent; events: LabEvent[]; index: number; seek?: (n: number) => void
}) {
  const [tab, setTab] = useState<Tab>('trace')
  const [fixed, setFixed] = useState('')
  const [selection, pick] = useState<{ event: LabEvent; depth: number }>()
  const history = events.slice(0, index + 1).map(e => e.view).filter(isCode)
  const program = history.find(v => v.program)?.program
  const raw = history.find(v => v.javap)?.javap
  const state = history.findLast(v => v.state)?.state
  const methods = program?.methods ?? []
  const active = state?.method || program?.entry
  const chain = [...(state?.calls ?? [])].reverse()
  const depth = event === selection?.event ? selection.depth : fixed ? chain.lastIndexOf(fixed) : chain.length - 1
  const selected = event === selection?.event ? chain[depth] : fixed
  const method = methods.find(m => m.key === (selected || active)) ?? methods[0]
  const paused = depth >= 0 && depth < chain.length - 1
  const focus = paused ? pausedCaller(history, methods, depth) : method && method.key === state?.method ? state : undefined
  const shown = method ? tab : 'raw'
  const result = event.vars.result
  if (view.diagnostics) return <>
    <div className="jv-top jv-danger"><b><CircleAlert size={16}/>编译未通过</b><span>javac</span></div>
    {view.diagnostics.map((d, i) => <div className="jv-diagnostic" key={i}>
      <strong>{d.line ? '第 ' + d.line + ' 行 · 第 ' + d.column + ' 列' : '编译说明'}</strong>
      <pre>{d.text}</pre>
    </div>)}
    <p className="jv-note">修改右侧的 Java 类后再次运行，可从 static int run() 开始。</p>
  </>
  if (!raw && !program) return <>
    <div className="jv-top"><b><FileCode2 size={16}/>编译入口</b><span>Java 21</span></div>
    <div className="jv-process">
      <code>javac --release 21 -g -proc:none</code>
      <div>编译器保留源代码行号和局部变量表，关闭注解处理。</div>
      <div className="jv-note">进入下一个事件查看编译结果。自定义输入仅限完整 Java 类，模型不会加载它。</div>
    </div>
  </>
  return <>
    <div className="jv-top jv-code-head">
      <div className="jv-switch" aria-label="字节码视图">
        {([['trace', '执行推演'], ['table', '局部变量表'], ['raw', 'javap 原文']] as const).map(([id, label]) =>
          <button type="button" key={id} aria-pressed={shown === id} disabled={id === 'raw' ? !raw : !method}
            onClick={() => setTab(id)}>{label}</button>)}
      </div>
      <span className={shown === 'raw' ? '' : 'jv-model'}>
        {shown === 'trace' ? '教学模型' : shown === 'table' ? '调试表 · 模型值' : '编译器输出'}</span>
    </div>
    {view.note && <div className="jv-stop"><CircleAlert size={14}/>{view.note}</div>}
    {shown === 'raw' ? <pre className="jv-disassembly">{raw}</pre> : method && <>
      <div className="jv-method">
        <select aria-label="查看方法" onChange={e => { pick(undefined); setFixed(e.target.value) }} value={selected}>
          <option value="">跟随调用 · {methods.find(m => m.key === active)?.name ?? method.name}</option>
          {methods.map((m, i) => <option value={m.key} key={i}>{m.name}{m.descriptor}</option>)}
        </select>
        <code title="当前方法 Code 属性规定的最大操作数栈深度和局部槽数量">
          stack={method.maxStack} · locals={method.maxLocals}
        </code>
      </div>
      {shown === 'table' ? <Table method={method} state={focus}/> : <>
        {state && <Calls calls={chain.map(key => methods.find(m => m.key === key)?.name ?? key)} selected={depth}
          choose={n => { setFixed(''); pick(n === chain.length - 1 ? undefined : { event, depth: n }) }}/>}
        <div className="jv-byte-grid">
          <Instructions {...{ method, state: focus, events, index, seek }}/>
          {focus ? <Values locals={slots(method, focus)} stack={focus.stack}/> :
            <p className="jv-note">{paused ? '记录中缺少可核对的调用前状态，无法推算暂停帧。'
              : fixed ? '该方法当前没有活动的推演帧。切换到跟随调用可查看栈与槽值。'
              : '这里只读取 class 文件结构。进入模型事件后显示推演值。'}</p>}
        </div>
        <div className="jv-readout">
          {result !== undefined && <strong>推演返回 {String(result)}</strong>}
          {event.vars['模拟打印'] !== undefined && <code>最近模拟打印 {event.vars['模拟打印']}</code>}
          {paused ? <span>调用者暂停。按推演记录移走实参，保留其余操作数，等待返回。</span> : <span>
            {state && state.pc < 0 && event.kind === 'model-step' ? '已切换活动帧。' : '高亮为已执行指令。'}
            → 指向下一条。{chain.length > 1 ? '点选上方调用链查看暂停帧。' : seek ? '点选有记录的行跳转。' : ''}</span>}
        </div>
      </>}
    </>}
  </>
}
