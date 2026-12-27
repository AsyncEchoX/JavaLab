import type {Lesson} from './types'
import {reference} from './catalog'
import type {Run} from './recording'
import {isJvmView} from './lessons/jvmModel'

const esc=(value:unknown)=>String(value).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;')
const statuses:Record<Run['status'],string>={
  completed:'已完成',running:'运行中',failed:'执行失败',timeout:'超时已终止',cancelled:'主动停止',
  busy:'已有任务运行',invalid:'参数不合法','output-limit':'超出输出限制'
}
function overview(run:Run){
  const end=run.events.at(-1)
  const points=run.samples
  const rows:[string,unknown][]=[['实验事件',run.events.length]]
  if(run.durationMs!=null)rows.push([run.origin==='model'?'模型时间':'含启动总耗时',run.durationMs.toFixed(1)+' ms'])
  if(run.experimentId==='pool'&&end){
    const v=end.vars
    rows.push(['已提交',v.submitted],['已完成',v.completed],['拒绝回调',v.rejected],['已丢弃',v.dropped],
      ['异常任务',v.failed],['平均等待',v.avgWaitMs+' ms'],['吞吐量',v.throughput+' 个任务/秒'])
  }
  if(points.length)rows.push(['采样次数',points.length],['已用堆采样峰值',(Math.max(...points.map(s=>s.heapUsed))/1048576).toFixed(2)+' MiB'],
    ['平台线程采样峰值',Math.max(...points.map(s=>s.threads))])
  const records=run.events.filter(e=>e.kind==='jfr').flatMap(e=>isJvmView(e.view)&&e.view.type==='jfr'?e.view.events:[])
  const summary='<dl>'+rows.map(([label,value])=>'<div><dt>'+label+'</dt><dd>'+esc(value??'—')+'</dd></div>').join('')+'</dl>'
  const jfr=records.length?'<h2>JFR 事件摘要</h2><p>本次记录保留的 '+records.length+' 条事件，使用 UTC 时间。</p>'+
    '<table><thead><tr><th>事件类型</th><th>开始时间</th><th>耗时 ms</th><th>详情</th></tr></thead><tbody>'+
    records.map(r=>'<tr><td>'+esc(r.name)+'</td><td>'+esc(r.start)+'</td><td>'+r.durationMs.toFixed(3)+'</td><td>'+esc(r.detail)+'</td></tr>').join('')+
    '</tbody></table>':''
  return {summary,jfr}
}
export function reportHtml(lesson:Lesson,run:Run,code:string,note='') {
  const type={local:'本机实测',cloud:'云端预录回放',model:'原理教学模拟',import:'外部导入，执行环境由文件声明'}[run.origin]
  const environment=run.environment
  const {summary,jfr}=overview(run)
  const rows=run.events.map(e=>'<tr><td>'+e.seq+'</td><td>'+e.atMs.toFixed(2)+'</td><td>'+esc(e.actor)+'</td><td>'+esc(e.message)+'<div>'+esc(JSON.stringify(e.vars))+'</div><div>'+esc(JSON.stringify(e.threads))+'</div></td><td>'+(e.line||'—')+'</td></tr>').join('')
  const samples=run.samples.map(s=>'<tr><td>'+s.atMs.toFixed(2)+'</td><td>'+(s.heapUsed/1048576).toFixed(2)+'</td><td>'+(s.heapCommitted/1048576).toFixed(2)+'</td><td>'+s.threads+'</td><td>'+s.gcCount+'</td></tr>').join('')
  return '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src &#39;none&#39;; style-src &#39;unsafe-inline&#39;">'+
    '<title>JavaLab · '+esc(lesson.title)+'</title><style>body{max-width:960px;margin:40px auto;padding:0 24px;font:15px/1.75 "Segoe UI","Microsoft YaHei UI",sans-serif;color:#243649}h1{font-size:28px}h2{margin-top:28px;font-size:18px;color:#087367}small{color:#087367;font-weight:bold}a{color:#036b80}table{border-collapse:collapse;width:100%;font-size:13px}td,th{text-align:left;padding:8px;vertical-align:top;border-bottom:1px solid #e1e9ee;overflow-wrap:anywhere}tr{break-inside:avoid}th{background:#f2f6fa;white-space:nowrap}td div{font:12px/1.6 Consolas,monospace;color:#47627c;margin-top:6px}pre{white-space:pre-wrap;overflow-wrap:anywhere;font:13px/1.7 Consolas,monospace;border-radius:8px;padding:15px;background:#f4f7fa}blockquote{margin:0;padding:12px 20px;background:#e7f6f3;border-left:4px solid #008a79}</style>'+
    '<style>dl{display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:8px}dl div{border:1px solid #dce5ed;padding:10px 12px;border-radius:7px;break-inside:avoid}dd{margin:0;font-weight:600;font-size:17px}dt{font-size:12px;color:#526987}h2{break-after:avoid}@media print{body{margin:0}table{font-size:11px}}</style>'+
    '<body><small>JavaLab　/　实验报告　·　'+type+'</small><h1>'+esc(lesson.title)+'</h1><p>'+esc(lesson.summary)+'</p>'+
    '<p>记录状态　'+statuses[run.status]+(run.startedAt?'　·　'+esc(run.startedAt):'　·　模型时钟')+'</p>'+summary+
    (run.error?'<p>'+esc(run.error)+'</p>':'')+
    '<h2>执行条件</h2><pre>'+esc(JSON.stringify({environment,limits:run.limits,options:{...run.options,source:undefined}},null,2))+'</pre>'+
    '<h2>教学结论</h2><blockquote>'+esc(lesson.conclusion)+'</blockquote>'+
    (note?'<h2>个人笔记</h2><pre>'+esc(note)+'</pre>':'')+
    '<h2>完整事件时间轴</h2><table><thead><tr><th>步骤</th><th>相对 ms</th><th>参与者</th><th>观察、变量与线程状态</th><th>行号</th></tr></thead><tbody>'+rows+'</tbody></table>'+
    (samples?'<h2>JMX 采样</h2><table><thead><tr><th>相对 ms</th><th>已用堆 MiB</th><th>已提交堆 MiB</th><th>平台线程</th><th>GC 次数</th></tr></thead><tbody>'+samples+'</tbody></table>':'')+
    (run.gc.length?'<h2>GC 日志</h2><pre>'+esc(run.gc.map(g=>g.raw).join('\n'))+'</pre>':'')+
    jfr+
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
