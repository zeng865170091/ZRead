import {evaluatePureScript,type ScriptInput} from './scriptSandbox'
self.onmessage=async(event:MessageEvent<{id:number;code:string;input:ScriptInput}>)=>{
  const {id,code,input}=event.data
  try{self.postMessage({id,ok:true,value:await evaluatePureScript(code,input)})}
  catch(e){self.postMessage({id,ok:false,error:e instanceof Error?e.message:String(e)})}
}
