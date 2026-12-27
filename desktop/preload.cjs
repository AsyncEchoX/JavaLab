'use strict'
const {contextBridge,ipcRenderer} = require('electron')
const session=ipcRenderer.sendSync('lab:session')
if(session)contextBridge.exposeInMainWorld('javaLab',{
  ...session,
  ready:()=>ipcRenderer.send('lab:ready'),
  fullscreen:()=>ipcRenderer.send('lab:fullscreen'),
  openSource:(url)=>ipcRenderer.send('lab:source',url)
})
