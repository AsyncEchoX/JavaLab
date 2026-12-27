'use strict'
const {mkdtempSync,symlinkSync,unlinkSync,rmdirSync,realpathSync,existsSync}=require('node:fs')
const {tmpdir}=require('node:os')
const {join,resolve}=require('node:path')

// JDK 21's Windows libjli calls GetModuleFileNameA and LoadLibraryA. On machines
// whose ANSI code page cannot represent the installation directory, an intact
// java.dll can become unreachable. Use a process-private, ASCII junction so that
// libjli, the classpath wildcard and JVM -D paths resolve the same files.
const plain=s=>/^[\x20-\x7e]+$/.test(s)&&s.length<150&&!s.includes(';')

function windowsPaths(extraBases=[]) {
  const aliases=new Map()
  let folder
  function temporaryFolder(){
    const bases=[tmpdir(),...extraBases,process.env.LOCALAPPDATA,process.env.TEMP,process.env.TMP]
    if (process.env.SystemRoot) bases.push(join(process.env.SystemRoot,'Temp'))
    for(const base of new Set(bases.filter(Boolean))){
      if(!plain(base)||!existsSync(base))continue
      try{return mkdtempSync(join(base,'JavaLab-'))}catch{/* Continue to another writable temp directory. */}
    }
    throw new Error('JDK 21 需要可写的短临时目录。请检查 Windows TEMP 或 TMP 的路径与权限。')
  }
  function map(path){
    path=resolve(path)
    if(process.platform!=='win32'||plain(path))return path
    if(aliases.has(path))return aliases.get(path)
    folder??=temporaryFolder()
    const alias=join(folder,'dir-'+aliases.size)
    symlinkSync(path,alias,'junction')
    aliases.set(path,alias)
    if(realpathSync.native(path)!==realpathSync.native(alias))throw new Error('JDK 临时路径校验失败')
    return alias
  }
  function close(){
    // Never walk through a junction. Remove only the exact links we created.
    for(const alias of aliases.values()){
      try{unlinkSync(alias)}catch{try{rmdirSync(alias)}catch{}}
    }
    aliases.clear()
    if(folder){try{rmdirSync(folder)}catch{}}
    folder=undefined
  }
  return {map,close}
}
module.exports={windowsPaths}
