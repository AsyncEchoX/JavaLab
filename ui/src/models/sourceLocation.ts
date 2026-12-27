import signatures from '../../../scripts/verify-lessons/references.json'

const files:Record<string,{lines:Record<string,string>}>=signatures.files
const aqs='java/util/concurrent/locks/AbstractQueuedSynchronizer.java'
export function sourceLocation(path:string,gaLine:number,source:string) {
  const anchors=files['src/java.base/share/classes/'+path]?.lines
  const signature=anchors?.[gaLine]
  if (!signature) return {line:0}
  const rows=source.split('\n').map(row=>row.split('//')[0].trim())
  if (path===aqs&&gaLine===1718) {
    // Several Condition methods contain the same expression. Stay in the interruptible await().
    const start=rows.findIndex(row=>row===anchors[1689])
    if(start<0)return {line:0}
    for(let i=start+1;i<rows.length;i++) {
      if(rows[i].startsWith('public final '))break
      if(rows[i]===signature)return {line:i+1}
      if(rows[i]==='reacquire(node, savedState);')return {
        line:i+1,
        difference:'21 GA 在 await() 中直接调用 acquire。随附补丁版把重新获取封装在 reacquire 中。'
      }
    }
    return {line:0}
  }
  const candidates=rows.flatMap((row,i)=>row===signature?[i+1]:[])
  return {line:candidates.sort((a,b)=>Math.abs(a-gaLine)-Math.abs(b-gaLine))[0]??0}
}
