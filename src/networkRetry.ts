import type {RequestOptions} from './legado/requests'
export type FailureCategory='timeout'|'network'|'http'|'rule'|'policy'|'other'
export const errorMessage=(e:unknown)=>e instanceof Error?e.message:String(e)
export function failureCategory(e:unknown):FailureCategory{
  const m=errorMessage(e)
  if(/超时|timeout|timed out/i.test(m))return 'timeout'
  if(/^(?:连接失败|读取响应失败|DNS 查询失败)/.test(m))return 'network'
  if(/^HTTP \d{3}/.test(m))return 'http'
  if(/同源|公网|凭据|禁止|脚本|权限|登录|重定向/.test(m))return 'policy'
  if(/规则|正文为空|没有识别|分页|JSONPath|XPath/i.test(m))return 'rule'
  return 'other'
}
export function mayRetry(e:unknown,method='GET'):boolean{
  if(method!=='GET')return false
  const m=errorMessage(e)
  return failureCategory(e)==='timeout'||failureCategory(e)==='network'||/^HTTP (408|502|503|504)\b/.test(m)
}
export async function withReadRetry<T>(run:()=>Promise<T>,options?:RequestOptions,active=()=>true,wait=(ms:number)=>new Promise<void>(resolve=>setTimeout(resolve,ms))):Promise<T>{
  if(!active())throw new Error('已取消')
  try{return await run()}catch(e){
    if(!active()||!mayRetry(e,options?.method??'GET'))throw e
    await wait(600)
    if(!active())throw new Error('已取消')
    return run()
  }
}
