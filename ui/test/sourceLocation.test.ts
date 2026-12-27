import {describe,it,expect} from 'vitest'
import {sourceLocation} from '../src/models/sourceLocation'
import signatures from '../../scripts/verify-lessons/references.json'
const aqs='java/util/concurrent/locks/AbstractQueuedSynchronizer.java'
const method='public final void await() throws InterruptedException {'
const ga='acquire(node, savedState, false, false, false, 0L);'
const patch='reacquire(node, savedState);'
describe('OpenJDK 21 GA 与随附补丁版对照',()=>{
  it('AQS 每个演示操作都在 GA 版本有核验后的源码签名',()=>{
    const rows:Record<string,string>=signatures.files['src/java.base/share/classes/java/util/concurrent/locks/AbstractQueuedSynchronizer.java'].lines
    for(const line of [554,568,670,707,709,717,741,754,822,1058,1145,1506,1559,1689,1718])expect(rows[line]).toBeTruthy()
    expect(rows[1718]).toBe(ga)
  })
  it('仅在可中断 await 内定位重新获取，补丁版本明确标明差异',()=>{
    const code=(s:string)=>[ga,patch,method,'int savedState = enableWait(node);',s,'}','public final long awaitNanos(long nanosTimeout) {',ga].join('\n')
    expect(sourceLocation(aqs,1718,code(ga))).toEqual({line:5})
    expect(sourceLocation(aqs,1718,code(patch))).toMatchObject({line:5,difference:expect.stringContaining('reacquire')})
    expect(sourceLocation(aqs,1718,code(''))).toEqual({line:0})
    expect(sourceLocation(aqs,1718,patch)).toEqual({line:0})
  })
})
