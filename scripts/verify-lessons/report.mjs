const groups = {
  pool: '线程池', aqs: 'AQS 专项', concurrency: '并发', jvm: 'JVM', collections: '集合',
}
const kinds = {
  pool: '执行器事件',
  aqs: 'AQS 子类观测',
  bytecode: '编译＋推演', 'stack-frame': '编译＋推演', locals: '编译＋推演',
  'operand-stack': '编译＋推演', 'method-call': '编译＋推演',
  'jvm-stack': 'StackWalker',
  'gc-roots': '埋点＋引用通知',
  'object-layout': 'JOL 测量与估算',
  reordering: '有界采样',
  starvation: '限时观察',
  g1: 'G1 与 JFR',
  jit: '编译监控与 JFR',
}
const clean = text => String(text).replaceAll('|', '\\|').replaceAll('\n', ' ')
const sum = (rows, key) => rows.reduce((total, row) => total + row[key], 0)
const percentage = (part, total) => (part * 100 / total).toFixed(1).replace(/\.0$/, '') + '%'
const link = (label, url) => '[' + clean(label) + '](' + url + ')'
const code = value => '`' + value + '`'

function refLink(ref) {
  const label = ref.file ? ref.file.split('/').at(-1) + ' L' + ref.line
    : ref.anchor.replace('jvms-', 'JVMS §').replace('jls-', 'JLS §')
  return link(label, ref.url)
}

export function report({ rows, compiled, environments, manifest }) {
  const recorded = rows.filter(row => row.recordCount > 0)
  const asModel = rows.filter(row => !row.recordCount)
  const java = rows.filter(row => row.ref.zipKey)
  const cpp = rows.filter(row => row.ref.file && !row.ref.zipKey)
  const specs = rows.filter(row => !row.ref.file)
  const events = sum(rows, 'eventCount')
  const tools = sum(rows, 'toolCount')
  const lines = [
    '# JavaLab 实验覆盖与核验依据',
    '',
    '本表由 ' + code('node scripts/verify-lessons.mjs --write') + ' 根据课件、' +
      link('录制清单', 'recordings/index.json') + ' 和 ' + link('官方来源核验凭据', 'scripts/verify-lessons/references.json') +
      ' 生成。统计的是专题和教学材料，不能用来推断 Java 或 TypeScript 的分支覆盖率。',
    '',
    '## 本轮结果',
    '',
    '- ' + rows.length + ' 个专题均有 Java 源码、步骤、结论、问答和误区讲解。' + recorded.length +
      ' 个专题有子 JVM 录制数据，占 ' + percentage(recorded.length, rows.length) + '。其余 ' + asModel.length +
      ' 个专题只作教学模拟，分别是' + asModel.map(row => row.title).join('、') + '。',
    '- 在 JDK ' + code(compiled.version) + ' 上编译 ' + compiled.count + ' 份示例，包含 ' + rows.length +
      ' 份默认源码、5 套线程池参数和 12 个集合实验各两组边界参数。检查使用 JavaCompiler、' +
      code('--release 21') + ' 和 ' + code('-proc:none') + '，仅编译界面示例，不加载或运行生成的类。',
    '- ' + [...environments].join('、') + ' 于 ' + code(manifest.startedAt) + ' 开始录制。已校验 ' +
      sum(rows, 'recordCount') + ' 份文件的 SHA-256、环境信息和 ' + events + ' 个事件。其中 ' + (events - tools) +
      ' 个事件定位到带讲解的代码行，' + tools + ' 个编译、反汇编、索引或 JFR 事件属于整个程序，行号为 0。',
    '- 模拟共 ' + sum(rows, 'modelCount') + ' 步，均有代码行定位。线程池计入 5 套预设，AQS 计入独占和共享两条演示路径。' +
      '交互中由用户额外创建的路径不计入固定步骤数。',
    '- ' + java.length + ' 个 Java 源码引用同时匹配了 JDK 的 ' + code('lib/src.zip') + '。' +
      cpp.length + ' 个 HotSpot C++ 锚点和 ' + specs.length +
      ' 个官方规范锚点按已核验的来源记录检查。源码位置固定使用 OpenJDK ' + code('jdk-21+35') +
      '，补丁版可能移动同一声明，表中另列本次编译环境对应行。',
    '',
    '## 阅读方法',
    '',
    '每行的录制数是文件份数，事件数包含完整的采样与工具事件。模拟列与录制列独立计数。讲解列统计默认示例里有注释的非空代码行，忽略仅有括号、逗号或分号的行。问答和误区按条计数。',
    '',
    '字节码、栈帧、局部变量、操作数栈、方法调用与返回这五项使用真实编译和反汇编，指令单步是有限的教学推演。' +
      'AQS 节点图是对同步器观测的教学表达。GC Roots 图由示例埋点构建。线程饥饿及重排序使用有界实验，不保证观测到任何特定调度结果。',
    '',
  ]

  for (const [group, label] of Object.entries(groups)) {
    const part = rows.filter(row => row.group === group)
    if (!part.length) continue
    lines.push('## ' + label + '（' + part.length + '）', '',
      '| 专题 | 观测方式 | 录制 | 事件 | 模拟 | 讲解 | 问答 / 误区 | JDK 21 依据 | 运行时行 |',
      '| --- | --- | ---: | ---: | ---: | ---: | ---: | --- | ---: |')
    for (const row of part) {
      const kind = row.recordCount === 0 ? '仅教学模拟' : (kinds[row.id] ?? (group === 'collections' ? '集合快照' : '子 JVM 观测'))
      const files = row.recordCount === 0 ? '—'
        : link(row.recordCount, 'recordings/' + (row.id === 'pool' ? 'index' : row.id) + '.json')
      const title = clean(row.title) + ' ' + code(row.id)
      lines.push('| ' + [title, kind, files, row.recordCount ? row.eventCount : '—', row.modelCount, row.explained,
        row.questions + ' / ' + row.pitfalls, refLink(row.ref), row.runtimeLine ?? '—'].join(' | ') + ' |')
    }
    lines.push('')
  }

  lines.push('## 复核', '',
    '在云端检出同一提交后使用 Node.js 24 和带源码的 JDK 21。先执行 ' + code('npm ci') + ' 与 ' +
      code('./gradlew :worker:installDist') + '。Windows 使用 ' + code('gradlew.bat') + '。',
    '',
    '- ' + code('node scripts/verify-lessons.mjs') + ' 默认离线核验。它也会核对每个目录 ID 与实际课件、模拟模式和录制清单的对应关系。',
    '- ' + code('node scripts/verify-lessons.mjs --group collections') + ' 或 ' +
      code('node scripts/verify-lessons.mjs --id hashmap-tree') + ' 可以只检查一部分。',
    '- ' + code('node scripts/verify-lessons.mjs --online') +
      ' 访问固定的 OpenJDK 21 GA 原文件及 Oracle Java SE 21 规范，核对原文摘要、源码行和章节锚点。CI 无需联网执行这一步。',
    '- ' + code('node scripts/verify-lessons.mjs --check') +
      ' 逐字比对本表，适用于相同 JDK 补丁版本和同一批录制文件。更换录制批次后使用 ' +
      code('--write') + ' 更新本表。核验不会替代对教学结论和跨平台行为的人工审阅。', '')
  return lines.join('\n')
}
