export type Metric='memory'|'threads'|'pool'|'gc'|'cpu'
export const metrics:Record<Metric,string[]>={
  memory:['已用堆 (MiB)','已提交堆 (MiB)'],threads:['存活平台线程','守护线程'],
  pool:['活跃线程','排队任务'],gc:['累计 GC 次数'],cpu:['累计 CPU (ms)']
}
