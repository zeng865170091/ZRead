import {markRaw} from 'vue'
import {MAX_BACKUP_BYTES} from './backup'
import {assertFileSize} from './importLimits'
import type {State} from './models'
export async function readBackupFile(file:File):Promise<State>{
  assertFileSize(file.size,MAX_BACKUP_BYTES,'备份文件')
  const data=await file.arrayBuffer()
  return new Promise((resolve,reject)=>{
    const worker=new Worker(new URL('./backup.worker.ts',import.meta.url),{type:'module'})
    const finish=()=>{clearTimeout(timer);worker.terminate()}
    const timer=setTimeout(()=>{finish();reject(new Error('备份验证超时，请确认文件大小'))},60000)
    worker.onmessage=event=>{
      finish()
      if(!event.data.ok){reject(new Error(event.data.error));return}
      const state=event.data.state as State
      state.sources=state.sources.map(s=>({...s,raw:markRaw(s.raw)}));resolve(state)
    }
    worker.onerror=()=>{finish();reject(new Error('备份验证线程异常'))}
    worker.onmessageerror=()=>{finish();reject(new Error('无法读取备份验证结果'))}
    worker.postMessage({data},[data])
  })
}
export function downloadLocalJson(filename:string,value:unknown):void{
  const blob=new Blob([JSON.stringify(value)],{type:'application/json;charset=utf-8'})
  const url=URL.createObjectURL(blob)
  const anchor=document.createElement('a');anchor.href=url;anchor.download=filename
  document.body.appendChild(anchor);anchor.click();anchor.remove()
  setTimeout(()=>URL.revokeObjectURL(url),60000)
}
