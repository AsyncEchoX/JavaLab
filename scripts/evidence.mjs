import {readFile,readdir,writeFile} from 'node:fs/promises'
import {execFileSync} from 'node:child_process'
import {join} from 'node:path'
import {arch,platform,release} from 'node:os'
import assert from 'node:assert/strict'
import {java} from './backend.mjs'

export const json=async path=>JSON.parse(await readFile(path,'utf8'))

export async function javaEvidence() {
  const modules={}
  for (const module of ['server','worker']) {
    const dir=join(module,'build/test-results/test')
    const count={tests:0,skipped:0,failures:0,errors:0}
    for(const file of await readdir(dir)){
      if(!/^TEST-.*\.xml$/.test(file))continue
      const suite=(await readFile(join(dir,file),'utf8')).match(/<testsuite\s[^>]+>/)?.[0]
      assert.ok(suite,'JUnit summary missing in '+file)
      for(const name of Object.keys(count)){
        const raw=suite.match(new RegExp('\\b'+name+'="(\\d+)"'))?.[1]
        assert.ok(raw,'JUnit missing '+name)
        count[name]+=Number(raw)
      }
    }
    assert.ok(count.tests>0,module+' JUnit results missing')
    assert.equal(count.skipped+count.failures+count.errors,0,module+' JUnit tests incomplete')
    modules[module]=count.tests
  }
  return {...modules,os:platform(),osVersion:release(),arch:arch(),node:process.version,
    java:execFileSync(java,['--version'],{encoding:'utf8'}).split(/\r?\n/)[0],commit:execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim()}
}

async function linuxEvidence(){
  const javaTests=await javaEvidence()
  assert.equal(javaTests.os,'linux')
  const frontend=await json('artifacts/frontend.json')
  assert.equal(frontend.success,true)
  assert.ok(frontend.numTotalTests>0)
  assert.equal(frontend.numPassedTests,frontend.numTotalTests)
  const ui=await json('artifacts/browser-smoke.json')
  assert.equal(ui.status,'passed')
  assert.deepEqual(ui.problems,[])
  assert.deepEqual([...ui.tested].sort(),Object.values(await json('catalog.json')).flat().sort())
  for(const shot of ui.shots){
    const data=await readFile('artifacts/screenshots/'+shot+'.png')
    assert.equal(data.readUInt32BE(),0x89504e47)
  }
  const stressRuns=[]
  for(const dir of await readdir('.cache')) {
    if(!dir.startsWith('stress-'))continue
    try {stressRuns.push(await json('.cache/'+dir+'/summary.json'))}
    catch (error){if(error.code!=='ENOENT')throw error}
  }
  const stress=stressRuns.sort((a,b)=>b.startedAt.localeCompare(a.startedAt))[0]
  assert.ok(stress?.passed && stress.launches===stress.cleanups && stress.cleanups>0)
  const {results,...counts}=stress
  const manifest=await json('recordings/index.json')
  assert.equal(manifest.origin,'cloud')
  const events=manifest.records.reduce((n,r)=>n+r.eventCount,0)
  assert.equal(ui.playback.recorded,events)
  assert.ok(ui.playback.modeled>0)
  const evidence={...javaTests,frontend:frontend.numPassedTests,ui:ui.tested.length,screenshots:ui.shots.length,
    playbackPaths:ui.playback.paths.length,modelFrames:ui.playback.modeled,
    stress:{...counts,requests:results.length},recordings:manifest.records.length,events}
  await writeFile('artifacts/linux.json',JSON.stringify(evidence,null,2)+'\n')
  await writeFile('artifacts/stress.json',JSON.stringify(stress,null,2)+'\n')
  console.log(evidence)
}
if(process.argv[2]==='--linux')await linuxEvidence()
