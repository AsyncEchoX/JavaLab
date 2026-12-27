import type {Lesson} from './types'
import {reference} from './catalog'
import type {Run} from './recording'

const esc=(value:unknown)=>String(value).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;')
export function reportHtml(lesson:Lesson,run:Run,code:string,note='') {
  const type={local:'本机实测',cloud:'云端预录回放',model:'原理教学模拟',import:'外部导入，执行环境由文件声明'}[run.origin]
  const environment=run.environment
  const rows=run.events.map(e=>'<tr><td>'+e.seq+'</td><td>'+e.atMs.toFixed(2)+'</td><td>'+esc(e.actor)+'</td><td>'+esc(e.message)+'<div>'+esc(JSON.stringify(e.vars))+'</div><div>'+esc(JSON.stringify(e.threads))+'</div></td><td>'+(e.line||'—')+'</td></tr>').join('')
  const samples=run.samples.map(s=>'<tr><td>'+s.atMs.toFixed(2)+'</td><td>'+(s.heapUsed/1048576).toFixed(2)+'</td><td>'+(s.heapCommitted/1048576).toFixed(2)+'</td><td>'+s.threads+'</td><td>'+s.gcCount+'</td></tr>').join('')
  return '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src &#39;none&#39;; style-src &#39;unsafe-inline&#39;">'+
    '<title>JavaLab · '+esc(lesson.title)+'</title><style>body{max-width:960px;margin:40px auto;padding:0 24px;font:15px/1.75 "Segoe UI","Microsoft YaHei UI",sans-serif;color:#243649}h1{font-size:28px}h2{margin-top:28px;font-size:18px;color:#087367}small{color:#087367;font-weight:bold}a{color:#036b80}table{border-collapse:collapse;width:100%;font-size:13px}td,th{text-align:left;padding:8px;vertical-align:top;border-bottom:1px solid #e1e9ee;overflow-wrap:anywhere}tr{break-inside:avoid}th{background:#f2f6fa;white-space:nowrap}td div{font:12px/1.6 Consolas,monospace;color:#47627c;margin-top:6px}pre{white-space:pre-wrap;overflow-wrap:anywhere;font:13px/1.7 Consolas,monospace;border-radius:8px;padding:15px;background:#f4f7fa}blockquote{margin:0;padding:12px 20px;background:#e7f6f3;border-left:4px solid #008a79}</style>'+
    '<body><small>JavaLab　/　实验报告　·　'+type+'</small><h1>'+esc(lesson.title)+'</h1><p>'+esc(lesson.summary)+'</p>'+
    '<p>记录状态　'+esc(run.status)+'　·　事件 '+run.events.length+(run.startedAt?'　·　'+esc(run.startedAt):'　·　模型时钟')+'</p>'+
    (run.error?'<p>'+esc(run.error)+'</p>':'')+
    '<h2>执行条件</h2><pre>'+esc(JSON.stringify({environment,limits:run.limits,options:{...run.options,source:undefined}},null,2))+'</pre>'+
    '<h2>教学结论</h2><blockquote>'+esc(lesson.conclusion)+'</blockquote>'+
    (note?'<h2>个人笔记</h2><pre>'+esc(note)+'</pre>':'')+
    '<h2>完整事件时间轴</h2><table><thead><tr><th>步骤</th><th>相对 ms</th><th>参与者</th><th>观察、变量与线程状态</th><th>行号</th></tr></thead><tbody>'+rows+'</tbody></table>'+
    (samples?'<h2>JMX 采样</h2><table><thead><tr><th>相对 ms</th><th>已用堆 MiB</th><th>已提交堆 MiB</th><th>平台线程</th><th>GC 次数</th></tr></thead><tbody>'+samples+'</tbody></table>':'')+
    (run.gc.length?'<h2>GC 日志</h2><pre>'+esc(run.gc.map(g=>g.raw).join('\n'))+'</pre>':'')+
    (run.diagnostics.length?'<h2>诊断输出</h2><pre>'+esc(run.diagnostics.join('\n'))+'</pre>':'')+
    '<h2>Java 示例</h2><pre>'+esc(code)+'</pre><p>参考 <a href="'+esc(reference(lesson))+'">'+esc(lesson.reference.symbol)+'</a></p></body></html>'
}

export function download(name:string,data:string,type:string) {
  const url=URL.createObjectURL(new Blob([data],{type:type+';charset=utf-8'}))
  const link=document.createElement('a')
  link.href=url
  link.download=name
  document.body.append(link)
  link.click()
  link.remove()
  setTimeout(()=>URL.revokeObjectURL(url),20_000)
}
