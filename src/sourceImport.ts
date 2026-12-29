import {markRaw} from 'vue'
import type {Source} from './models'
import {MAX_SOURCE_FILE_BYTES,assertFileSize} from './importLimits'
export interface SourceImportResult {sources:Source[];rejected:number;duplicates:number}
export async function importSourceFile(file:File):Promise<SourceImportResult> {
  assertFileSize(file.size,MAX_SOURCE_FILE_BYTES,'书源文件')
  const data=await file.arrayBuffer()
  return new Promise((resolve,reject)=>{
    // Runs parsing and static checks off the renderer UI thread.
    const worker=new Worker(new URL('./sourceImport.worker.ts',import.meta.url),{type:'module'})
    const close=()=>{clearTimeout(timer);worker.terminate()}
    const timer=setTimeout(()=>{close();reject(new Error('书源解析耗时过长，请分批导入'))},60000)
    worker.onmessage=event=>{
      close()
      if(!event.data.ok){reject(new Error(event.data.error));return}
      const result=event.data.result as SourceImportResult
      // Preserve shallow, immutable raw source objects after structured cloning.
      result.sources=result.sources.map(s=>({...s,raw:markRaw(s.raw)}))
      resolve(result)
    }
    worker.onerror=()=>{close();reject(new Error('书源解析线程异常'))}
    worker.onmessageerror=()=>{close();reject(new Error('无法读取书源解析结果'))}
    worker.postMessage({data},[data])
  })
}
