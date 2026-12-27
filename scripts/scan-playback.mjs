import assert from 'node:assert/strict'

// Use the same range control as a learner. Verify the selected log entry, renderer
// and state pane after each React commit, even for adjacent events at the same time.
async function inspectTimeline(page, id, origin, variant) {
  const frames=await page.evaluate(async ({id,origin,variant})=>{
    const root=document.querySelector('.stage')
    const slider=document.querySelector('[data-testid=timeline]')
    if(!slider||root?.dataset.lesson!==id||root?.dataset.origin!==origin)
      throw new Error('时间轴与专题来源不符 '+id+' '+origin+' '+variant)
    const set=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set
    const total=Number(slider.max)+1
    for(let i=0;i<total;i++){
      set.call(slider,String(i))
      slider.dispatchEvent(new Event('input',{bubbles:true}))
      await new Promise(requestAnimationFrame)
      const where=[id,origin,variant,(i+1)+'/'+total].join(' · ')
      const stage=document.querySelector('.visual-area')
      const event=document.querySelector('.now-event span')?.textContent
      const counter=document.querySelector('.step-position')?.textContent
      const selected=document.querySelector('[data-testid=events] .selected')
      if(!stage?.innerText.trim()||!document.querySelector('.inspector .var-table')||
         document.querySelector('.error-notice,.session-alert')||/(^|[^\w])(NaN|undefined|Infinity)(?=\W|$)/.test(stage.innerText))
        throw new Error('可视化或变量面板异常 '+where)
      if(!event||Number(slider.value)!==i||Number(counter?.split('/')[0])!==i+1||
         selected?.getAttribute('title')!==event||selected.parentElement.children[i]!==selected)
        throw new Error('时间轴、当前事件和选中日志不同步 '+where)
      if(stage.offsetHeight<50||stage.offsetWidth<50||document.body.scrollWidth>innerWidth+2)
        throw new Error('可用显示范围异常 '+where)
    }
    return total
  },{id,origin,variant})
  assert.ok(Number.isInteger(frames)&&frames>0)
  return {id,origin,variant,frames}
}

export async function scanPlayback({page,ids,catalog,manifest,open,waitFor,by,button,tested}) {
  const paths=[]
  const count=async(id,origin,variant='default')=>{
    paths.push(await inspectTimeline(page,id,origin,variant))
  }
  const presets=manifest.records.filter(item=>item.id==='pool').map(r=>r.key.slice('pool-'.length))
  assert.equal(presets.length,5)
  const previous=page.viewportSize()
  await page.setViewportSize({width:1050,height:690})
  for(const id of ids){
    await open(id)
    await by('panel-state').click()
    const simulated=catalog.simulation.includes(id)
    for(const origin of (simulated?['model']:['cloud','model'])){
      if(origin==='model'&&!simulated){
        await by('mode-simulation').click()
        await waitFor(id,'model')
      }
      if(id==='pool'){
        for(const preset of presets){
          await by('presets').selectOption(preset)
          await waitFor(id,origin)
          await count(id,origin,preset)
        }
        await by('presets').selectOption('burst')
        await waitFor(id,origin)
      }else if(id==='aqs'&&origin==='model'){
        for(const [label,variant] of [['独占','exclusive'],['共享','shared']]){
          await button(label).click()
          await count(id,origin,variant)
        }
      }else await count(id,origin)
    }
    if(!simulated){
      await by('mode-replay').click()
      await waitFor(id)
    }
    tested.push(id)
  }
  await page.setViewportSize(previous)
  const measured=paths.filter(item=>item.origin==='cloud')
  const models=paths.filter(item=>item.origin==='model')
  assert.equal(measured.length,manifest.records.length)
  assert.equal(models.length,ids.length+presets.length-1+1)
  for(const record of manifest.records) {
    const item=measured.find(p=>p.id===record.id && (p.id!=='pool'||record.key==='pool-'+p.variant))
    assert.equal(item?.frames,record.eventCount,'录制文件与可见帧数量不符 '+record.key)
  }
  const total=items=>items.reduce((n,p)=>n+p.frames,0)
  return {recorded:total(measured),modeled:total(models),paths}
}
