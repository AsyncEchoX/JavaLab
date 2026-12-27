'use strict'
const {contextBridge,ipcRenderer} = require('electron')
const session=location.protocol==='http:'?ipcRenderer.sendSync('lab:session'):null
if(session)contextBridge.exposeInMainWorld('javaLab',{
  ...session,
  ready:()=>ipcRenderer.send('lab:ready'),
  fullscreen:()=>ipcRenderer.send('lab:fullscreen'),
  openSource:(url)=>ipcRenderer.send('lab:source',url)
})
