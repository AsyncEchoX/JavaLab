export type Metric='memory'|'threads'|'pool'|'gc'|'cpu'
export const metrics:Record<Metric,string[]>={
  memory:['已用堆 (MiB)','已提交堆 (MiB)'],threads:['存活平台线程','守护线程'],
  pool:['活跃线程','排队任务'],gc:['累计 GC 次数'],cpu:['累计 CPU (ms)']
}

// JMX can omit process CPU time or return a negative sentinel if unsupported.
// A missing measurement must leave a gap, even when valid measurements are zero.
export function measuredCpu(value:number|undefined):number|null {
  return value!==undefined&&Number.isFinite(value)&&value>=0?value:null
}
