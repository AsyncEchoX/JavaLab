'use strict'
const {readFileSync,writeFileSync,renameSync}=require('node:fs')
const {join}=require('node:path')

function restoreWindow(screen,userData){
  const file=join(userData,'window.json')
  let saved
  try{
    const value=JSON.parse(readFileSync(file,'utf8'))
    if([value.x,value.y,value.width,value.height].every(n=>Number.isInteger(n)&&Math.abs(n)<=100000)
        &&value.width>0&&value.height>0)saved=value
  }catch{}
  const bounds=(saved?screen.getDisplayMatching(saved):screen.getPrimaryDisplay()).workArea
  // Headless Chromium can advertise an empty 1 × 1 virtual display.
  const virtual=bounds.width<640||bounds.height<480
  const area=virtual?{x:0,y:0,width:1440,height:900}:bounds
  const minWidth=virtual?1440:Math.min(960,area.width),minHeight=virtual?900:Math.min(600,area.height)
  const width=Math.max(minWidth,Math.min(saved?.width||1536,area.width))
  const height=Math.max(minHeight,Math.min(saved?.height||960,area.height))
  const fit=(value,begin,span)=>Math.max(begin,Math.min(value??begin+Math.floor(span/2),begin+span))
  const x=fit(saved?.x,area.x,area.width-width)
  const y=fit(saved?.y,area.y,area.height-height)
  return {
    geometry:{x,y,width,height,minWidth,minHeight},
    apply(win){
      const scale=()=>{
        if(win.isDestroyed())return
        const [w,h]=win.getContentSize()
        // On scaled laptop displays the work area may be smaller than the logical layout.
        const factor=Math.max(.6,Math.min(1,w/1060,h/660))
        if(Math.abs(win.webContents.getZoomFactor()-factor)>.005)win.webContents.setZoomFactor(factor)
      }
      win.on('resize',scale)
      win.webContents.on('did-finish-load',scale)
      if(saved?.maximized===true)win.maximize()
      win.once('close',()=>{
        try {
          const state={...win.getNormalBounds(),maximized:win.isMaximized()}
          writeFileSync(file+'.part',JSON.stringify(state))
          renameSync(file+'.part',file)
        }catch{}
      })
    }
  }
}
module.exports={restoreWindow}
