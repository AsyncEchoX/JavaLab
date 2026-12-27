'use strict'
const { app, BrowserWindow, Menu, dialog, ipcMain, shell, session, screen } = require('electron')
const { spawn } = require('node:child_process')
const { randomBytes } = require('node:crypto')
const { existsSync, mkdirSync, writeFileSync, appendFileSync, statSync, renameSync } = require('node:fs')
const path = require('node:path')
const { createInterface } = require('node:readline')
const { once } = require('node:events')
const { setTimeout: delay } = require('node:timers/promises')
const {windowsPaths}=require('./windows-paths.cjs')
const {restoreWindow}=require('./window.cjs')
const {pathToFileURL}=require('node:url')

const smoke = process.argv.includes('--smoke-test')
const root = app.isPackaged ? process.resourcesPath : path.resolve(__dirname, '..')
const smokePath = smoke ? path.resolve(process.env.JAVALAB_SMOKE_DIR || path.join(app.getPath('temp'),'JavaLab-verify')) : null
if (smoke) {
  mkdirSync(smokePath, {recursive:true})
  app.setPath('userData',path.join(smokePath,'profile'))
} else if(app.isPackaged) {
  app.setPath('userData',path.join(app.getPath('appData'),'JavaLab'))
}
const userData=app.getPath('userData')
mkdirSync(userData,{recursive:true})
const paths=windowsPaths([userData])
const token=randomBytes(32).toString('hex')
let child, win, origin, quitting=false, rendererReady=false, smokeStarted=false, smokeTimer, shutdown
const logFile=path.join(smokePath || userData,'startup.log')
try { if(statSync(logFile).size>512*1024)renameSync(logFile,logFile+'.1') } catch {}
function log(message) {
  const text=String(message).replaceAll(token,'[session]').slice(0,2400)
  try { appendFileSync(logFile, new Date().toISOString()+' '+text+'\n') } catch {}
  if(smoke)console.log(text)
}

function trusted(event) {
  return !!origin && win && !win.isDestroyed() && event.sender===win.webContents &&
    event.senderFrame===win.webContents.mainFrame && event.senderFrame.url.startsWith(origin+'/')
}

function cleanEnv() {
  const env={...process.env, JAVALAB_SESSION:token}
  for(const key of Object.keys(env)) {
    if (/^(SPRING_|SERVER_|LOGGING_|MANAGEMENT_)/i.test(key)||
        ['JAVA_TOOL_OPTIONS','_JAVA_OPTIONS','JDK_JAVA_OPTIONS','CLASSPATH'].includes(key.toUpperCase()))
      delete env[key]
  }
  return env
}

function startServer() {
  const osJava=process.platform==='win32'?'java.exe':'java'
  const resources=paths.map(root)
  const data=paths.map(userData)
  const jdk=app.isPackaged?path.join(resources,'runtime'):process.env.JAVA_HOME&&paths.map(process.env.JAVA_HOME)
  const java=jdk?path.join(jdk,'bin',osJava):osJava
  const lib=name=>app.isPackaged?path.join(resources,name,'lib'):path.join(resources,name,'build','install',name,'lib')
  for(const file of [lib('worker'),lib('server'),path.join(resources,'dist','index.html'),path.join(resources,'recordings','index.json')]){
    if(!existsSync(file))throw new Error('未找到应用资源 '+file)
  }
  if(app.isPackaged&&process.platform==='win32'&&!existsSync(path.join(jdk,'bin','java.dll')))throw new Error('随附 JDK 缺少 java.dll')
  const args=[
    '-Xms24m','-Xmx160m','-XX:ActiveProcessorCount=4','-Djava.awt.headless=true',
    '-Dfile.encoding=UTF-8','-Dstdout.encoding=UTF-8','-Dstderr.encoding=UTF-8','-Dspring.config.location=classpath:/application.properties',
    ...(jdk?['-Dlab.runtime='+jdk]:[]),
    '-Dlab.data='+data,'-Dlab.ui='+path.join(resources,'dist'),'-Dlab.worker='+lib('worker'),
    '-Dlab.recordings='+path.join(resources,'recordings'),'-Dlab.parent=true',
    '-cp',path.join(lib('server'),'*'),'lab.server.JavaLab'
  ]
  return new Promise((ok,fail)=>{
    child=spawn(java,args,{cwd:data,env:cleanEnv(),windowsHide:true,stdio:['pipe','pipe','pipe']})
    const timer=setTimeout(()=>fail(new Error('本机服务启动超时')),45000)
    child.once('error',e=>{clearTimeout(timer);fail(e)})
    child.on('exit',code=>{
      clearTimeout(timer)
      if(!quitting){
        if(origin)void fatal('JavaLab 服务意外停止，退出码 '+code)
        else fail(new Error('本机服务未能启动，退出码 '+code))
      }
    })
    createInterface({input:child.stderr}).on('line',log)
    createInterface({input:child.stdout}).on('line',line=>{
      const port=line.match(/^JAVALAB_READY (\d+)$/)
      if(port){ clearTimeout(timer);ok('http://127.0.0.1:'+port[1]) }
      else log(line)
    })
  })
}

function flushNotebook(){
  return new Promise(resolve=>{
    function finish(ok){
      clearTimeout(deadline)
      ipcMain.off('lab:flushed',received)
      resolve(ok)
    }
    function received(event,ok){if(trusted(event))finish(ok===true)}
    const deadline=setTimeout(()=>finish(false),2600)
    ipcMain.on('lab:flushed',received)
    try{win.webContents.send('lab:flush')}catch{finish(false)}
  })
}
async function exit(code) {
  if(shutdown)return shutdown
  quitting=true
  clearTimeout(smokeTimer)
  shutdown=(async()=>{
    if(code===0&&rendererReady&&win&&!win.isDestroyed()){
      if(await flushNotebook()){
        if(smoke)log('JAVALAB_NOTEBOOK_FLUSH_OK')
      }else{
        log('退出时未能确认最后一次本机保存')
        if(smoke)code=1
      }
    }
    if(child && child.pid && child.exitCode===null && !child.signalCode) {
      const ended=once(child,'exit').catch(()=>{})
      child.stdin.end()
      const force=setTimeout(()=>child.kill(),6500)
      await ended
      clearTimeout(force)
    }
    paths.close()
    app.exit(code)
  })()
  return shutdown
}
async function fatal(message){
  if(quitting)return
  log(message)
  if(!smoke)dialog.showErrorBox('JavaLab 启动异常', String(message)+'\n日志文件位于 '+logFile)
  await exit(1)
}

async function checkDesktop(){
  if (!smoke || smokeStarted)return
  smokeStarted=true
  try {
    // This script is fixed at build time and only operates on the packaged UI.
    const summary=await win.webContents.executeJavaScript('('+function () {
      return (async ()=>{
        const wait=async(selector,limit=18000)=>{
          const start=Date.now()
          while(Date.now()-start<limit){
            const el=document.querySelector(selector)
            if(el)return el
            await new Promise(resolve=>setTimeout(resolve,120))
          }
          throw new Error('桌面验证未找到 '+selector+' · '+document.body.innerText.slice(0,500))
        }
        const pool=await wait('[data-testid=pool-view]')
        await wait('.monaco-editor')
        await wait('[data-testid=timeline]')
        return {title:document.title,pool:pool.textContent.slice(0,300),version:window.javaLab.version}
      })()
    }.toString()+')()')
    await delay(500)
    const capture=await win.webContents.capturePage()
    const size=capture.getSize()
    if(capture.isEmpty()||size.width<640||size.height<480||!summary.title.includes('JavaLab')||!summary.pool.includes('队列长度'))
      throw new Error('桌面渲染校验失败，截图尺寸 '+size.width+' × '+size.height)
    writeFileSync(path.join(smokePath,'desktop.png'),capture.toPNG())
    const verification=await win.webContents.executeJavaScript('('+function(){
      return (async()=>{
        const wait=async(selector,limit=24000)=>{
          const start=Date.now()
          while(Date.now()-start<limit) {
            const el=document.querySelector(selector)
            if(el)return el
            await new Promise(r=>setTimeout(r,120))
          }
          throw new Error('未找到 '+selector+' · '+document.body.innerText.slice(-500))
        }
        ;(await wait('[data-testid=lesson-cas]')).click()
        await wait('[data-testid=cas-view]')
        ;(await wait('[data-testid=mode-live]')).click()
        ;(await wait('[data-testid=start-live]')).click()
        await wait('[data-status=completed][data-origin=local]')
        const result=(await wait('[data-testid=cas-view]')).innerText
        if(document.querySelector('.cmp-value b')?.textContent!=='2')throw new Error('CAS 实验结果异常')
        const auth={'X-JavaLab-Session':window.javaLab.session,'Content-Type':'application/json'}
        const api=async(path,body)=>{
          const r=await fetch('/api/'+path,{method:body?'PUT':'GET',headers:auth,body:body&&JSON.stringify(body)})
          if(!r.ok)throw new Error('发行包接口验证失败 '+r.status)
          return r.json()
        }
        const {source,version}=await api('source?path=java/util/concurrent/ThreadPoolExecutor.java')
        if(!source.includes('class ThreadPoolExecutor')||!version.startsWith('21.'))throw new Error('发行包离线源码缺失')
        const note='Windows 与 Linux 数据库验证'
        await api('notebook/cas',{note,favorite:true})
        if((await api('notebook')).cas?.note!==note)throw new Error('发行包 SQLite 读写失败')
        // Exercise the shipped compiler and Flight Recorder, without relying on JAVA_HOME.
        const probe=(experimentId,options={})=>new Promise((resolve,reject)=>{
          const ws=new WebSocket('ws://'+location.host+'/events')
          const timer=setTimeout(()=>{ws.close();reject(new Error(experimentId+' 发行包验证超时'))},21000)
          const events=[],gc=[]
          let environment
          ws.onopen=()=>ws.send(JSON.stringify({token:window.javaLab.session,experimentId,options}))
          ws.onmessage=({data:frame})=>{
            const {type,data}=JSON.parse(frame)
            if(type==='environment')environment=data
            if(type==='event')events.push(data)
            if(type==='gc')gc.push(data)
            if(type==='end') {
              clearTimeout(timer)
              ws.close()
              if(data.status!=='completed')reject(new Error(experimentId+' '+data.status+' '+data.error))
              else resolve({events,gc,environment})
            }
          }
          ws.onclose=()=>{clearTimeout(timer);reject(new Error(experimentId+' 验证中断'))}
        })
        const compiled=await probe('bytecode',{source:'public class Trial { static int run() { int x=7; return 6*x; } }'})
        const answer=compiled.events.find(e=>e.kind==='model-complete')?.vars.result
        const disassembled=compiled.events.some(e=>e.kind==='disassemble'&&e.view.javap.includes('ireturn'))
        if(Number(answer)!==42||!disassembled)throw new Error('编译与字节码推演失败')
        const g1=await probe('g1')
        const jfr=g1.events.find(e=>e.kind==='jfr')?.view.events.length
        if(!jfr||!g1.gc.some(g=>g.pauseMs!=null))throw new Error('发行包 GC 或 JFR 信息缺失')
        return {cas:result,database:true,sourceJdk:version,workerJdk:g1.environment.java,workerOS:g1.environment.os,
          bytecodeResult:answer,javap:disassembled,gcRows:g1.gc.length,jfrRows:jfr}
      })()
    }.toString()+')()')
    writeFileSync(path.join(smokePath,'smoke.json'),JSON.stringify({...summary,...verification,size,platform:process.platform,arch:process.arch,electron:process.versions.electron},null,2))
    log('JAVALAB_DESKTOP_SMOKE_OK')
    await exit(0)
  } catch(e){await fatal(e.stack??e)}
}

async function main() {
  Menu.setApplicationMenu(null)
  if (smoke)smokeTimer=setTimeout(()=>void fatal('桌面自动验证超时'),120000)
  const splash=pathToFileURL(path.join(__dirname,'start.html')).href
  const splashIcon=pathToFileURL(path.join(__dirname,'resources','icon.png')).href
  const prefs=session.defaultSession
  prefs.setPermissionRequestHandler((_web,_permission,cb)=>cb(false))
  prefs.setPermissionCheckHandler(()=>false)
  prefs.webRequest.onBeforeRequest((details,cb)=>{
    const url=details.url
    if(!origin){cb({cancel:![splash,splashIcon,'about:blank'].includes(url)});return}
    cb({cancel:!(url.startsWith(origin+'/') || url.startsWith(origin.replace('http:','ws:')+'/') ||
        url.startsWith('blob:'+origin+'/') || url.startsWith('data:') || url==='about:blank')})
  })
  ipcMain.on('lab:session',event=>{event.returnValue=trusted(event)?{session:token,version:app.getVersion()}:null})
  ipcMain.on('lab:fullscreen',event=>{if(trusted(event))win.setFullScreen(!win.isFullScreen())})
  ipcMain.on('lab:ready',event=>{
    if(trusted(event)){rendererReady=true;void checkDesktop()}
  })
  ipcMain.on('lab:source',(event,input)=>{
    if(!trusted(event) || typeof input!=='string')return
    try{
      const u=new URL(input)
      if(u.protocol!=='https:'||u.username||u.password||u.port)return
      if((u.hostname==='github.com' && u.pathname.startsWith('/openjdk/jdk/')) ||
        ['docs.oracle.com','openjdk.org','jdk.java.net'].includes(u.hostname))void shell.openExternal(u.toString())
    }catch{}
  })
  const position=restoreWindow(screen,userData)
  win=new BrowserWindow({
    title:'JavaLab',...position.geometry,show:false,
    backgroundColor:'#122133',autoHideMenuBar:true,icon:path.join(__dirname,'resources','icon.png'),
    webPreferences:{preload:path.join(__dirname,'preload.cjs'),sandbox:true,nodeIntegration:false,contextIsolation:true,
      webSecurity:true,allowRunningInsecureContent:false,devTools:!app.isPackaged,webviewTag:false}
  })
  position.apply(win)
  win.on('close',event=>{
    if(!quitting){event.preventDefault();void exit(0)}
  })
  win.webContents.setWindowOpenHandler(()=>({action:'deny'}))
  win.webContents.on('will-navigate',(event,url)=>{if(![origin+'/',origin+'/index.html'].includes(url))event.preventDefault()})
  win.webContents.on('will-attach-webview',event=>event.preventDefault())
  win.webContents.on('render-process-gone',(_e,details)=>{if(!quitting)void fatal('界面进程停止 · '+details.reason)})
  win.webContents.on('before-input-event',(event,input)=>{
    if(input.type==='keyDown' && input.key==='F11'){event.preventDefault();win.setFullScreen(!win.isFullScreen())}
  })
  if(smoke)win.webContents.on('console-message',details=>{if(details.level==='error')log(details.message)})
  win.once('ready-to-show',()=>{if(!quitting)win.show()})
  const [base]=await Promise.all([startServer(),win.loadURL(splash)])
  if(quitting||win.isDestroyed())return
  origin=base
  await win.loadURL(origin+'/')
}

if(!app.requestSingleInstanceLock())app.quit()
else {
  app.on('second-instance',()=>{if(win&&!win.isDestroyed()){if(win.isMinimized())win.restore();win.focus()}})
  app.on('before-quit',event=>{if(!quitting){event.preventDefault();void exit(0)}})
  app.on('window-all-closed',()=>void exit(0))
  app.whenReady().then(main).catch(e=>fatal(e.stack??e))
}
