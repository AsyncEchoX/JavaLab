import {notices} from './notices.mjs'
import {access,cp,readFile,stat} from 'node:fs/promises'
import {resolve,join,basename} from 'node:path'
import assert from 'node:assert/strict'
const source=process.env.JAVALAB_WINDOWS_JDK??process.env.JAVA_HOME
assert.ok(source,'请将 JAVA_HOME 指向 Windows x64 JDK 21')
const release=await readFile(join(source,'release'),'utf8')
assert.match(release,/JAVA_VERSION="21[."]/)
assert.match(release,/OS_NAME="Windows"/i)
assert.match(release,/OS_ARCH="(amd64|x86_64|x64)"/)
const dest=resolve('runtime')
const expected=['bin/java.exe','bin/java.dll','bin/jli.dll','bin/javac.exe','bin/javap.exe','bin/jcmd.exe','bin/jfr.exe','bin/server/jvm.dll','lib/modules','lib/src.zip','lib/ct.sym','legal/java.base/LICENSE']
for (const rel of expected) await access(join(source,rel))
try {
  const info=await stat(dest)
  if (info.isDirectory()) throw new Error('runtime 已存在。请在干净的构建目录中打包，防止混入旧版 JDK。')
} catch(error){if(error.code!=='ENOENT')throw error}
await cp(source,dest,{recursive:true,dereference:true,filter:path=>!['jmods','demo','man'].includes(basename(path))})
for (const rel of expected) await access(join(dest,rel))
await notices(join(dest,'JavaLab-Third-Party-Notices.txt'))
console.log('Windows x64 运行环境已校验，包含编译、诊断工具和离线源码。')
