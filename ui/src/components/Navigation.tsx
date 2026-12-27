import { Boxes, Braces, ChevronDown, ChevronRight, CircleDot, Cpu, Database, FileInput, FilePenLine, FlaskConical, FolderClosed, GitBranch, HardDrive, Layers3, ListTree, LockKeyhole, Network, Search, Star, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import {byId,featured,groupNames,lessons,title} from '../catalog'
import type {Entry} from '../service'
import type {Lab} from '../useLab'
import {Modal} from './Common'

export const iconFor=(id:string)=>({
  pool:Network,aqs:LockKeyhole,cas:GitBranch,'thread-state':CircleDot,
  'jvm-stack':Layers3,'gc-roots':ListTree,hashmap:Boxes
} as Record<string,typeof Cpu>)[id]??(byId.get(id)?.group==='jvm'?Cpu:byId.get(id)?.group==='collections'?Boxes:Braces)

export function Sidebar({lab,book,chooseFile}:{lab:Lab;book:Record<string,Entry>;chooseFile:()=>void}) {
  const [filter,setFilter]=useState<'all'|'stars'|'notes'>('all')
  const [expanded,setExpanded]=useState<string[]>(['concurrency'])
  const [pinned,setPinned]=useState(true)
  const groupIds=['pool','aqs','concurrency','jvm','collections'] as const
  const nav=useRef<HTMLElement>(null)
  const first=useRef(true)
  useEffect(()=>{
    if(first.current){first.current=false;return}
    const group=lab.lesson.group
    if(!featured.includes(lab.active))setExpanded(old=>old.includes(group)?old:[...old,group])
    else setPinned(true)
    const frame=requestAnimationFrame(()=>nav.current?.querySelector('[data-id="'+lab.active+'"]')?.scrollIntoView({block:'nearest'}))
    return ()=>cancelAnimationFrame(frame)
  },[lab.active,lab.lesson.group])
  const row=(id:string,child=false)=>{
    const Icon=iconFor(id)
    const extended=child&&featured.includes(id)
    return <button key={id} className={'nav-item '+(lab.active===id?'active ':'')+(child?'child':'')}
      data-id={id} data-testid={extended?'tree-'+id:'lesson-'+id} title={byId.get(id)?.title} onClick={()=>lab.open(id)}>
      {child?<i/>:<Icon size={15}/>}<span>{title(id)}</span>
      {lab.liveId===id?<i className="live-dot"/>:book[id]?.favorite?<Star size={12} className="star-fill"/>:
        byId.get(id)?.simulationOnly?<small>模拟</small>:null}
    </button>
  }
  const saved=lessons.filter(l=>filter==='stars'?book[l.id]?.favorite:book[l.id]?.note)
  return <aside className="sidebar">
    <div className="sidebar-label"><b>实验目录</b><span className="ml-auto"/>
      <button className={'icon-btn '+(filter==='stars'?'on':'')} onClick={()=>setFilter(filter==='stars'?'all':'stars')} title="我的收藏" aria-label="我的收藏"><Star size={16}/></button>
      <button className={'icon-btn '+(filter==='notes'?'on':'')} onClick={()=>setFilter(filter==='notes'?'all':'notes')} title="有笔记的实验" aria-label="有笔记的实验"><FilePenLine size={15}/></button>
    </div>
    <nav ref={nav} className="nav-scroll" aria-label="知识专题">
      {filter!=='all'?<>
        <button className="nav-section" onClick={()=>setFilter('all')}><ChevronDown size={13}/>{filter==='stars'?'我的收藏':'我的笔记'}<X size={13} className="ml-auto"/></button>
        {saved.map(item=>row(item.id))}
        {!saved.length&&<div className="nav-empty">{filter==='stars'?'点实验标题旁的星标，即可收藏实验。':'在右侧的笔记页记录想法，即可在此找到实验。'}<button className="sub-link" onClick={()=>setFilter('all')}>查看所有实验</button></div>}
      </>:<>
        <button className="nav-section" aria-expanded={pinned} onClick={()=>setPinned(!pinned)}>
          {pinned?<ChevronDown size={13}/>:<ChevronRight size={13}/>}精选实验
        </button>
        {pinned&&featured.map(id=>row(id))}
        <div className="nav-divider"/>
        <div className="nav-section section-heading">全部专题<span>{lessons.length}</span></div>
        {groupIds.map(g=>{
          const subset=lessons.filter(l=>l.group===g)
          const isOpen=expanded.includes(g)
          const Icon={pool:Network,aqs:LockKeyhole,concurrency:GitBranch,jvm:Cpu,collections:Boxes}[g]
          return <div className="nav-group" key={g}>
            <button className="group-heading" data-testid={'group-'+g} aria-expanded={isOpen} onClick={()=>setExpanded(old=>isOpen?old.filter(k=>k!==g):[...old,g])}>
              {isOpen?<ChevronDown size={13}/>:<ChevronRight size={13}/>}<Icon size={15}/><b>{groupNames[g]}</b><small>{subset.length}</small>
            </button>
            {isOpen&&subset.map(l=>row(l.id,true))}
          </div>
        })}
      </>}
    </nav>
    <button className="nav-import" onClick={chooseFile} title="导入 Experiment-Recordings.zip 或单份 JSON">
      <HardDrive size={16}/><span>导入离线记录</span><FileInput size={15} className="ml-auto"/>
    </button>
  </aside>
}

export function Tabs({lab,onAdd}:{lab:Lab;onAdd:()=>void}) {
  const ref=useRef<HTMLDivElement>(null)
  useEffect(()=>{
    ref.current?.querySelector('.doc-tab.active')?.scrollIntoView({block:'nearest',inline:'nearest'})
  },[lab.active])
  return <div className="doc-tabs" ref={ref} onWheel={e=>{if(ref.current)ref.current.scrollLeft+=e.deltaY}}>
    {lab.tabs.map(id=>{
      const Icon=iconFor(id)
      return <div key={id} className={'doc-tab '+(id===lab.active?'active':'')}>
        <button onClick={()=>lab.open(id)} className="tab-main"><Icon size={14}/><span>{title(id)}</span>{lab.liveId===id&&<i className="live-dot"/>}</button>
        {lab.tabs.length>1&&<button className="tab-x" aria-label={'关闭 '+title(id)} disabled={lab.liveId===id} onClick={()=>lab.close(id)}><X size={13}/></button>}
      </div>
    })}
    <button className="new-tab" aria-label="打开实验" title="打开实验 (Ctrl+K)" onClick={onAdd}>+</button>
  </div>
}

export function SearchDialog({onClose,open}:{onClose:()=>void;open:(id:string)=>void}) {
  const [query,setQuery]=useState('')
  const [selected,select]=useState(0)
  const listRef=useRef<HTMLDivElement>(null)
  const words=query.toLowerCase().trim().split(/\s+/)
  const results=lessons.filter(l=>{
    const terms=(l.title+' '+l.id+' '+title(l.id)+' '+groupNames[l.group]+' '+l.reference.path+' '+l.reference.symbol).toLowerCase()
    return words.every(w=>terms.includes(w))
  })
  useEffect(()=>{listRef.current?.querySelector('.chosen')?.scrollIntoView({block:'nearest'})},[selected,query])
  const choose=(id:string)=>{open(id);onClose()}
  return <Modal title="查找实验" onClose={onClose}>
    <div className="search-dialog">
      <div className="search-input"><Search size={18}/><input placeholder="输入专题、类名或方法" aria-label="查找实验" autoFocus value={query}
        onChange={e=>{setQuery(e.target.value);select(0)}}
        onKeyDown={e=>{
          if(e.key==='ArrowDown'||e.key==='ArrowUp') {
            e.preventDefault()
            select(n=>Math.max(0,Math.min(results.length-1,n+(e.key==='ArrowDown'?1:-1))))
          }
          if(e.key==='Enter'&&results[selected])choose(results[selected].id)
        }}/><kbd>Esc</kbd></div>
      <div className="search-results" ref={listRef}>
        {results.map((l,i)=>{
          const Icon=iconFor(l.id)
          return <button className={i===selected?'chosen':''} key={l.id} onClick={()=>choose(l.id)} data-testid={'result-'+l.id}>
            <Icon size={16}/><span>{l.title}</span><small>{groupNames[l.group]}</small></button>
        })}
        {!results.length&&<p>没有匹配的实验。试试 CAS、GC 或 HashMap。</p>}
      </div>
    </div>
  </Modal>
}
