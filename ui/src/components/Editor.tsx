import {useEffect,useRef} from 'react'
import * as monaco from 'monaco-editor/editor/editor.api'
import 'monaco-editor/languages/definitions/java/register'
import 'monaco-editor/editor/contrib/find/browser/findController'
import 'monaco-editor/editor/contrib/bracketMatching/browser/bracketMatching'
import 'monaco-editor/editor/contrib/clipboard/browser/clipboard'
import EditorWorker from 'monaco-editor/editor/editor.worker.js?worker'

self.MonacoEnvironment={getWorker:()=>new EditorWorker()}
for(const dark of [true,false])monaco.editor.defineTheme(dark?'lab-dark':'lab-light',{
  base:dark?'vs-dark':'vs',inherit:true,
  colors:{
    'editor.background':dark?'#161e2a':'#ffffff',
    'editor.foreground':dark?'#d0dbe9':'#283d54',
    'editorLineNumber.foreground':dark?'#6b819c':'#91a2b6',
    'editorLineNumber.activeForeground':dark?'#4ad4ba':'#008577',
    'editorCursor.foreground':dark?'#55d4be':'#008577',
    'editor.selectionBackground':dark?'#284442':'#c3f0e7',
    'editorIndentGuide.background1':dark?'#273448':'#edf1f3'
  },
  rules:[
    {token:'keyword',foreground:dark?'C3A7FF':'7942B8'},
    {token:'type.identifier',foreground:dark?'7DCBFC':'166BA2'},
    {token:'type',foreground:dark?'7DCBFC':'166BA2'},
    {token:'string',foreground:dark?'8DD9AA':'067E64'},
    {token:'number',foreground:dark?'F3B26D':'B25309'},
    {token:'comment',foreground:dark?'8095A8':'77889C'}
  ]
})

export type EditorProps={
  value:string; line:number; dark:boolean; fontSize:number; wrap?:boolean; editable?:boolean
  onEdit?:(s:string)=>void; onLine?:(n:number)=>void
}
export default function Editor({value,line,dark,fontSize,wrap=true,editable=false,onEdit,onLine}:EditorProps) {
  const host=useRef<HTMLDivElement>(null)
  const editor=useRef<monaco.editor.IStandaloneCodeEditor|null>(null)
  const marker=useRef<monaco.editor.IEditorDecorationsCollection|null>(null)
  const callbacks=useRef({onEdit,onLine})
  callbacks.current={onEdit,onLine}
  const syncing=useRef(false)
  useEffect(()=>{
    if (!host.current)return
    const instance=monaco.editor.create(host.current,{
      value,language:'java',theme:dark?'lab-dark':'lab-light',readOnly:!editable,
      automaticLayout:true,fontSize,fontFamily:'Cascadia Mono, Consolas, Liberation Mono, monospace',
      lineNumbersMinChars:3,tabSize:4,wordWrap:wrap?'on':'off',wrappingIndent:'indent',
      lineHeight:Math.round(fontSize*1.65),padding:{top:13,bottom:12},lineDecorationsWidth:11,
      renderLineHighlight:'none',smoothScrolling:false,scrollBeyondLastLine:false,scrollbar:{verticalScrollbarSize:9,horizontalScrollbarSize:9},
      minimap:{enabled:false},folding:false,overviewRulerLanes:0,hideCursorInOverviewRuler:true,
      contextmenu:false,selectionHighlight:false,quickSuggestions:false,occurrencesHighlight:'off',
      stickyScroll:{enabled:false},links:false,glyphMargin:false,renderWhitespace:'none',ariaLabel:'Java 源码',
      unicodeHighlight:{ambiguousCharacters:false,nonBasicASCII:false,invisibleCharacters:true},
      cursorBlinking:'solid',fixedOverflowWidgets:true
    })
    editor.current=instance
    marker.current=instance.createDecorationsCollection()
    const lineListener=instance.onMouseDown(e=>{if(e.target.position)callbacks.current.onLine?.(e.target.position.lineNumber)})
    const changeListener=instance.onDidChangeModelContent(()=>{if(!syncing.current)callbacks.current.onEdit?.(instance.getValue())})
    const model=instance.getModel()
    return ()=>{
      lineListener.dispose()
      changeListener.dispose()
      instance.dispose()
      model?.dispose()
      editor.current=null
      marker.current=null
    }
  },[])
  useEffect(()=>{
    const e=editor.current
    if(!e)return
    if (e.getValue()!==value) {
      syncing.current=true
      e.setValue(value)
      syncing.current=false
    }
    e.updateOptions({readOnly:!editable,fontSize,lineHeight:Math.round(fontSize*1.65),wordWrap:wrap?'on':'off'})
    monaco.editor.setTheme(dark?'lab-dark':'lab-light')
  },[value,dark,fontSize,wrap,editable])
  useEffect(()=>{
    const e=editor.current
    if(!e)return
    if(!line||line>(e.getModel()?.getLineCount()??0)){marker.current?.clear();return}
    marker.current?.set([{range:new monaco.Range(line,1,line,1),options:{
      isWholeLine:true,className:'active-code-line',linesDecorationsClassName:'active-code-margin'
    }}])
    e.revealLineInCenterIfOutsideViewport(line,monaco.editor.ScrollType.Immediate)
  },[line,value])
  return <div className="code-host" ref={host}/>
}
