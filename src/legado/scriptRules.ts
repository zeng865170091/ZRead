import {inspectRule,listRule,valueRule,type Context} from './rules'
import type {PureValue,ScriptInput} from './scriptSandbox'
export const hasScript=(rule:string)=>/@js:|<\s*js\b/i.test(rule)
const forbiddenHost=/\b(?:java\s*\.|Packages\s*\.|Java\s*\.|importClass\s*\(|importPackage\s*\(|getVariable\s*\(|putVariable\s*\(|login\s*\()/i
export function splitPureScript(rule:string):{prefix:string;code:string}|undefined{
  const at=rule.search(/@js:|<\s*js\s*>/i)
  if(at<0)return undefined
  const prefix=rule.slice(0,at).trim(),tail=rule.slice(at)
  let code:string
  if(/^@js:/i.test(tail))code=tail.slice(4).trim()
  else{
    const match=tail.match(/^<\s*js\s*>([\s\S]*)<\s*\/\s*js\s*>\s*$/i)
    if(!match)throw new Error('仅支持单个尾部 JS 规则')
    code=match[1]!.trim()
  }
  if(!code||code.length>16384||hasScript(code)||/<\s*\/\s*js\s*>/i.test(code))throw new Error('脚本为空、过长或多段 JS 未支持')
  if(forbiddenHost.test(code))throw new Error('暂不支持 Java/宿主接口、登录或变量存储')
  return {prefix,code}
}
export function inspectScriptRule(rule:string,purpose:'list'|'value',allow:boolean){
  if(!hasScript(rule)){inspectRule(rule,purpose);return}
  if(!allow)throw new Error('含 JS：需要在此书源显式允许纯脚本沙箱')
  const script=splitPureScript(rule);if(!script)throw new Error('无法识别 JS 规则')
  if(script.prefix)inspectRule(script.prefix,purpose)
}
export interface ScriptScope extends Omit<ScriptInput,'result'> {allow:boolean;remaining:number;remainingMs:number;active?:()=>boolean}
export function scriptScope(allow:boolean,vars:Partial<Pick<ScriptScope,'key'|'page'|'baseUrl'|'active'>>={}):ScriptScope{
  return {allow,remaining:1024,remainingMs:15000,...vars}
}
async function run(scope:ScriptScope,code:string,result:PureValue):Promise<PureValue>{
  if(!scope.allow)throw new Error('书源未明确启用 JS 沙箱')
  if(scope.active&&!scope.active())throw new Error('脚本操作已取消')
  if(scope.remaining--<=0||scope.remainingMs<=0)throw new Error('本次规则脚本执行数量或总耗时超限')
  const start=performance.now()
  try{
    const {runScript}=await import('./scriptClient')
    return await runScript(code,{result,key:scope.key,page:scope.page,baseUrl:scope.baseUrl})
  }finally{scope.remainingMs-=performance.now()-start}
}
function data(ctx:Context):PureValue{
  if(ctx.kind==='json')return ctx.value
  if(ctx.kind==='text')return ctx.value
  return ctx.node.nodeType===9?(ctx.node as Document).documentElement.outerHTML:(ctx.node as Element).outerHTML
}
function valueString(value:PureValue):string{
  if(value===null)return ''
  if(Array.isArray(value))return value.map(valueString).filter(Boolean).join('\n')
  return typeof value==='object'?JSON.stringify(value):String(value)
}
export async function valueRuleAsync(ctx:Context,rule:string,scope:ScriptScope):Promise<string>{
  if(!hasScript(rule))return valueRule(ctx,rule)
  inspectScriptRule(rule,'value',scope.allow)
  const js=splitPureScript(rule)!
  return valueString(await run(scope,js.code,js.prefix?valueRule(ctx,js.prefix):data(ctx))).trim()
}
export async function listRuleAsync(ctx:Context,rule:string,scope:ScriptScope):Promise<Context[]>{
  if(!hasScript(rule))return listRule(ctx,rule)
  inspectScriptRule(rule,'list',scope.allow)
  const js=splitPureScript(rule)!
  const value=await run(scope,js.code,js.prefix?listRule(ctx,js.prefix).map(data):data(ctx))
  return (Array.isArray(value)?value:value===null?[]:[value]).slice(0,5000).map(v=>({kind:'json',value:v}))
}
export async function scriptUrl(rule:string,scope:ScriptScope):Promise<string>{
  if(!hasScript(rule))return rule
  if(!scope.allow)throw new Error('搜索 URL 包含未启用的 JS')
  const js=splitPureScript(rule);if(!js)throw new Error('无法识别 URL JS')
  const result=await run(scope,js.code,js.prefix)
  if(typeof result!=='string'||!result.trim())throw new Error('URL JS 必须返回非空声明式字符串')
  return result.trim()
}
