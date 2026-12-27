import {concurrencyLessons} from './lessons/concurrency'
import {collectionsLessons} from './lessons/collections'
import {jvmLessons} from './lessons/jvm'
import type {Lesson,Group} from './types'

export const lessons:Lesson[]=[...concurrencyLessons,...jvmLessons,...collectionsLessons]
export const byId=new Map(lessons.map(l=>[l.id,l]))
export const ids=new Set(byId.keys())
export const featured=['pool','aqs','cas','thread-state','jvm-stack','gc-roots','hashmap']
export const groupNames:Record<Group,string>={
  pool:'线程池实验室',aqs:'AQS 专项',concurrency:'并发实验室',jvm:'JVM 实验室',collections:'集合源码'
}
export const labels:Record<string,string>={
  pool:'ThreadPoolExecutor',aqs:'AQS 同步队列',cas:'CAS 比较与交换','thread-state':'线程状态转换',
  'jvm-stack':'JVM 虚拟机栈','gc-roots':'GC Roots',hashmap:'HashMap 哈希定位'
}
export const title=(id:string)=>labels[id]??byId.get(id)?.title??id
export const reference=(l:Lesson,line=l.reference.line)=>{
  const {path}=l.reference
  if (path.startsWith('https://'))return path
  return 'https://github.com/openjdk/jdk/blob/jdk-21%2B35/src/java.base/share/classes/'+path+(line?'#L'+line:'')
}

export function extractSource(source:string) {
  const notes:string[]=[]
  const code=source.split('\n').map(line=>{
    const m=line.match(/^(.*?)\s+\/\/\s*(.*)$/)
    notes.push(m?.[2]??'')
    return m?.[1]??line
  }).join('\n')
  return {notes,code}
}
