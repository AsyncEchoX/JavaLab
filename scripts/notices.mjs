import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

const packages = {
  react: ['LICENSE'], 'react-dom': ['LICENSE'], scheduler: ['LICENSE'], 'lucide-react': ['LICENSE'],
  'monaco-editor': ['LICENSE','ThirdPartyNotices.txt'], '@vscode/diff': ['LICENSE'],
  marked: ['LICENSE.md'], dompurify: ['LICENSE','LICENSE-MPL'], echarts: ['LICENSE','NOTICE','licenses/LICENSE-d3'],
  zrender: ['LICENSE'], tslib: ['LICENSE.txt','CopyrightNotice.txt'], fflate: ['LICENSE']
}

export async function notices(file) {
  const entries = ['JavaLab · 前端组件许可与版权声明']
  for (const [pkg,files] of Object.entries(packages)) {
    const base=join('node_modules',pkg)
    const {version}=JSON.parse(await readFile(join(base,'package.json'),'utf8'))
    for (const relative of files) {
      entries.push('===== '+pkg+' '+version+' / '+relative+' =====',await readFile(join(base,relative),'utf8'))
    }
  }
  await writeFile(file,entries.join('\n\n')+'\n')
}
