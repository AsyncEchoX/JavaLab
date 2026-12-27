import {Component,useEffect,useRef,type ReactNode} from 'react'
import { AlertTriangle, X } from 'lucide-react'

export function Modal({title,children,onClose,wide=false}:{title:string;children:ReactNode;onClose:()=>void;wide?:boolean}) {
  const ref=useRef<HTMLDialogElement>(null)
  useEffect(()=>{
    const d=ref.current
    d?.showModal()
    return ()=>d?.close()
  },[])
  return <dialog ref={ref} className={'modal '+(wide?'wide':'')} onCancel={onClose} onClick={e=>{if(e.target===e.currentTarget)onClose()}}>
    <div className="modal-content">
      <header><h2>{title}</h2><button className="icon-btn" onClick={onClose} aria-label="关闭窗口"><X size={18}/></button></header>
      {children}
    </div>
  </dialog>
}
export function ErrorNotice({children}:{children:ReactNode}) {
  return <div className="error-notice"><AlertTriangle size={16}/><span>{children}</span></div>
}

export class ViewBoundary extends Component<{children:ReactNode;resetKey:string},{bad:boolean}>{
  state={bad:false}
  static getDerivedStateFromError(){return {bad:true}}
  componentDidUpdate(old:Readonly<{resetKey:string}>){
    if(this.state.bad&&old.resetKey!==this.props.resetKey)this.setState({bad:false})
  }
  render(){return this.state.bad?<ErrorNotice>无法显示当前帧，记录可能不完整。请选择其他事件或切换到内置回放。</ErrorNotice>:this.props.children}
}
export function externalSource(url:string) {
  if(window.javaLab)window.javaLab.openSource(url)
  else window.open(url,'_blank','noopener,noreferrer')
}
