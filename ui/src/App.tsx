import { useState,useEffect,useRef,useCallback, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react'
import { Check, Command, Download, FileJson, History, Leaf, Maximize, Minus, Moon, PanelLeft, Plus, Search, Settings2, Sun, X } from 'lucide-react'
import {useLab} from './useLab'
import {notebook,type Entry} from './service'
import {ids,byId,lessons} from './catalog'
import {importRecords} from './recording'
import {Sidebar,SearchDialog,Tabs} from './components/Navigation'
import {Stage,ModeStrip} from './components/Stage'
import {Inspector,type Panel} from './components/Inspector'
import {Dock} from './components/Dock'
import {Parameters,Environment,SourceDialog} from './components/Controls'
import {Modal,ViewBoundary} from './components/Common'
import {download,reportHtml} from './report'

type Dialog='settings'|'source'|'params'|'environment'|'search'|'export'
type Preferences={
  dark:boolean;fontSize:number;teaching:boolean;navWidth:number;inspectorWidth:number;dockHeight:number
  hideSidebar:boolean;folded:boolean;active:string;tabs:string[]
}
function limit(n:number,a:number,b:number) {return Math.min(b,Math.max(n,a))}
const defaults:Preferences={
  dark:false,fontSize:13,teaching:true,navWidth:220,inspectorWidth:0,dockHeight:0,hideSidebar:false,
  folded:false,active:'pool',tabs:['pool','aqs','cas']
}
function restore(input:Partial<Preferences>):Preferences {
  const next={...defaults}
  for (const k of ['dark','teaching','hideSidebar','folded'] as const)if(typeof input[k]==='boolean')next[k]=input[k]!
  for (const k of ['fontSize','navWidth','inspectorWidth','dockHeight'] as const)if(Number.isFinite(input[k]))next[k]=input[k]!
  next.fontSize=limit(next.fontSize,11,20)
  if (Array.isArray(input.tabs))next.tabs=[...new Set(input.tabs.filter(t=>ids.has(t)))]
  if (input.active&&byId.has(input.active))next.active=input.active
  if (!next.tabs.includes(next.active))next.tabs.push(next.active)
  return next
}

export default function App({initial,entries,storageError}:{initial:Partial<Preferences>;entries:Record<string,Entry>;storageError?:boolean}){
  const [prefs,setPrefs]=useState(()=>restore(initial))
  const [book,setBook]=useState(entries)
  const [panel,choose]=useState<Panel>('code')
  const [dialog,setDialog]=useState<Dialog|null>(null)
  const [jdkLine,setJdkLine]=useState<number>()
  const [exportNote,setExportNote]=useState(false)
  const [notice,setNotice]=useState('')
  const [failed,setFailed]=useState(!!storageError)
  const [size,resize]=useState({w:window.innerWidth,h:window.innerHeight})
  const lab=useLab(prefs.active,prefs.tabs,prefs.teaching)
  const {active,tabs,run}=lab
  const entry=book[active]??{note:'',favorite:false}
  const file=useRef<HTMLInputElement>(null)
  const saved=useRef<Promise<unknown>>(Promise.resolve())
  const toastTimer=useRef(0)
  const {dark,fontSize,teaching,folded,hideSidebar}=prefs
  const navWidth=hideSidebar?0:limit(prefs.navWidth,170,Math.min(330,Math.floor(size.w*.23)))
  const inspectorWidth=limit(prefs.inspectorWidth||Math.round(size.w*.297),300,Math.min(780,size.w-navWidth-450))
  const dockHeight=folded?38:limit(prefs.dockHeight||Math.round(size.h*.222),115,Math.min(size.h-485,460))
  const set=(patch:Partial<Preferences>)=>setPrefs(prev=>({...prev,...patch}))
  const toast=useCallback((s:string)=>{
    setNotice(s)
    window.clearTimeout(toastTimer.current)
    toastTimer.current=window.setTimeout(()=>setNotice(''),3400)
  },[])
  const save=useCallback((key:string,value:unknown)=>{
    saved.current=saved.current.then(()=>notebook(key,value)).catch(()=>{setFailed(true);toast('写入 SQLite 失败，请检查数据目录')})
  },[toast])
  const update=(change:Entry)=>{
    setBook(old=>({...old,[active]:change}))
    save(active,change)
  }
  useEffect(()=>{
    document.documentElement.dataset.theme=dark?'dark':'light'
  },[dark])
  useEffect(()=>{
    const handle=()=>resize({w:window.innerWidth,h:window.innerHeight})
    window.addEventListener('resize',handle)
    return ()=>window.removeEventListener('resize',handle)
  },[])
  useEffect(()=>{
    const timer=window.setTimeout(()=>save('settings',{...prefs,active,tabs}),180)
    const detach=window.javaLab?.onFlush(async()=>{
      window.clearTimeout(timer)
      await saved.current
      await notebook('settings',{...prefs,active,tabs})
    })
    return ()=>{window.clearTimeout(timer);detach?.()}
  },[save,prefs,active,tabs])
  const ready=useRef(false)
  useEffect(()=>{
    if(!ready.current&&(run?.events.length||lab.session.error)){
      ready.current=true
      window.javaLab?.ready()
    }
  },[run,lab.session.error])
  function open(d:Dialog) {lab.pause();setDialog(d)}
  const close=()=>setDialog(null)
  const showJdk=(line?:number)=>{setJdkLine(line);open('source')}
  const openExperiment=(id:string)=>{lab.open(id);choose('code')}
  const toggleFullscreen=()=>{
    if (window.javaLab)window.javaLab.fullscreen()
    else void (document.fullscreenElement?document.exitFullscreen():document.documentElement.requestFullscreen()).catch(()=>toast('当前环境无法切换全屏'))
  }
  useEffect(()=>{
    const keys=(e:KeyboardEvent)=>{
      if(dialog)return
      if(e.ctrlKey&&e.key.toLowerCase()==='k'){e.preventDefault();open('search');return}
      if(e.ctrlKey&&e.key==='Enter'&&lab.mode==='live'&&!lab.liveId){e.preventDefault();lab.start();return}
      if(e.ctrlKey&&e.key.toLowerCase()==='w'){e.preventDefault();lab.close(active);return}
      if((e.target as HTMLElement)?.closest('input,textarea,select,.monaco-editor,[contenteditable=true]')||lab.session.busy)return
      if(e.code==='Space'&&!(e.target as HTMLElement)?.closest('button')){e.preventDefault();lab.toggle()}
      if(e.key==='ArrowLeft'){e.preventDefault();lab.seek(lab.pos-1)}
      if(e.key==='ArrowRight'){e.preventDefault();lab.seek(lab.pos+1)}
      if(e.key==='Home'){e.preventDefault();lab.seek(0)}
      if(e.key==='End'){e.preventDefault();lab.seek(lab.last)}
    }
    window.addEventListener('keydown',keys)
    return ()=>window.removeEventListener('keydown',keys)
  })
  function drag(e:ReactPointerEvent<HTMLDivElement>,key:'navWidth'|'inspectorWidth'|'dockHeight'){
    const vertical=key!=='dockHeight'
    const start=vertical?e.clientX:e.clientY
    const original={navWidth,inspectorWidth,dockHeight}[key]
    const node=e.currentTarget
    node.setPointerCapture(e.pointerId)
    document.body.classList.add('dragging')
    node.onpointermove=ev=>set({[key]:original+((vertical?ev.clientX:ev.clientY)-start)*(key==='navWidth'?1:-1)})
    node.onlostpointercapture=()=>{node.onpointermove=null;document.body.classList.remove('dragging')}
  }
  async function importFile(selected:File|undefined){
    if(!selected)return
    if(lab.liveId){toast('请先停止正在运行的实验，再导入记录');return}
    try{
      const records=await importRecords(selected,ids)
      lab.importRuns(records)
      toast('已在本次会话中载入 '+records.size+' 份外部记录')
    }catch(e){toast(e instanceof Error?e.message:'导入失败')}
  }
  const css={'--nav-width':navWidth+'px','--inspector-width':inspectorWidth+'px','--dock-height':dockHeight+'px',
    '--base-size':Math.min(16,fontSize)+'px'} as CSSProperties
  return <div className="app" style={css}>
    <header className="topbar">
      <div className="brand"><img src="/logo.svg" width={31} height={31} alt=""/><b>JavaLab</b><span>JDK 21</span></div>
      <button className="header-icon" onClick={()=>set({hideSidebar:!hideSidebar})} title="切换实验目录" aria-label="切换实验目录"><PanelLeft size={17}/></button>
      <button className="header-search" onClick={()=>open('search')} data-testid="search"><Search size={15}/>搜索实验、类名或方法<kbd>Ctrl K</kbd></button>
      <div className="top-actions">
        <button className="low-power" title="查看资源限制" onClick={()=>open('environment')}><Leaf size={14}/>低功耗模式</button>
        <i/>
        <button className="header-icon" aria-label="切换主题" title={dark?'浅色主题':'深色主题'} onClick={()=>set({dark:!dark})}><>{dark?<Sun size={17}/>:<Moon size={17}/>}</></button>
        <button className="header-icon" aria-label="全屏" title="切换全屏 (F11)" onClick={toggleFullscreen}><Maximize size={17}/></button>
        <button className="header-icon" aria-label="设置" title="设置" onClick={()=>open('settings')}><Settings2 size={18}/></button>
      </div>
    </header>
    <main className="desktop">
      {!hideSidebar&&<Sidebar lab={{...lab,open:openExperiment}} book={book} chooseFile={()=>file.current?.click()}/>}
      {!hideSidebar&&<div className="splitter nav-resize" onPointerDown={e=>drag(e,'navWidth')}/>}
      <div className="workspace">
        <Tabs lab={lab} onAdd={()=>open('search')}/>
        <ModeStrip lab={lab} starred={entry.favorite} favorite={()=>update({...entry,favorite:!entry.favorite})}
          showEnv={()=>open('environment')} report={()=>{setExportNote(false);open('export')}}/>
        <div className="experiment-row">
          <Stage lab={lab} teaching={teaching} showJdk={showJdk} changePace={()=>set({teaching:!teaching})}
            configure={()=>open('params')} showCode={()=>choose('code')}/>
          <div className="splitter inspector-resize" onPointerDown={e=>drag(e,'inspectorWidth')}/>
          <Inspector lab={lab} dark={dark} fontSize={fontSize} panel={panel} choose={choose} showJdk={showJdk}
            entry={entry} update={update} toast={toast}/>
        </div>
        {!folded&&<div className="splitter dock-resize" onPointerDown={e=>drag(e,'dockHeight')}/>}
        <ViewBoundary resetKey={active+'-'+run?.runId}><Dock lab={lab} dark={dark} fold={()=>set({folded:!folded})} folded={folded}/></ViewBoundary>
      </div>
    </main>
    <footer className="statusbar">
      <span><i className="status-light"/>{lab.liveId?'子 JVM 运行中':lab.playing?'播放中':lab.session.error?'实验已停止':'就绪'}</span>
      <span>{lessons.length} 个实验</span><span>{lab.mode==='replay'?'离线回放':lab.mode==='live'?'本机实测':'原理模拟'}</span>
      <div className="ml-auto"/>
      <span>{failed?'本机存储不可用':'SQLite · 本机存储'}</span><span>4 工作线程上限</span><span>{active==='oom'?32:128} MiB</span><span>15 秒</span><span>30 FPS 上限</span>
    </footer>
    <input hidden ref={file} type="file" data-testid="import" accept=".json,.zip" onChange={e=>{void importFile(e.target.files?.[0]);e.target.value=''}}/>
    {dialog==='search'&&<SearchDialog open={openExperiment} onClose={close}/>}
    {dialog==='source'&&<SourceDialog lab={lab} line={jdkLine} dark={dark} fontSize={fontSize} onClose={close}/>}
    {dialog==='params'&&<Parameters lab={lab} onClose={close}/>}
    {dialog==='environment'&&<Environment lab={lab} onClose={close}/>}
    {dialog==='settings'&&<Modal title="实验室设置" onClose={close}>
      <div className="modal-body">
        <div className="setting-row"><span>界面主题</span><div className="segmented">
          <button className={dark?'':'active'} onClick={()=>set({dark:false})}><Sun size={14}/>浅色</button>
          <button className={dark?'active':''} onClick={()=>set({dark:true})}><Moon size={14}/>深色</button>
        </div></div>
        <div className="setting-row"><span>源码字号</span><div className="row">
          <button className="btn compact" aria-label="缩小字号" disabled={fontSize<=11} onClick={()=>set({fontSize:fontSize-1})}><Minus size={14}/></button><b>{fontSize} px</b>
          <button className="btn compact" aria-label="增大字号" disabled={fontSize>=20} onClick={()=>set({fontSize:fontSize+1})}><Plus size={14}/></button>
        </div></div>
        <div className="setting-row"><span>回放节奏</span><div className="segmented">
          <button className={teaching?'active':''} onClick={()=>set({teaching:true})}>教学节奏</button>
          <button className={teaching?'':'active'} onClick={()=>set({teaching:false})}>原始间隔</button>
        </div></div>
        <div className="setting-row"><span>面板布局</span><button className="btn compact" onClick={()=>set({inspectorWidth:0,navWidth:220,dockHeight:0,folded:false,hideSidebar:false})}><History size={14}/>恢复默认布局</button></div>
        <p className="muted">可拖动面板分割线。主题、字体、布局和打开的标签页会保存在本机 SQLite 数据库。</p>
        <h3>快捷键</h3><div className="kbd-info"><kbd>Ctrl K</kbd> 查找实验　<kbd>空格</kbd> 播放或暂停　<kbd>← →</kbd> 单步　<kbd>Home</kbd> 回到起点　<kbd>Ctrl Enter</kbd> 运行本机实验　<kbd>F11</kbd> 全屏</div>
      </div>
      <footer><button className="btn primary ml-auto" onClick={close}><Check size={14}/>完成</button></footer>
    </Modal>}
    {dialog==='export'&&run&&<Modal title="导出实验" onClose={close}>
      <div className="modal-body">
        <h3>{lab.lesson.title}</h3><p>报告包含实验来源、环境参数、事件时间轴、变量、线程、监测数据和 Java 代码。导出文件不会上传。</p>
        {!!entry.note&&<label className="row"><input type="checkbox" checked={exportNote} onChange={e=>setExportNote(e.target.checked)}/>在报告中加入个人笔记</label>}
      </div>
      <footer>
        {run.status==='completed'&&run.origin!=='model'&&<button className="btn" data-testid="save-json" onClick={()=>{download('JavaLab-'+active+'.json',JSON.stringify(run),'application/json');close()}}><FileJson size={15}/>事件 JSON</button>}
        <button className="btn primary ml-auto" data-testid="save-html" onClick={()=>{download('JavaLab-'+active+'.html',reportHtml(lab.lesson,run,lab.displayed,exportNote?entry.note:''),'text/html');close()}}><Download size={15}/>保存 HTML 报告</button>
      </footer>
    </Modal>}
    {notice&&<div className="toast" role="status">{notice}<button aria-label="关闭提示" onClick={()=>setNotice('')}><X size={15}/></button></div>}
  </div>
}
