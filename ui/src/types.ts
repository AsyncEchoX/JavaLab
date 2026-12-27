export type Scalar = string | number | boolean
export type Variables = Record<string, Scalar>
export type Group = 'concurrency' | 'pool' | 'aqs' | 'jvm' | 'collections'
export type Mode = 'replay' | 'live' | 'simulation'
export type Lesson = {
  id: string
  group: Group
  title: string
  summary: string
  source: string
  conclusion: string
  questions: [string, string][]
  pitfalls: string[]
  reference: { path: string; symbol: string; line?: number }
  steps?: { message: string; line: number; vars: Variables; actor?: string; view?: unknown; threads?: Record<string, string> }[]
  resource?: string
  simulationOnly?: boolean
}
export type LabEvent = {
  seq: number
  atMs: number
  kind: string
  actor: string
  message: string
  line: number
  vars: Variables
  threads: Record<string, string>
  view?: unknown
}
export type VisualProps = {
  lesson: Lesson
  event: LabEvent
  events: LabEvent[]
  index: number
  mode: Mode
}
