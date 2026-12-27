'use strict'
const {contextBridge,ipcRenderer} = require('electron')
const session=location.protocol==='http:'?ipcRenderer.sendSync('lab:session'):null
if(session)contextBridge.exposeInMainWorld('javaLab',{
  ...session,
  ready:()=>ipcRenderer.send('lab:ready'),
  onFlush:save=>{
    const handler=async()=>{
      try {await save();ipcRenderer.send('lab:flushed',true)}
      catch {ipcRenderer.send('lab:flushed',false)}
    }
    ipcRenderer.on('lab:flush',handler)
    return ()=>{ipcRenderer.off('lab:flush',handler)}
  },
  fullscreen:()=>ipcRenderer.send('lab:fullscreen'),
  openSource:(url)=>ipcRenderer.send('lab:source',url)
})
