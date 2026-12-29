import {importSources} from './sources'
import {assertFileSize,MAX_SOURCE_FILE_BYTES} from './importLimits'
// Worker runs only JSON decoding and declarative static preflight. It never
// executes source-provided code nor calls the network.
self.onmessage=(event:MessageEvent<{data:ArrayBuffer}>)=>{
  try {
    assertFileSize(event.data.data.byteLength,MAX_SOURCE_FILE_BYTES,'书源文件')
    const text=new TextDecoder('utf-8',{fatal:true}).decode(event.data.data)
    self.postMessage({ok:true,result:importSources(text)})
  }catch(e){self.postMessage({ok:false,error:String(e instanceof Error?e.message:e)})}
}
