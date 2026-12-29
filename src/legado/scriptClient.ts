import type {PureValue,ScriptInput} from './scriptSandbox'
let worker:Worker|undefined,id=0
let queue:Promise<unknown>=Promise.resolve()
function run(code:string,input:ScriptInput):Promise<PureValue>{
  return new Promise((resolve,reject)=>{
    try{worker??=new Worker(new URL('./script.worker.ts',import.meta.url),{type:'module'})}
    catch(e){reject(e);return}
    const current=worker,request=++id
    const close=()=>{current.terminate();if(worker===current)worker=undefined}
    const timer=setTimeout(()=>{close();reject(new Error('沙箱线程超时，已终止'))},3500)
    current.onmessage=event=>{
      if(event.data.id!==request)return
      clearTimeout(timer)
      if(event.data.ok)resolve(event.data.value as PureValue)
      else reject(new Error(event.data.error))
    }
    current.onerror=()=>{clearTimeout(timer);close();reject(new Error('沙箱线程异常，已终止'))}
    current.onmessageerror=()=>{clearTimeout(timer);close();reject(new Error('沙箱结果读取失败'))}
    try{current.postMessage({id:request,code,input})}
    catch(e){clearTimeout(timer);close();reject(e)}
  })
}
/** One bounded worker; each call gets a brand-new isolated guest context.
 * The host watchdog can kill WebAssembly even if an interpreter bug hangs. */
export function runScript(code:string,input:ScriptInput):Promise<PureValue>{
  const next=queue.then(()=>run(code,input),()=>run(code,input))
  queue=next.then(()=>undefined,()=>undefined)
  return next
}
