import {lazy,Suspense,useEffect,useState} from 'react'
import { ArrowUpRight, BookOpen, Braces, CodeXml, Copy, FileCode2, FilePenLine, Lightbulb, RotateCcw, WrapText } from 'lucide-react'
import type {Lab} from '../useLab'
import type {Entry} from '../service'
import {StateTag} from '../views/ConcurrencyView'
import {ErrorNotice} from './Common'

export const Editor=lazy(()=>import('./Editor'))

const panels={code:['源码',CodeXml],state:['变量',Braces],guide:['讲解',BookOpen],note:['笔记',FilePenLine]} as const
export type Panel=keyof typeof panels
type Props={
  lab:Lab;dark:boolean;fontSize:number;panel:Panel;choose:(p:Panel)=>void
  showJdk:(line?:number)=>void;entry:Entry;update:(e:Entry)=>void;toast:(s:string)=>void
}
export function Inspector({lab,dark,fontSize,panel,choose,showJdk,entry,update,toast}:Props) {
  const {lesson,event,run,pos,source,displayed,customSource,session}=lab
  const [inspect,setInspect]=useState(0)
  const [wrap,setWrap]=useState(true)
  useEffect(()=>setInspect(0),[lesson.id,event,lab.mode])
  const line=inspect||event?.line||1
  const inputSource=lesson.id==='bytecode'&&displayed!==source.code
  const note=inputSource?(run?.origin==='import'?'记录附带的 Java 输入。字节码来自记录，执行过程为教学推演。':
    '已编辑本机输入。运行可查看 javac 诊断、javap 和支持的指令推演。'):source.notes[line-1]
  const modeledBytecode=['bytecode','stack-frame','locals','operand-stack','method-call'].includes(lesson.id)
  const previous=run?.events[pos-1]
  const variableData=Object.entries(event?.vars??{})
  const actualClass=displayed.match(/\bclass\s+([a-zA-Z$_][\w$]*)/)?.[1]??'Demo'
  async function copy() {
    try {await navigator.clipboard.writeText(displayed);toast('已复制 Java 示例')}
    catch {toast('剪贴板不可用，请选中代码后按 Ctrl+C')}
  }
  return <aside className="inspector">
    <nav className="panel-tabs" aria-label="代码与实验信息">
      {(Object.keys(panels) as Panel[]).map(p=>{
        const [label,Icon]=panels[p]
        return <button key={p} className={panel===p?'active':''} data-testid={'panel-'+p} onClick={()=>choose(p)}>
          <Icon size={15}/>{label}{p==='note'&&entry.note&&<i/>}
        </button>
      })}
    </nav>
    {panel==='code'&&<>
      <div className="code-heading row">
        <FileCode2 size={14} className="java-icon"/><code>{actualClass}.java</code>
        <span className="muted">{customSource?'可编辑':inputSource?'记录中的源码':'示例'}</span>
        <div className="ml-auto row">
          {customSource&&<button className="icon-btn" disabled={session.busy} onClick={()=>lab.setCode(source.code)} title="恢复示例" aria-label="恢复示例"><RotateCcw size={14}/></button>}
          <button className={'icon-btn '+(wrap?'on':'')} aria-pressed={wrap} title="自动换行" aria-label="自动换行" onClick={()=>setWrap(v=>!v)}><WrapText size={15}/></button>
          <button className="icon-btn" onClick={copy} title="复制 Java 源码" aria-label="复制 Java 源码"><Copy size={14}/></button>
        </div>
      </div>
      <div className="editor-wrap">
        <Suspense fallback={<pre className="code-fallback">{displayed}</pre>}>
          <Editor key={lesson.id} value={displayed} line={inspect||event?.line||0} dark={dark} fontSize={fontSize}
            wrap={wrap} editable={customSource&&!session.busy} onEdit={customSource?lab.setCode:undefined}
            onLine={n=>{setInspect(n);lab.pause()}}/>
        </Suspense>
      </div>
      <div className="explain" data-testid="line-explain">
        <div className="row"><Lightbulb size={15}/> <b>第 {line} 行</b>
          {inspect>0&&<button onClick={()=>setInspect(0)} className="sub-link">跟随事件</button>}
          <button onClick={()=>showJdk()} className="source-link ml-auto">{lesson.reference.path.includes('docs.oracle.com')?'官方规范':'JDK 源码'}<ArrowUpRight size={13}/></button>
        </div>
        <p>{note||event?.message||'单击源码中的语句查看逐行解释。'}</p>
      </div>
    </>}
    {panel==='state'&&<div className="panel-scroll">
      <h3>当前变量 <small>{variableData.length}</small></h3>
      {!variableData.length&&<p className="muted">运行或选择事件后，此处显示当前帧的变量。</p>}
      <div className="var-table">{variableData.map(([key,value])=>{
        const old=previous?.vars[key]
        const changed=old!==undefined&&old!==value
        return <div key={key} className={changed?'changed':''}><code>{key}</code><span>{changed&&<del>{String(old)}</del>}<b>{String(value)}</b></span></div>
      })}</div>
      <h3>线程状态 <small>{Object.keys(event?.threads??{}).length}</small></h3>
      {Object.entries(event?.threads??{}).map(([name,state])=><div key={name} className="thread-row"><code>{name}</code><StateTag state={state}/></div>)}
      {!Object.keys(event?.threads??{}).length&&<p className="muted">这一帧没有线程采样。</p>}
      <div className="status-info">{lab.mode==='simulation'?'变量与状态来自教学模型。':modeledBytecode?
        '局部变量和操作数栈由教学模型推演。线程状态采自执行编译与推演的子 JVM，输入的类未被加载。':
        '状态是事件发生附近的逐个采样，各线程之间可能在继续执行。'}</div>
    </div>}
    {panel==='guide'&&<div key={lesson.id} className="panel-scroll lesson-guide">
      <h3>观察目标</h3><p>{lesson.summary}</p>
      <div className="takeaway"><h3><Lightbulb size={15}/>实验结论</h3><p>{lesson.conclusion}</p></div>
      <h3>面试追问</h3>{lesson.questions.map(([q,a])=><details key={q}><summary>{q}</summary><p>{a}</p></details>)}
      <h3>常见误区</h3><ul>{lesson.pitfalls.map(text=><li key={text}>{text}</li>)}</ul>
      <h3>源码与规范</h3><button className="source-link" onClick={()=>showJdk()}>{lesson.reference.symbol}<ArrowUpRight size={14}/></button>
      {lesson.resource&&<p className="status-info">{lesson.resource}</p>}
    </div>}
    {panel==='note'&&<div className="notes">
      <div className="row"><h3>我的笔记</h3><span className="ml-auto muted">仅保存到本机</span></div>
      <textarea key={lesson.id} maxLength={12000} value={entry.note} placeholder="试着写下你的预测，再用实验验证。" aria-label="我的笔记"
        onChange={e=>update({...entry,note:e.target.value})}/>
      <div className="row">
        <button className="btn compact" disabled={!event||entry.note.length>11500} onClick={()=>update({...entry,note:(entry.note+'\n第 '+(pos+1)+' 步 · '+event?.message+'\n').slice(0,12000)})}>引用当前事件</button>
        <span className="muted ml-auto">{entry.note.length} / 12000</span>
      </div>
    </div>}
    {session.error&&panel==='state'&&<ErrorNotice>{session.error}</ErrorNotice>}
  </aside>
}
