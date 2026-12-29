import {parseBackup,MAX_BACKUP_BYTES} from './backup'
import {assertFileSize} from './importLimits'
self.onmessage=(event:MessageEvent<{data:ArrayBuffer}>)=>{
  try{
    assertFileSize(event.data.data.byteLength,MAX_BACKUP_BYTES,'备份文件')
    const state=parseBackup(new TextDecoder('utf-8',{fatal:true}).decode(event.data.data))
    self.postMessage({ok:true,state})
  }catch(e){self.postMessage({ok:false,error:e instanceof Error?e.message:String(e)})}
}
