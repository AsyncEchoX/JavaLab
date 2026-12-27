import {access,cp,mkdtemp,mkdir,readFile,writeFile} from 'node:fs/promises'
import {spawnSync} from 'node:child_process'
import {join} from 'node:path'
import {createHash} from 'node:crypto'
import assert from 'node:assert/strict'
import {windowsPaths} from '../desktop/windows-paths.cjs'

assert.equal(process.platform,'win32')
const root=await mkdtemp(join(process.env.RUNNER_TEMP,'JavaLab 中文目录-'))
const jdk=join(root,'便携版','resources','runtime')
await cp(process.env.JAVA_HOME,jdk,{recursive:true,dereference:true})
const java=join(jdk,'bin','java.exe')
const dll=join(jdk,'bin','java.dll')
await access(java)
await access(dll)
const digest=async path=>createHash('sha256').update(await readFile(path)).digest('hex')
const before=await digest(dll)
const test=(exe,args=['--version'])=>spawnSync(exe,args,{encoding:'utf8',timeout:15000,windowsHide:true})
const original=test(java)
const paths=windowsPaths()
const mapped=paths.map(jdk)
assert.match(mapped,/^[\x20-\x7e]+$/)
assert.equal(await digest(join(mapped,'bin','java.dll')),before)
const checked=test(join(mapped,'bin','java.exe'))
assert.equal(checked.status,0,checked.stderr)
assert.match(checked.stdout,/21\./)
const javap=test(join(mapped,'bin','javap.exe'),['-version'])
assert.equal(javap.status,0,javap.stderr)
assert.match(javap.stdout,/21\./)
paths.close()
await assert.rejects(access(mapped),{code:'ENOENT'})
assert.equal(await digest(dll),before)
const evidence={
  originalExit:original.status,originalError:original.stderr.slice(0,500),
  compatibleExit:checked.status,java:checked.stdout.trim(),javap:javap.stdout.trim(),
  javaDllSha256:before,temporaryLinkRemoved:true
}
console.log(JSON.stringify(evidence,null,2))
await mkdir('artifacts',{recursive:true})
await writeFile('artifacts/windows-paths.json',JSON.stringify(evidence,null,2)+'\n')
