import {test} from 'node:test'
import assert from 'node:assert/strict'
import {EventEmitter} from 'node:events'
import {mkdir,mkdtemp,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {restoreWindow} from '../desktop/window.cjs'

async function scenario(area,saved){
  await mkdir('.cache',{recursive:true})
  const profile=await mkdtemp(join('.cache','window-test-'))
  const display={workArea:{x:0,y:0,...area}}
  const screen={getPrimaryDisplay:()=>display,getDisplayMatching:()=>display}
  if(saved)await writeFile(join(profile,'window.json'),JSON.stringify(saved))
  const read=()=>restoreWindow(screen,profile)
  return {read,...read()}
}
test('屏幕缩放、虚拟显示器和移除外接屏幕后仍可见',async()=>{
  const zero=await scenario({width:1,height:1})
  assert.equal(zero.geometry.width,1440)
  assert.equal(zero.geometry.height,900)
  const single=await scenario({width:1280,height:680},{x:5000,y:-3000,width:1200,height:840})
  assert.deepEqual(single.geometry,{x:80,y:0,width:1200,height:680,minWidth:960,minHeight:600})
  const left=await scenario({x:-1024,y:120,width:1024,height:578},{x:-1200,y:200,width:800,height:440})
  assert.equal(left.geometry.x,-1024)
  assert.equal(left.geometry.height,578)
  assert.equal(left.geometry.y,120)
})
test('关闭后恢复窗口尺寸，按实际可用空间调整内容缩放',async()=>{
  const {apply,read}=await scenario({width:1920,height:1080})
  let zoom=1
  const webContents=Object.assign(new EventEmitter(),{
    getZoomFactor:()=>zoom,setZoomFactor:v=>{zoom=v}
  })
  const win=Object.assign(new EventEmitter(),{
    isDestroyed:()=>false,getContentSize:()=>[960,550],webContents,isMaximized:()=>false,
    getNormalBounds:()=>({x:130,y:77,width:1270,height:834})
  })
  apply(win)
  webContents.emit('did-finish-load')
  assert.equal(zoom,550/660)
  win.getContentSize=()=>[1270,800]
  win.emit('resize')
  assert.equal(zoom,1)
  win.emit('close')
  assert.deepEqual(read().geometry,{...win.getNormalBounds(),minWidth:960,minHeight:600})
})
