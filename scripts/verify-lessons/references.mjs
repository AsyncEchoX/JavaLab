import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import * as http from 'node:http'
import { setTimeout as pause } from 'node:timers/promises'
import { unzipSync } from 'fflate'

const proofFile = new URL('./references.json', import.meta.url)
const tag = 'jdk-21+35'
const prefix = 'https://github.com/openjdk/jdk/blob/jdk-21%2B35/'
const raw = 'https://raw.githubusercontent.com/openjdk/jdk/jdk-21%2B35/'
const signature = line => line.split('//')[0].trim()
const empty = () => ({ schema: 1, tag, files: {}, specs: {} })

export function parseReference(lesson) {
  const { path, symbol, line } = lesson.reference
  const url = path.startsWith('https://') ? path : prefix + 'src/java.base/share/classes/' + path + '#L' + line
  const [page, anchor] = url.split('#')
  if (page.startsWith(prefix)) {
    const file = page.slice(prefix.length)
    assert.match(file, /^src\/(?:[\w.]+\/share\/classes|hotspot\/share)\/(?:[\w$]+\/)*[\w$]+\.(?:java|cpp|hpp)$/)
    assert.match(anchor ?? '', /^L[1-9]\d*$/)
    const zipKey = file.endsWith('.java') ? file.slice(4).replace('/share/classes/', '/') : null
    return { id: lesson.id, url, page: raw + file, file, zipKey, line: Number(anchor.slice(1)), symbol }
  }
  assert.match(page, /^https:\/\/docs\.oracle\.com\/javase\/specs\/(?:jls|jvms)\/se21\/html\/(?:jls|jvms)-\d+\.html$/)
  assert.match(anchor ?? '', /^(?:jls|jvms)-\d+[\w.-]*$/)
  return { id: lesson.id, url, page, anchor, symbol }
}

function checkSignature(ref, text) {
  assert.ok(text && !/^(?:\/\*|\*)/.test(text), ref.id + ' 没有指向源码声明，请核对 ' + ref.url)
  const words = ref.symbol.match(/[A-Za-z_$][A-Za-z0-9_$]+/g) ?? []
  assert.ok(words.some(word => text.includes(word)), ref.id + ' 引用的源码行与符号不符，' + text)
}

async function download(url) {
  for (let attempt = 1; attempt <= 4; attempt++) {
    const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(30_000) })
    if (response.ok) {
      const bytes = new Uint8Array(await response.arrayBuffer())
      return { text: new TextDecoder('utf-8', { fatal: true }).decode(bytes),
        sha256: createHash('sha256').update(bytes).digest('hex') }
    }
    await response.body?.cancel()
    if (attempt === 4 || ![429, 502, 503, 504].includes(response.status)) {
      throw new Error('HTTP ' + response.status + ' ' + url)
    }
    const delay = Number(response.headers.get('retry-after'))
    await pause(delay > 0 ? delay * 1000 : attempt * 800)
  }
}

// Only this explicit mode accesses the network. CI reads pinned receipts and the current JDK src.zip.
async function inspectOfficial(refs) {
  http.setGlobalProxyFromEnv?.()
  const proof = empty()
  const grouped = Map.groupBy(refs, ref => ref.page)
  const pending = [...grouped]
  async function next() {
    while (pending.length) {
      const [url, items] = pending.shift()
      const { text, sha256 } = await download(url)
      const file = items[0].file
      if (file) {
        const lines = text.split(/\r?\n/)
        const declarations = {}
        for (const ref of items) {
          assert.ok(ref.line <= lines.length, ref.url)
          const anchor = signature(lines[ref.line - 1])
          checkSignature(ref, anchor)
          declarations[ref.line] = anchor
        }
        proof.files[file] = { sha256, lines: declarations }
      } else {
        const anchors = [...new Set(items.map(ref => ref.anchor))].sort()
        for (const anchor of anchors) {
          assert.ok(text.includes('name="' + anchor + '"') || text.includes('id="' + anchor + '"'),
            '官方规范缺少锚点 ' + url + '#' + anchor)
        }
        proof.specs[url] = { sha256, anchors }
      }
    }
  }
  await Promise.all([next(), next(), next()])
  return proof
}

function subset(proof, refs) {
  const result = empty()
  assert.equal(proof.schema, 1)
  assert.equal(proof.tag, tag)
  for (const ref of refs) {
    if (ref.file) {
      const file = proof.files[ref.file]
      assert.ok(file, '未登记的 OpenJDK 源码 ' + ref.file)
      assert.match(file.sha256, /^[a-f0-9]{64}$/)
      checkSignature(ref, file.lines[ref.line])
      result.files[ref.file] ??= { sha256: file.sha256, lines: {} }
      result.files[ref.file].lines[ref.line] = file.lines[ref.line]
    } else {
      const page = proof.specs[ref.page]
      assert.ok(page?.anchors.includes(ref.anchor), '未核验的官方规范 ' + ref.url)
      assert.match(page.sha256, /^[a-f0-9]{64}$/)
      const info = result.specs[ref.page] ??= { sha256: page.sha256, anchors: [] }
      if (!info.anchors.includes(ref.anchor)) info.anchors.push(ref.anchor)
      info.anchors.sort()
    }
  }
  return result
}

export async function verifyReferences(lessons, { javaHome, online, refresh }) {
  const refs = lessons.map(parseReference)
  const aqs=lessons.find(l=>l.id==='aqs')
  const operations={
    554:'newState',568:'compareAndSetState',707:'tryAcquireShared',709:'tryAcquire',717:'head',
    741:'casTail',754:'park',822:'cancelAcquire',1058:'release',1145:'releaseShared',
    1506:'doSignal',1559:'enableWait',1689:'await',1718:'acquire'
  }
  const inspected=aqs?[...refs,...Object.entries(operations).map(([line,symbol])=>parseReference({
    id:'aqs-'+line,reference:{...aqs.reference,line:Number(line),symbol}
  }))]:refs
  const proof = refresh ? await inspectOfficial(inspected) : JSON.parse(readFileSync(proofFile, 'utf8'))
  const checked = subset(proof, inspected)
  if (online && !refresh) {
    assert.deepEqual(checked, await inspectOfficial(inspected), '官方源文件或规范发生变化，请人工核对后刷新凭据')
  }

  const archivePath = join(javaHome, 'lib', 'src.zip')
  assert.ok(existsSync(archivePath), '缺少 JDK 21 源码包 ' + archivePath)
  const wanted = new Set(refs.map(r => r.zipKey).filter(Boolean))
  const entries = unzipSync(new Uint8Array(readFileSync(archivePath)), { filter: f => wanted.has(f.name) })
  const runtime = new Map()
  for (const ref of refs.filter(r => r.zipKey)) {
    const bytes = entries[ref.zipKey]
    assert.ok(bytes, 'JDK 21 源码包缺少 ' + ref.zipKey)
    const expected = checked.files[ref.file].lines[ref.line]
    const lines = new TextDecoder('utf-8', { fatal: true }).decode(bytes).split(/\r?\n/)
    // Patch releases can move a declaration. Match the exact signature closest to the GA line.
    const positions = lines.flatMap((line, i) => signature(line) === expected ? [i + 1] : [])
    assert.ok(positions.length, ref.id + ' 在本次 JDK 中找不到声明 ' + expected)
    positions.sort((a, b) => Math.abs(a - ref.line) - Math.abs(b - ref.line))
    runtime.set(ref.id, positions[0])
  }
  if (refresh) {
    for (const section of ['files', 'specs']) {
      checked[section] = Object.fromEntries(Object.entries(checked[section]).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0))
    }
    writeFileSync(proofFile, JSON.stringify(checked, null, 2) + '\n')
  }
  return { runtime, refs, receipt: checked }
}
