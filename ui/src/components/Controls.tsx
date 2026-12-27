import {useState,useEffect,Suspense} from 'react'
import {ArrowUpRight, Cpu, Info, Leaf} from 'lucide-react'
import {ErrorNotice,externalSource,Modal} from './Common'
import {Editor} from './Inspector'
import {runtimeSource} from '../service'
import type {Lab} from '../useLab'
import {reference} from '../catalog'
import {byteSize,time} from '../recording'
import {policies,queues,poolNumbers,poolDefaults,poolError,type PoolConfig} from '../models/pool'
import {collectionOptions} from '../lessons/collections'
import type {Variables} from '../types'
import signatures from '../../../scripts/verify-lessons/references.json'

export function Parameters({lab,onClose}:{lab:Lab;onClose:()=>void}) {
  const isPool=lab.active==='pool'
  const fields=collectionOptions[lab.active]??[]
  const [opts,set]=useState<Variables>(lab.options)
  const config=opts as PoolConfig
  const error=isPool?poolError(config):fields.find(f=>!Number.isInteger(opts[f.key])||Number(opts[f.key])<f.min||Number(opts[f.key])>f.max)?'请在范围内输入整数':''
  const numberField=(k:string,label:string,min:number,max:number,disabled=false)=>
    <label className="field" key={k}><span>{label}</span><code>{k}</code>
      <input type="number" aria-label={k} min={min} max={max} step={1} value={disabled?0:String(opts[k])}
        disabled={disabled} onChange={e=>set({...opts,[k]:e.target.value===''?'':Number(e.target.value)})}/>
      {!isPool&&<small>{min} ～ {max}</small>}
    </label>
  const save=(target:'live'|'simulation')=>{
    lab.setOptions({...opts},target)
    onClose()
  }
  return <Modal title={isPool?'调整线程池参数':'调整集合参数'} onClose={onClose}>
    <div className="modal-body">
      <div className="callout"><Info size={16}/><div>{lab.mode==='replay'?'预录参数随原始事件保存，修改参数后可切换实验模式。':'确认参数后重新开始实验。'}
        {isPool?' 提交间隔越短，瞬时压力越大。':' 集合容量可能由 JDK 取整，运行后查看实际值。'}</div></div>
      <div className="fields">
        {isPool?<>{poolNumbers.map(([k,l,min,max])=>numberField(k,l,min,max,k==='queueCapacity'&&config.queueType==='SynchronousQueue'))}
          <label className="field"><span>核心线程可超时</span><code>allowCoreThreadTimeOut</code>
            <button className={'switch '+(config.allowCoreThreadTimeOut?'checked':'')} role="switch" aria-label="allowCoreThreadTimeOut" aria-checked={config.allowCoreThreadTimeOut} onClick={()=>set({...opts,allowCoreThreadTimeOut:!config.allowCoreThreadTimeOut})}><i/></button>
          </label>
          <label className="field wide"><span>工作队列</span><code>workQueue</code>
            <select aria-label="queueType" value={config.queueType} onChange={e=>set({...opts,queueType:e.target.value})}>
              {queues.map(q=><option key={q} value={q}>{q} · {{ArrayBlockingQueue:'定长数组',LinkedBlockingQueue:'有界链表',SynchronousQueue:'直接交接'}[q]}</option>)}
            </select>
          </label>
          <label className="field wide"><span>拒绝策略</span><code>handler</code>
            <select aria-label="rejectionPolicy" value={config.rejectionPolicy} onChange={e=>set({...opts,rejectionPolicy:e.target.value})}>
              {policies.map(p=><option key={p} value={p}>{p} · {{AbortPolicy:'抛出异常',CallerRunsPolicy:'提交者代跑',DiscardPolicy:'丢弃新任务',DiscardOldestPolicy:'移出队首并重试'}[p]}</option>)}
            </select>
          </label>
        </>:fields.map(f=>numberField(f.key,f.label,f.min,f.max))}
      </div>
      {error&&<ErrorNotice>{error}</ErrorNotice>}
    </div>
    <footer><button className="plain" onClick={()=>set(isPool?poolDefaults(lab.preset):Object.fromEntries(fields.map(f=>[f.key,f.initial])))}>恢复默认</button>
      <span className="ml-auto"/>
      {isPool&&<button className="btn" disabled={!!error} onClick={()=>save('simulation')}>应用到模拟</button>}
      <button className="btn primary" data-testid="apply-live" disabled={!!error} onClick={()=>save('live')}>应用到本机实测</button>
    </footer>
  </Modal>
}

export function Environment({lab,onClose}:{lab:Lab;onClose:()=>void}) {
  const {run,lesson}=lab
  const env=run?.environment
  const label=run?.origin==='model'?'教学模型':run?.origin==='import'?'外部导入 · 来源由文件声明':run?.origin==='cloud'?'云端预录 · 非本机实时数据':'本机实测'
  return <Modal title="实验来源与执行环境" onClose={onClose}>
    <div className="modal-body">
      <h3 className="row"><Cpu size={17}/>{label}</h3>
      {env?<dl className="detail-list">
        <dt>采集端</dt><dd>{env.recorder??'本机 JavaLab'}</dd>
        <dt>开始时间</dt><dd>{run?.startedAt&&new Date(run.startedAt).toISOString()}</dd>
        <dt>操作系统</dt><dd>{env.os} {env.osVersion} · {env.arch}</dd>
        <dt>JDK</dt><dd>{env.vendor} {env.java}<br/>{env.vm}</dd>
        <dt>处理器</dt><dd>{env.cpuModel} · JVM 可用 {env.processors} 核</dd>
        <dt>最大堆</dt><dd>{byteSize(env.heapMaxBytes)}</dd>
        <dt>收集器</dt><dd>{env.collectors.join(' / ')}</dd>
        <dt>采集记录</dt><dd>{run?.events.length} 个事件 · {run?.samples.length} 次 JMX 采样 · {run?.gc.length} 条 GC 日志</dd>
        {run?.durationMs!=null&&<><dt>含启动总耗时</dt><dd>{time(run.durationMs)}</dd></>}
        {env.commit&&<><dt>录制提交</dt><dd><code>{env.commit}</code></dd></>}
        <dt>JVM 参数</dt><dd><code>{env.flags.join(' ')}</code></dd>
        {Object.keys(run?.options??{}).length>0&&<><dt>实验选项</dt><dd><code>{JSON.stringify({...run?.options,source:undefined})}</code></dd></>}
      </dl>:<p>{lab.mode==='simulation'?'模型步骤与时间由教学规则生成，不报告实测内存、线程或 GC 指标。':'启动本机实验后显示实际操作系统和 JDK 参数。'}</p>}
      <div className="takeaway">
        <h3><Leaf size={16}/>低功耗模式</h3>
        <p>同时一个子 JVM，最多 4 个实验工作线程，最大堆 {lesson.id==='oom'?32:128} MiB，超时 15 秒，协议输出最多 8 MiB。可视化按事件更新，空闲时停止采集。</p>
        <p>工作线程限额不含主调度线程、监测、编译、GC 及其他 JVM 内部线程。堆上限也不等于进程总内存。</p>
        {lesson.resource&&<p>{lesson.resource}</p>}
      </div>
    </div>
  </Modal>
}

const aqsAnchors:Record<number,string>={
  554:'state = newState;',568:'protected final boolean compareAndSetState(int expect, int update) {',
  707:'acquired = (tryAcquireShared(arg) >= 0);',709:'acquired = tryAcquire(arg);',717:'head = node;',
  741:'if (!casTail(t, node))',754:'LockSupport.park(this);',822:'private int cancelAcquire(Node node, boolean interrupted,',
  1058:'public final boolean release(int arg) {',1145:'public final boolean releaseShared(int arg) {',
  1506:'private void doSignal(ConditionNode first, boolean all) {',1559:'private int enableWait(ConditionNode node) {'
}
export function SourceDialog({lab,line,dark,fontSize,onClose}:{lab:Lab;line?:number;dark:boolean;fontSize:number;onClose:()=>void}) {
  const {lesson}=lab
  const path=lesson.reference.path
  const url=reference(lesson,line)
  const gaLine=line??lesson.reference.line??0
  const [actual,setActual]=useState<{source:string;version:string;line:number}>()
  const [error,setError]=useState('')
  const remote=path.startsWith('https://')
  useEffect(()=>{
    if(remote)return
    let ignore=false
    const files:Record<string,{lines:Record<string,string>}>=signatures.files
    const anchor=files['src/java.base/share/classes/'+path]?.lines[gaLine]??(lesson.id==='aqs'?aqsAnchors[gaLine]:undefined)
    runtimeSource(path).then(data=>{
      if(ignore)return
      const candidates=data.source.split('\n').flatMap((row,i)=>row.split('//')[0].trim()===anchor?[i+1]:[])
      const n=candidates.sort((a,b)=>Math.abs(a-gaLine)-Math.abs(b-gaLine))[0]??0
      setActual({...data,line:n})
    }).catch(err=>{if(!ignore)setError(err.message)})
    return ()=>{ignore=true}
  },[gaLine,path,remote,lesson.id])
  return <Modal title="源码与规范对照" onClose={onClose} wide={!remote}>
    <div className="modal-body source-detail">
      <h3>{lesson.reference.symbol}</h3>
      <div className="row"><button className="source-link" onClick={()=>externalSource(url)}>{remote?new URL(path).hostname+' · 官方资料':'OpenJDK 21 GA · jdk-21+35 · L'+gaLine}<ArrowUpRight size={14}/></button></div>
      <code className="muted path-label">{path}</code>
      {actual&&<><p>随附 JDK {actual.version} · {actual.line?'按源码内容定位到第 '+actual.line+' 行':'该版本的声明不同，可使用 Ctrl+F 查找'}</p>
        <div className="runtime-source"><Suspense fallback={<small>正在加载源码…</small>}><Editor value={actual.source} dark={dark} fontSize={fontSize} line={actual.line} wrap={false}/></Suspense></div></>}
      {remote&&<p>{lesson.conclusion}</p>}
      {error&&<ErrorNotice>{error}</ErrorNotice>}
    </div>
  </Modal>
}
