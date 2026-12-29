import {newQuickJSWASMModuleFromVariant,type QuickJSHandle,type QuickJSContext,type QuickJSWASMModule} from 'quickjs-emscripten-core'
import variant from '@jitl/quickjs-wasmfile-release-sync'
export type PureValue=null|boolean|number|string|PureValue[]|{[key:string]:PureValue}
export interface ScriptInput {result:PureValue;key?:string;page?:number;baseUrl?:string}
export const MAX_SCRIPT_CODE=16384,MAX_SCRIPT_INPUT=2*1024*1024,MAX_SCRIPT_OUTPUT=2*1024*1024
let engine:Promise<QuickJSWASMModule>|undefined
const utf8=(s:string)=>new TextEncoder().encode(s).length
function getValue(ctx:QuickJSContext,result:ReturnType<QuickJSContext['evalCode']>,message:string):QuickJSHandle{
  if(result.error){result.error.dispose();throw new Error(message)}
  return result.value
}
/** No host functions, network/file/DOM/Java bridges, module loader, jobs,
 * credentials or host eval are registered in this isolated QuickJS runtime. */
export async function evaluatePureScript(code:string,input:ScriptInput,timeoutMs=150):Promise<PureValue>{
  if(!code.trim()||code.length>MAX_SCRIPT_CODE)throw new Error('沙箱脚本为空或超长')
  const serialized=JSON.stringify(input)
  if(utf8(serialized)>MAX_SCRIPT_INPUT)throw new Error('沙箱脚本输入超过 2 MiB')
  const wasm=await(engine??=newQuickJSWASMModuleFromVariant(variant))
  const runtime=wasm.newRuntime()
  runtime.setMemoryLimit(24*1024*1024)
  runtime.setMaxStackSize(256*1024)
  const deadline=performance.now()+Math.min(250,Math.max(20,timeoutMs))
  runtime.setInterruptHandler(()=>performance.now()>deadline)
  let ctx:QuickJSContext|undefined
  const handles:QuickJSHandle[]=[]
  try{
    ctx=runtime.newContext()
    const serializer=getValue(ctx,ctx.evalCode('(function(){const stringify=JSON.stringify, isArray=Array.isArray, getProto=Object.getPrototypeOf, proto=Object.prototype;return function(v){if(v===undefined)return "null";const out=stringify(v,function(k,x){if(typeof x==="function"||typeof x==="symbol"||typeof x==="bigint"||typeof x==="undefined")throw Error("not pure data");if(x&&typeof x==="object"&&!isArray(x)&&getProto(x)!==proto&&getProto(x)!==null)throw Error("not pure data");return x});if(typeof out!=="string"||out.length>2097152)throw Error("output limit");return out}})()'),'沙箱初始化失败')
    handles.push(serializer)
    const setup='var __zread_input=JSON.parse('+JSON.stringify(serialized)+');var result=__zread_input.result,key=__zread_input.key??"",page=__zread_input.page??1,baseUrl=__zread_input.baseUrl??"";delete globalThis.__zread_input;'
    handles.push(getValue(ctx,ctx.evalCode(setup,'input.js',{type:'global'}),'沙箱输入初始化失败'))
    const script=/^\s*return\b/.test(code)?'(function(){'+code+'\n})()':code
    const value=getValue(ctx,ctx.evalCode(script,'source.js',{type:'global'}),'沙箱脚本执行失败或超时（不支持宿主/Java 接口）')
    handles.push(value)
    const output=getValue(ctx,ctx.callFunction(serializer,ctx.undefined,value),'沙箱脚本结果不是有限 JSON 数据或超时')
    handles.push(output)
    if(ctx.typeof(output)!=='string')throw new Error('沙箱结果不是字符串化 JSON')
    const text=ctx.getString(output)
    if(utf8(text)>MAX_SCRIPT_OUTPUT)throw new Error('沙箱脚本输出超过 2 MiB')
    return JSON.parse(text) as PureValue
  }finally{
    for(const h of handles.reverse())h.dispose()
    ctx?.dispose();runtime.dispose()
  }
}
