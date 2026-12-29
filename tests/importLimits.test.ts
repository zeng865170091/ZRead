import {describe,it,expect} from 'vitest'
import {MAX_SOURCE_FILE_BYTES,MAX_TXT_FILE_BYTES,MAX_SOURCE_RECORDS,assertFileSize,ensureSnapshotCapacity,snapshotBytes} from '../src/importLimits'
describe('larger file and snapshot limits',()=>{
 it('allows both TXT and source imports past their old limits',()=>{
   expect(()=>assertFileSize(24*1024*1024,MAX_SOURCE_FILE_BYTES,'书源')).not.toThrow()
   expect(()=>assertFileSize(24*1024*1024,MAX_TXT_FILE_BYTES,'TXT')).not.toThrow()
   expect(MAX_SOURCE_RECORDS).toBeGreaterThanOrEqual(10000)
   expect(()=>assertFileSize(MAX_SOURCE_FILE_BYTES+1,MAX_SOURCE_FILE_BYTES,'书源')).toThrow()
 })
 it('measures UTF-8 bytes and rejects an oversized prospective snapshot',()=>{
   const item={name:'你好'}
   expect(snapshotBytes(item)).toBe(new TextEncoder().encode(JSON.stringify(item)).length)
   expect(()=>ensureSnapshotCapacity(item,10)).toThrow('本次文件未导入')
   expect(()=>ensureSnapshotCapacity(item,100)).not.toThrow()
 })
})
