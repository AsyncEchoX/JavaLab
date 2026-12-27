import type { Lesson, Variables } from '../types'

export type JvmStage = { type: 'pipeline'; stages: string[]; index: number; focus: string }
export type JvmFrames = {
  type: 'stack'
  frames: { method: string; n: number; bci?: number; workerLine?: number }[]
  source: string
}
export type JvmNode = { id: string; label: string; detail: string; role: string; column: number; row: number }
export type JvmEdge = { from: string; to: string; kind: string; label: string }
export type JvmGraph = { type: 'graph'; nodes: JvmNode[]; edges: JvmEdge[] }
export type JvmLayout = {
  type: 'layout'
  regions: { offset: number; bytes: number; label: string; kind: string }[]
  index: number
  bytes: number
  alignment: number
}
export type JvmPools = {
  type: 'memory'
  pools: { name: string; area: string; used: number; committed: number; max: number }[]
  collectors: { name: string; count: number; timeMs: number }[]
}
export type JfrRow = { name: string; start: string; durationMs: number; detail: string }
export type JfrView = { type: 'jfr'; events: JfrRow[] }
export type Method = {
  key: string
  name: string
  descriptor: string
  maxLocals: number
  maxStack: number
  ops: { pc: number; line: number; text: string }[]
  table: { slot: number; name: string; descriptor: string; start: number; end: number }[]
}
export type Program = { className: string; entry: string; methods: Method[] }
export type Slot = string | number | null
export type Registers = {
  method: string; pc: number; nextPc: number; locals: Slot[]; stack: Slot[]; calls: string[]
}
export type BytecodeView = {
  type: 'bytecode'
  phase?: 'compile'
  diagnostics?: { line: number; column: number; text: string }[]
  javap?: string
  program?: Program
  state?: Registers
  note?: string
}

/**
 * Recorded states belong to the active frame. A paused caller last appeared
 * immediately before invokestatic. The teaching machine only enters same-class
 * methods with one slot per int argument. Reconstruct the remainder of that
 * operand stack without claiming a live JVM inspection or changing the trace.
 * Depth starts at zero, from the outermost call, including recursive calls.
 */
export function pausedCaller(history: BytecodeView[], methods: Method[], depth: number): Registers | undefined {
  const states = history.flatMap(view => view.state ? [view.state] : [])
  const active = states.at(-1)
  if (!active || depth < 0 || !Number.isInteger(depth) || depth >= active.calls.length - 1) return
  for (let i = states.length - 2; i >= 0; i--) {
    const caller = states[i]
    if (caller.calls.length !== depth + 1) continue
    const callee = states[i + 1]
    if (callee.calls.length !== depth + 2 || callee.pc !== -1 || callee.calls[0] !== callee.method
      || caller.calls[0] !== caller.method
      || !caller.calls.every((key, n) => callee.calls[n + 1] === key)
      || !callee.calls.every((key, n) => active.calls[active.calls.length - callee.calls.length + n] === key)) return
    const op = methods.find(m => m.key === caller.method)?.ops.find(o => o.pc === caller.nextPc)
    const descriptor = methods.find(m => m.key === callee.method)?.descriptor
    const args = /^\((I*)\)/.exec(descriptor ?? '')?.[1].length
    if (!op?.text.startsWith('invokestatic ') || args === undefined || args > caller.stack.length) return
    const remaining = caller.stack.length - args
    if (!caller.stack.slice(remaining).every((v, n) => typeof v === 'number' && callee.locals[n] === v)) return
    return { ...caller, stack: caller.stack.slice(0, remaining), pc: caller.nextPc, nextPc: -1 }
  }
}

export type TeachingFrame = {
  type: 'operands'
  instruction: string
  locals: Variables
  stack: number[]
  calls: string[]
}
export type Collector = 'mark-sweep' | 'copying' | 'mark-compact'
export type CollectorView = {
  type: 'collector'; algorithm: Collector; phase: string; heap: string[]; to: string[]
  marked: string[]; focus: number; destination: number; links: string
}
export type JvmViewData = JvmStage | JvmFrames | JvmGraph | JvmLayout | JvmPools | JfrView | BytecodeView
  | { type: 'jit'; round: number } | TeachingFrame | CollectorView
export type Step = NonNullable<Lesson['steps']>[number]

export function step(line: number, message: string, vars: Variables, view: JvmViewData): Step {
  return { line, message, vars, view, actor: '教学模型' }
}

/** A linear chain A → C → E survives. B → D → F is disconnected from the only root. */
export function collectorSteps(algorithm: Collector): Step[] {
  const heap = 'ABCDEF..'.split('')
  const links = [2, 3, 4, 5, -1, -1, -1, -1]
  const marked: string[] = []
  const to = Array<string>(8).fill('.')
  const steps: Step[] = []
  const copying = algorithm === 'copying'
  const sweep = algorithm === 'mark-sweep'
  function emit(line: number, phase: string, message: string, focus = -1, destination = -1, relocated = false) {
    steps.push(step(line, message, {
      '已访问': marked.length, '当前槽': focus < 0 ? '—' : focus,
      '目标槽': destination < 0 ? '—' : destination,
    }, {
      type: 'collector', algorithm, phase, heap: [...heap], to: [...to], marked: [...marked], focus, destination,
      links: relocated ? '根 → 0 → 1 → 2' : '根 → 0 → 2 → 4',
    }))
  }
  emit(3, '初始堆', '根只指向 A。A → C → E 可达，另一条链 B → D → F 没有根路径。')
  for (let index = 0; index !== -1; index = links[index]) {
    marked.push(heap[index])
    if (copying) {
      const dest = marked.length - 1
      to[dest] = heap[index]
      emit(8, '复制存活对象', '读取 ' + heap[index] + '，复制到目标区的槽 ' + dest + '，记录新的链接。', index, dest)
    } else emit(7, '沿根路径标记', '标记 ' + heap[index] + '，再检查它的下一条引用。', index)
  }
  if (copying) {
    heap.fill('.')
    emit(11, '切换区域', '根和内部链接改指目标区，旧区域可整体复用。', -1, -1, true)
  } else if (sweep) {
    for (let i = 0; i < heap.length; i++) {
      if (heap[i] === '.' || marked.includes(heap[i])) continue
      const old = heap[i]
      heap[i] = '.'
      emit(10, '清除未标记对象', old + ' 没有标记，释放槽 ' + i + '，其余对象保留原位。', i)
    }
    emit(12, '观察碎片', '共 5 个空槽，最长连续区间只有 3 个槽。申请 4 个连续槽仍会失败。')
  } else {
    let write = 0
    for (let i = 0; i < heap.length; i++) {
      if (!marked.includes(heap[i])) continue
      const current = heap[i]
      heap[write] = current
      if (i !== write) heap[i] = '.'
      emit(11, '向低地址整理', current + (write === i ? ' 已经在目标位置。' : ' 从槽 ' + i + ' 移到槽 ' + write + '。'), i, write)
      write++
    }
    heap.fill('.', write)
    emit(15, '修正引用', '根与链接使用新槽号，尾部形成 5 个连续空槽。', -1, -1, true)
  }
  return steps
}

// Imported JSON is untrusted. Reject malformed views and cap layout dimensions before rendering.
const obj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v)
const str = (v: unknown): v is string => typeof v === 'string' && v.length <= 512
const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const nat = (v: unknown, max = 65535): v is number => num(v) && Number.isInteger(v) && v >= 0 && v <= max
const list = (v: unknown, max: number): v is unknown[] => Array.isArray(v) && v.length <= max
const textList = (v: unknown, max: number) => list(v, max) && v.every(str)
const slots = (v: unknown) => list(v, 32) && v.every(x => x === null || str(x) || num(x))
const variables = (v: unknown) => obj(v) && Object.keys(v).length <= 32 &&
  Object.values(v).every(x => str(x) || num(x) || typeof x === 'boolean')

function validProgram(v: unknown) {
  return obj(v) && str(v.className) && str(v.entry) && list(v.methods, 24) && v.methods.every(m =>
    obj(m) && str(m.key) && str(m.name) && str(m.descriptor) && nat(m.maxLocals) && nat(m.maxStack) &&
    list(m.ops, 360) && m.ops.every(o => obj(o) && nat(o.pc) && nat(o.line) && str(o.text)) &&
    list(m.table, 128) && m.table.every(l => obj(l) && nat(l.slot) && str(l.name) && str(l.descriptor)
      && nat(l.start) && nat(l.end)))
}

export function isJvmView(v: unknown): v is JvmViewData {
  if (!obj(v)) return false
  switch (v.type) {
    case 'pipeline':
      return textList(v.stages, 8) && nat(v.index, 7) && str(v.focus)
    case 'stack':
      return str(v.source) && list(v.frames, 16) && v.frames.every(f => obj(f) && str(f.method)
        && nat(f.n) && (f.bci === undefined || num(f.bci)) && (f.workerLine === undefined || num(f.workerLine)))
    case 'graph':
      return list(v.nodes, 16) && v.nodes.every(n => obj(n) && str(n.id) && str(n.label) && str(n.detail)
        && str(n.role) && nat(n.row, 5) && nat(n.column, 3)) && list(v.edges, 24) && v.edges.every(e =>
        obj(e) && str(e.from) && str(e.to) && str(e.kind) && str(e.label))
    case 'layout':
      return nat(v.index, 63) && nat(v.bytes, 1024) && v.bytes > 0 && nat(v.alignment, 1024)
        && list(v.regions, 64) && v.regions.every(r => obj(r) && nat(r.offset, 1024) && nat(r.bytes, 1024)
          && str(r.label) && str(r.kind))
    case 'memory':
      return list(v.pools, 48) && v.pools.every(p => obj(p) && str(p.name) && str(p.area)
        && num(p.used) && num(p.committed) && num(p.max))
        && list(v.collectors, 16) && v.collectors.every(c => obj(c) && str(c.name) && num(c.count) && num(c.timeMs))
    case 'jfr':
      return list(v.events, 100) && v.events.every(r => obj(r) && str(r.name) && str(r.start)
        && r.start.endsWith('Z') && Number.isFinite(Date.parse(r.start))
        && num(r.durationMs) && r.durationMs >= 0 && str(r.detail))
    case 'jit':
      return nat(v.round, 8)
    case 'bytecode':
      return (v.phase === undefined || v.phase === 'compile') &&
        (v.note === undefined || str(v.note)) &&
        (v.javap === undefined || (typeof v.javap === 'string' && v.javap.length <= 25000)) &&
        (v.program === undefined || validProgram(v.program)) &&
        (v.diagnostics === undefined || list(v.diagnostics, 8) && v.diagnostics.every(d =>
          obj(d) && nat(d.line) && nat(d.column) && str(d.text))) &&
        (v.state === undefined || obj(v.state) && str(v.state.method) && num(v.state.pc) && num(v.state.nextPc)
          && slots(v.state.locals) && slots(v.state.stack) && textList(v.state.calls, 16))
    case 'operands':
      return str(v.instruction) && variables(v.locals) && list(v.stack, 32) && v.stack.every(num)
        && textList(v.calls, 16)
    case 'collector':
      return (v.algorithm === 'mark-sweep' || v.algorithm === 'copying' || v.algorithm === 'mark-compact')
        && str(v.phase) && textList(v.heap, 8) && textList(v.to, 8) && textList(v.marked, 8)
        && num(v.focus) && num(v.destination) && str(v.links)
    default:
      return false
  }
}

export function stage(stages: string[], index: number, focus: string): JvmStage {
  return { type: 'pipeline', stages, index, focus }
}

export function hotspot(file: string, line: number, symbol: string) {
  return {
    path: 'https://github.com/openjdk/jdk/blob/jdk-21%2B35/src/hotspot/share/' + file + '#L' + line,
    symbol,
  }
}

export function jvms(section: string, name: string) {
  const chapter = section.split('.')[0]
  return {
    path: 'https://docs.oracle.com/javase/specs/jvms/se21/html/jvms-' + chapter + '.html#jvms-' + section,
    symbol: 'JVMS 21 · ' + section + ' ' + name,
  }
}
