/*
 * SPDX-License-Identifier: GPL-3.0-only
 * Declarative adaptation of Legado AnalyzeUrl.kt and
 * AnalyzeUrlNetworkOptions.kt, revision 948e54093a5efb169d466313f975dbab7b075d56.
 * Deliberately does not run JS, authorize identities, access local networks,
 * or bypass a website's access restrictions.
 */
import JSON5 from 'json5'
import iconv from 'iconv-lite'

export interface RequestOptions { method:'GET'|'POST'; headers:Record<string,string>; body?:string }
export interface RequestPlan { url:string; options:RequestOptions }
const allowedHeaders=new Set(['accept','accept-language','user-agent','referer','content-type'])
const allowedOptions=new Set(['method','charset','headers','body','webView'])
const sensitive=/^(?:password|passwd|token|access_token|authorization|cookie|secret|api[-_]?key|session(?:id)?)$/i
const maxBody=64*1024
const plain=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v)
function object(value:unknown,label:string):Record<string,unknown>{
  if(typeof value==='string'){
    if(!value.trim())return {}
    try{const parsed:unknown=JSON5.parse(value);if(!plain(parsed))throw new Error();return parsed}
    catch{throw new Error(label+' 不是声明式 JSON 对象')}
  }
  if(value===undefined||value===null)return {}
  if(!plain(value))throw new Error(label+' 必须是对象')
  return value
}
export function sameOriginUrl(base:string,input:string):string{
  const b=new URL(base),u=new URL(input,b)
  if(!['http:','https:'].includes(u.protocol)||u.username||u.password||u.origin!==b.origin)throw new Error('仅允许同源 HTTP/HTTPS 地址')
  if([...u.searchParams.keys()].some(k=>sensitive.test(k)))throw new Error('请求地址包含凭据或密钥字段')
  u.hash='';return u.href
}
function normalizeCharset(input:unknown):'utf8'|'gbk'|'gb18030'{
  if(input===undefined||input===null||input==='')return 'utf8'
  if(typeof input!=='string')throw new Error('字符编码必须是字符串')
  const value=input.trim().toLowerCase().replace(/[_-]/g,'')
  if(value==='utf8')return 'utf8'
  if(value==='gbk'||value==='gb2312'||value==='cp936')return 'gbk'
  if(value==='gb18030')return 'gb18030'
  throw new Error('暂不支持查询字符编码 '+input)
}
export function encodeQueryKeyword(keyword:string,charset:'utf8'|'gbk'|'gb18030'):string{
  if(charset==='utf8')return encodeURIComponent(keyword)
  const bytes=iconv.encode(keyword,charset)
  if(iconv.decode(bytes,charset)!==keyword)throw new Error('搜索关键字不能无损转换为 '+charset)
  return [...bytes].map(b=>
    (b>=65&&b<=90)||(b>=97&&b<=122)||(b>=48&&b<=57)||[45,46,95,126].includes(b)
      ?String.fromCharCode(b):'%'+b.toString(16).toUpperCase().padStart(2,'0')
  ).join('')
}
function safeHeaderValue(name:string,value:unknown,origin:string):string{
  if(typeof value!=='string'||value.length>2048||!/^[\x20-\x7E]+$/.test(value)||/@js:|<\s*\/?\s*js\b|\{\{/i.test(value))throw new Error('无效或动态请求头 '+name)
  if(name==='referer')return sameOriginUrl(origin,value)
  if(name==='content-type'&&!/^(application\/x-www-form-urlencoded|application\/json|text\/plain)(\s*;\s*charset=[\w-]+)?$/i.test(value))throw new Error('不支持的 Content-Type')
  return value
}
export function safeHeaders(raw:unknown,origin:string):Record<string,string>{
  if(raw===null||raw===undefined||raw==='null'||raw==='')return {}
  const headers=object(raw,'请求头'),output:Record<string,string>={}
  if(Object.keys(headers).length>8)throw new Error('请求头数量过多')
  for(const [key,value] of Object.entries(headers)){
    const name=key.trim().toLowerCase()
    if(!allowedHeaders.has(name))throw new Error('禁止请求头 '+key)
    output[name]=safeHeaderValue(name,value,origin)
  }
  return output
}
function substitute(value:string,keyword:string,page:number,encoded:boolean,charset:'utf8'|'gbk'|'gb18030'):string{
  if(/<\s*\/?\s*js\b|@js:|@get:|@put:/i.test(value))throw new Error('暂不执行 URL 或请求体脚本')
  const output=value.replace(/\{\{key\}\}/g,()=>encoded?encodeQueryKeyword(keyword,charset):keyword).replace(/\{\{\s*page\s*(?:([+-])\s*(\d{1,3})\s*)?\}\}/g,(_m,op:string|undefined,n:string|undefined)=>String(page+(op==='-'?-1:1)*Number(n??0)))
  if(/\{\{|\}\}/.test(output))throw new Error('暂不支持其他动态 URL/请求体模板')
  return output
}
function safeJsonBody(value:unknown,keyword:string,page:number,depth=0):unknown{
  if(depth>12)throw new Error('JSON 请求体嵌套过深')
  if(typeof value==='string')return substitute(value,keyword,page,false,'utf8')
  if(Array.isArray(value))return value.map(v=>safeJsonBody(v,keyword,page,depth+1))
  if(plain(value)){
    const out:Record<string,unknown>=Object.create(null) as Record<string,unknown>
    for(const [k,v] of Object.entries(value)){
      if(sensitive.test(k)||['__proto__','constructor','prototype'].includes(k)||/\{\{/.test(k))throw new Error('不支持凭据或动态 JSON 请求体字段')
      out[k]=safeJsonBody(v,keyword,page,depth+1)
    }
    return out
  }
  if(value===null||typeof value==='number'||typeof value==='boolean')return value
  throw new Error('不支持的 JSON 请求体类型')
}
export function compileSearchRequest(base:string,template:string,keyword:string,page=1,sourceHeader?:unknown):RequestPlan{
  let raw=template.trim()
  const at=raw.search(/,\s*\{/)
  const options=at<0?{}:object(raw.slice(at+1),'URL 参数')
  if(at>=0)raw=raw.slice(0,at).trim()
  for(const [key,value] of Object.entries(options)){
    if(!allowedOptions.has(key))throw new Error('暂不支持 URL 参数 '+key)
    if(key==='webView'&&!(value===false||value==='false'||value===0))throw new Error('暂不支持动态 WebView')
  }
  if(!raw||/<|>/.test(raw)||/\{|\}/.test(raw.replace(/\{\{(?:key|\s*page\s*(?:[+-]\s*\d{1,3}\s*)?)\}\}/g,'')))throw new Error('搜索 URL 必须是声明式模板')
  if(!Number.isInteger(page)||page<1||page>100)throw new Error('页码超出范围')
  const charset=normalizeCharset(options.charset)
  const url=sameOriginUrl(base,substitute(raw,keyword,page,true,charset))
  const method=String(options.method??'GET').toUpperCase()
  if(method!=='GET'&&method!=='POST')throw new Error('仅支持 GET/POST')
  const headers={...safeHeaders(sourceHeader,base),...safeHeaders(options.headers,base)}
  const request:RequestOptions={method,headers}
  if(method==='GET'){
    if(options.body!==undefined&&options.body!=='')throw new Error('GET 请求不能包含正文')
    return {url,options:request}
  }
  if(!Object.hasOwn(options,'body'))throw new Error('POST 搜索必须声明请求体')
  if(!headers['content-type'])headers['content-type']=plain(options.body)||Array.isArray(options.body)?'application/json':'application/x-www-form-urlencoded'
  const contentType=headers['content-type'].toLowerCase()
  let body:string
  if(!contentType.startsWith('application/json')&&!contentType.startsWith('application/x-www-form-urlencoded'))throw new Error('POST 仅支持表单或 JSON 正文')
  if(contentType.startsWith('application/json')){
    if(charset!=='utf8')throw new Error('JSON 请求体只支持 UTF-8')
    let value:unknown=options.body
    if(typeof value==='string'){try{value=JSON5.parse(value)}catch{throw new Error('JSON 请求体格式不正确')}}
    body=JSON.stringify(safeJsonBody(value,keyword,page))
  }else{
    if(typeof options.body!=='string')throw new Error('表单或文本请求体必须为字符串')
    body=substitute(options.body,keyword,page,contentType.startsWith('application/x-www-form-urlencoded'),charset)
    if(contentType.startsWith('application/x-www-form-urlencoded')&&[...new URLSearchParams(body).keys()].some(k=>sensitive.test(k)))throw new Error('请求体包含凭据字段')
    if(charset!=='utf8'&&[...body].some(c=>c.charCodeAt(0)>127))throw new Error('非 UTF-8 请求体必须已百分号编码')
  }
  if(new TextEncoder().encode(body).length>maxBody)throw new Error('POST 请求体超过 64 KiB')
  request.body=body
  return {url,options:request}
}
export function sourceGetOptions(origin:string,rawHeader:unknown):RequestOptions{
  return {method:'GET',headers:safeHeaders(rawHeader,origin)}
}

/** Resource links may declare a static per-URL GET/POST plan. They cannot
 * interpolate search keywords, execute code, or change the original origin. */
export function compileResourceRequest(base:string,reference:string,sourceHeader?:unknown):RequestPlan{
  const baseUrl=base.split(/,\s*\{/)[0]!
  if(/\{\{|@js:|<\s*\/?\s*js\b/i.test(reference))throw new Error('详情/目录/正文只接受已解析的静态请求')
  if(reference.length>12000)throw new Error('资源请求地址及参数超过上限')
  return compileSearchRequest(baseUrl,reference,'',1,sourceHeader)
}
export function normalizeResourceReference(base:string,input:string):string{
  if(!/,\s*\{/.test(input)){
    if(input.length>12000||/\{\{|@js:|<\s*\/?\s*js\b/i.test(input))throw new Error('资源地址含动态规则或超长')
    const url=sameOriginUrl(base.split(/,\s*\{/)[0]!,input)
    if(url.length>12000)throw new Error('资源地址超过上限')
    return url
  }
  const plan=compileResourceRequest(base,input)
  // Plain links keep the old identity. Explicit plans retain a canonical
  // representation so POST bodies with the same endpoint cannot mix cache.
  const headers=Object.fromEntries(Object.entries(plan.options.headers).sort(([a],[b])=>a.localeCompare(b)))
  const result=plan.url+','+JSON.stringify({...plan.options,headers})
  if(result.length>12000)throw new Error('资源请求地址及参数超过上限')
  return result
}
