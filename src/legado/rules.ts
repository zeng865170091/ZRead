/*
 * SPDX-License-Identifier: GPL-3.0-only
 * Portions translated and adapted for ZRead from LegadoTeam/legado:
 * RuleAnalyzer.kt, AnalyzeByJSoup.kt (GKF, 2018-01-25),
 * AnalyzeByXPath.kt, AnalyzeByJSonPath.kt and AnalyzeRule.kt.
 * Upstream revision 948e54093a5efb169d466313f975dbab7b075d56.
 * This TypeScript port changes the runtime, bounds, and supported grammar.
 * Original copyright and GPL terms remain with the upstream contributors.
 */
import { JSONPath } from 'jsonpath-plus'
import { RE2JS } from 're2js'

type Data = null | boolean | number | string | Data[] | { [key: string]: Data }
export type Context = { kind: 'dom'; node: Document | Element } | { kind: 'json'; value: Data } | { kind: 'text'; value: string }
type Mode = 'auto' | 'css' | 'xpath' | 'json'
type Purpose = 'list' | 'value'
const MAX_RULE = 8192, MAX_RESULTS = 5000
const ops = ['&&','||','%%'] as const
type Op = typeof ops[number]
const attrs = new Set(['text','textNodes','ownText','html','all','href','src','content','title','value','alt'])
const unsupported = /<\s*\/?\s*js\b|@js:|@put:|@get:|@regex:|\{\{/i
const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const fromJson = (value: unknown): Context => ({ kind:'json', value:value as Data })
const fromText = (value: string): Context => ({ kind:'text', value })
const fromDom = (node: Document|Element): Context => ({kind:'dom',node})
export function assertDeclarative(rule:string) {
  if (rule.length > MAX_RULE) throw new Error('规则超过长度限制')
  if (unsupported.test(rule)) throw new Error('暂不执行脚本、变量模板或正则提取规则')
}

// RuleAnalyzer.splitRule: select the first top-level delimiter, then split only
// that delimiter. Bracket/parenthesis filters and quoted text are not split.
// Iterative implementation avoids recursive tokenizer stack growth.
export function splitRule(rule:string,separators:readonly string[]):{parts:string[];operator:string} {
  let quote='',escaped=false,operator='',start=0
  const stack:string[]=[];const parts:string[]=[]
  for(let i=0;i<rule.length;i++){
    const c=rule[i]!
    if(escaped){escaped=false;continue}
    if(c==='\\'){escaped=true;continue}
    if(quote){if(c===quote)quote='';continue}
    if(c==='"'||c==="'"){quote=c;continue}
    if(c==='['||c==='('||c==='{'){stack.push(c==='['?']':c==='('?')':'}');continue}
    if(c===']'||c===')'||c==='}'){
      if(stack.pop()!==c)throw new Error('规则括号未平衡')
      continue
    }
    if(stack.length)continue
    const sep=(operator?[operator]:separators).find(s=>rule.startsWith(s,i))
    if(sep){operator ||= sep;parts.push(rule.slice(start,i));i+=sep.length-1;start=i+1}
  }
  if(stack.length||quote)throw new Error('规则引号或括号未平衡')
  parts.push(rule.slice(start))
  return {parts,operator}
}

// Directly adapted from the result-combination loops of AnalyzeByJSoup,
// AnalyzeByXPath, AnalyzeByJSonPath. Fallback is lazy; interleave length is
// determined by the first nonempty result, exactly as in the cited implementation.
export function combine<T>(parts:string[],operator:Op| '',run:(part:string)=>T[]):T[]{
  const results:T[][]=[]
  for(const part of parts){const next=run(part);if(next.length){results.push(next);if(operator==='||')break}}
  if(operator==='%%'&&results.length){
    const merged:T[]=[]
    for(let i=0;i<results[0]!.length;i++)for(const row of results)if(i<row.length)merged.push(row[i]!)
    return merged.slice(0,MAX_RESULTS)
  }
  return results.flat().slice(0,MAX_RESULTS)
}

export function parseResponse(body:string):Context{
  const trimmed=body.trimStart()
  if(trimmed.startsWith('{')||trimmed.startsWith('[')){
    try{return fromJson(JSON.parse(body))}catch{/* ordinary HTML/text fallback */}
  }
  return fromDom(new DOMParser().parseFromString(body,'text/html'))
}
function isElement(node:Node):node is Element{return node.nodeType===1}
function getText(el:Element):string{
  const copy=el.cloneNode(true) as Element
  copy.querySelectorAll('script,style,noscript,iframe,object,embed,template').forEach(x=>x.remove())
  copy.querySelectorAll('br').forEach(x=>x.replaceWith('\n'))
  copy.querySelectorAll('p,div,li,section,h1,h2,h3').forEach(x=>x.append('\n'))
  return (copy.textContent??'').replace(/\u00a0/g,' ').replace(/\n[ \t]+/g,'\n').replace(/\n{3,}/g,'\n\n').trim()
}
function asStrings(ctx:Context):string[]{
  if(ctx.kind==='text')return [ctx.value]
  if(ctx.kind==='dom')return [isElement(ctx.node)?getText(ctx.node):getText(ctx.node.documentElement)]
  if(Array.isArray(ctx.value))return ctx.value.flatMap(x=>asStrings(fromJson(x)))
  if(ctx.value===null)return []
  return [typeof ctx.value==='object'?JSON.stringify(ctx.value):String(ctx.value)]
}

// AnalyzeByJSoup.ElementsSingle: children/class/tag/id/text/default CSS,
// legacy .index and !index lists, bracket index/range sets. Index ranges are
// inclusive; exclusion filters the result list, never mutates the DOM.
function indexSelection(list:Element[],spec:string,exclude:boolean):Element[]{
  const n=list.length,selected=new Set<number>()
  const relative=(n0:number)=>n0<0?n+n0:n0
  const add=(v:number)=>{if(Number.isSafeInteger(v)&&v>=0&&v<n)selected.add(v)}
  const groups=spec.split(',');if(groups.length>100)throw new Error('索引数量过多')
  for(const raw of groups){
    const token=raw.trim()
    if(!token.includes(':')){if(!/^-?\d+$/.test(token))throw new Error('无效索引');add(relative(Number(token)));continue}
    const [l,r,stepText,...extra]=token.split(':')
    if(extra.length||!/^(-?\d+)?$/.test(l??'')||!/^(-?\d+)?$/.test(r??'')||!/^(-?\d+)?$/.test(stepText??''))throw new Error('无效范围')
    if(!n)continue
    let start=l?relative(Number(l)):0,end=r?relative(Number(r)):n-1,step=stepText?Number(stepText):1
    if((start<0&&end<0)||(start>=n&&end>=n))continue
    start=Math.max(0,Math.min(n-1,start));end=Math.max(0,Math.min(n-1,end))
    if(!Number.isSafeInteger(step)||step===0)step=1
    if(step<0)step=-step<n?step+n:1
    if(step<=0)step=1
    for(let i=start;start<=end?i<=end:i>=end;i+=start<=end?step:-step)add(i)
  }
  return exclude?list.filter((_,i)=>!selected.has(i)):[...selected].map(i=>list[i]!)
}
function selector(root:Document|Element,rule:string,mode:Mode):Element[]{
  let expr=rule.trim();let spec='',exclude=false
  if(mode!=='css'){
    const bracket=expr.match(/^(.*)\[(!?)([-\d,: ]+)\]$/)
    const legacy=expr.match(/^(.*?)([.!])(-?\d+(?::-?\d+)*)$/)
    if(bracket){expr=bracket[1]!;exclude=bracket[2]==='!';spec=bracket[3]!}
    else if(legacy){expr=legacy[1]!;exclude=legacy[2]==='!';spec=legacy[3]!.replace(/:/g,',')}
  }
  let found:Element[]
  if(!expr||expr==='children')found=[...root.children]
  else if(mode!=='css'&&expr.startsWith('class.')){
    const name=expr.slice(6);found=[...root.getElementsByClassName(name)]
    if(isElement(root)&&root.classList.contains(name))found.unshift(root)
  }else if(mode!=='css'&&expr.startsWith('tag.')){
    const tag=expr.slice(4);found=[...root.getElementsByTagName(tag)]
    if(isElement(root)&&root.tagName.toLowerCase()===tag.toLowerCase())found.unshift(root)
  }else if(mode!=='css'&&expr.startsWith('id.')){
    const id=expr.slice(3);found=[...root.querySelectorAll('[id]')].filter(e=>e.id===id)
    if(isElement(root)&&root.id===id)found.unshift(root)
  }else if(mode!=='css'&&expr.startsWith('text.')){
    const term=expr.slice(5);const matches=(e:Element)=>ownText(e).includes(term)
    found=[...root.querySelectorAll('*')].filter(matches)
    if(isElement(root)&&matches(root))found.unshift(root)
  }else{
    found=[...root.querySelectorAll(expr)]
    if(isElement(root)&&root.matches(expr))found.unshift(root)
  }
  return (spec?indexSelection(found,spec,exclude):found).slice(0,MAX_RESULTS)
}
function ownText(el:Element):string{return [...el.childNodes].filter(n=>n.nodeType===3).map(n=>n.textContent??'').join(' ').trim()}
function domField(ctx:Context,field:string):Context[]{
  if(ctx.kind!=='dom')return []
  const node=isElement(ctx.node)?ctx.node:ctx.node.documentElement
  let value:string
  if(field==='text')value=getText(node)
  else if(field==='ownText')value=ownText(node)
  else if(field==='textNodes')value=[...node.childNodes].filter(n=>n.nodeType===3).map(n=>(n.textContent??'').trim()).filter(Boolean).join('\n')
  // The reader always renders plain text; unlike the Android HTML path,
  // remote markup is not injected into the privileged application webview.
  else if(field==='html'||field==='all')value=getText(node)
  else value=node.getAttribute(field)??''
  return value.trim()?[fromText(value)]:[]
}
function domChain(ctx:Context,rule:string,mode:Mode,purpose:Purpose):Context[]{
  if(ctx.kind!=='dom')return []
  const cleaned=rule.trim().replace(/^@+/,'')
  const parts=splitRule(cleaned,['@']).parts
  let field=''
  if(purpose==='value'){
    const tail=parts[parts.length-1]!
    if(parts.length>1||attrs.has(tail)||(rule.startsWith('@')&&!rule.startsWith('@css:'))){field=parts.pop()!}
    else field='text'
  }
  let nodes:Context[]=[ctx]
  for(const part of parts.filter(Boolean))nodes=nodes.flatMap(x=>x.kind==='dom'?selector(x.node,part,mode).map(fromDom):[]).slice(0,MAX_RESULTS)
  return purpose==='list'?nodes:nodes.flatMap(x=>domField(x,field))
}
function xpath(ctx:Context,rule:string):Context[]{
  if(ctx.kind!=='dom')return []
  const root=ctx.node,doc=root.nodeType===9?root as Document:root.ownerDocument!
  const path=isElement(root)&&rule.startsWith('//')?'.'+rule:rule
  const result=doc.evaluate(path,root,null,XPathResult.ANY_TYPE,null)
  switch(result.resultType){
    case XPathResult.STRING_TYPE:return [fromText(result.stringValue)]
    case XPathResult.NUMBER_TYPE:return [fromText(String(result.numberValue))]
    case XPathResult.BOOLEAN_TYPE:return [fromText(String(result.booleanValue))]
    default:{
      const out:Context[]=[]
      for(let n=result.iterateNext();n&&out.length<MAX_RESULTS;n=result.iterateNext()){
        out.push(isElement(n)?fromDom(n):fromText(n.nodeValue??n.textContent??''))
      }
      return out
    }
  }
}
// JSONPath filter subset: own-property access, scalar comparisons only.
// No code evaluator, prototype traversal, regular expressions or function calls.
type Scalar=null|boolean|number|string
function parseFilterExpression(expression:string):{keys:string[];op:string;expected:Scalar}{
  const m=expression.trim().match(/^@((?:\.[\p{L}_][\p{L}\p{N}_-]*)+)[ \t]*(===|!==|==|!=|>=|<=|>|<)[ \t]*(.+)$/u)
  if(!m)throw new Error('暂不支持该 JSONPath 过滤表达式')
  const keys=m[1]!.slice(1).split('.')
  if(keys.length>12||keys.some(k=>['__proto__','constructor','prototype'].includes(k)))throw new Error('JSONPath 过滤字段无效')
  let expected:unknown
  try{expected=JSON.parse(m[3]!)}catch{
    const quoted=m[3]!.match(/^'([^'\\]*)'$/)
    if(!quoted)throw new Error('JSONPath 仅支持标量常量比较')
    expected=quoted[1]
  }
  if(expected!==null&&!['number','boolean','string'].includes(typeof expected))throw new Error('JSONPath 仅支持标量常量比较')
  if(typeof expected==='number'&&!Number.isFinite(expected))throw new Error('JSONPath 数值无效')
  return{keys,op:m[2]!,expected:expected as Scalar}
}
function filterMatches(value:unknown,filter:ReturnType<typeof parseFilterExpression>):boolean{
  let actual=value
  for(const key of filter.keys){
    if(!isObject(actual)||!Object.hasOwn(actual,key))return false
    actual=actual[key]
  }
  const {op,expected}=filter
  if(op==='=='||op==='===')return actual===expected
  if(op==='!='||op==='!==')return (actual===null||['string','number','boolean'].includes(typeof actual))&&actual!==expected
  if(typeof actual!=='number'||typeof expected!=='number')return false
  return op==='>'?actual>expected:op==='<'?actual<expected:op==='>='?actual>=expected:actual<=expected
}
function filterPlan(path:string){
  const at=path.indexOf('[?(')
  if(at<0){
    if(/\[\s*\?|\[\s*\(/.test(path))throw new Error('暂不支持 JSONPath 脚本过滤')
    return undefined
  }
  // Permit exactly one bounded filter, with a non-executable JSONPath suffix.
  // Respect quoted constants while locating the closing token.
  let end=-1,quote='',escaped=false
  for(let i=at+3;i<path.length;i++){
    const c=path[i]!
    if(escaped){escaped=false;continue}
    if(c==='\\'){escaped=true;continue}
    if(quote){if(c===quote)quote='';continue}
    if(c==='"'||c==="'"){quote=c;continue}
    if(c===')'&&path[i+1]===']'){end=i;break}
  }
  if(end<0)throw new Error('JSONPath 过滤括号未闭合')
  const prefix=path.slice(0,at),suffix=path.slice(end+2)
  if(!prefix.startsWith('$')||/\[\s*[?(]/.test(prefix+suffix))throw new Error('暂不支持多级或脚本 JSONPath 过滤')
  return {prefix,filter:parseFilterExpression(path.slice(at+3,end)),suffix}
}
function jsonpath(ctx:Context,rule:string):Context[]{
  if(ctx.kind!=='json')return []
  let path=rule.trim()
  if(!path.startsWith('$')){
    if(/^[\p{L}\p{N}_-]+$/u.test(path))path='$['+JSON.stringify(path)+']'
    else if(path.startsWith('.'))path='$'+path
    else throw new Error('不支持的 JSONPath 字段')
  }
  const plan=filterPlan(path)
  const evaluate=(p:string,json:unknown):unknown[]=>JSONPath({path:p,json:json as any,eval:false,wrap:true}) as unknown[]
  if(!plan)return evaluate(path,ctx.value).slice(0,MAX_RESULTS).map(fromJson)
  const rows=evaluate(plan.prefix,ctx.value)
  const output:unknown[]=[]
  let checked=0
  for(const row of rows){
    // An explicit filter operates on array elements or object members.
    const candidates=Array.isArray(row)?row:isObject(row)?Object.values(row):[]
    for(const candidate of candidates){
      if(++checked>20000)throw new Error('JSONPath 过滤候选数量超过上限')
      if(filterMatches(candidate,plan.filter)){
        if(plan.suffix)output.push(...evaluate('$'+plan.suffix,candidate).slice(0,MAX_RESULTS-output.length))
        else output.push(candidate)
        if(output.length>=MAX_RESULTS)return output.slice(0,MAX_RESULTS).map(fromJson)
      }
    }
  }
  return output.map(fromJson)
}
function pickMode(ctx:Context,part:string,mode:Mode):{body:string,mode:Mode}{
  const match=part.match(/^@(css|xpath|json):/i)
  if(match)return{body:part.slice(match[0].length),mode:match[1]!.toLowerCase() as Mode}
  if(mode!=='auto')return{body:part,mode}
  if(part.startsWith('$')||ctx.kind==='json')return{body:part,mode:'json'}
  if(part.startsWith('/')||part.startsWith('./')||part.startsWith('(.//')||part.startsWith('(//'))return{body:part,mode:'xpath'}
  return{body:part,mode:'auto'}
}
function evalSelector(ctx:Context,rule:string,purpose:Purpose,mode:Mode='auto',depth=0):Context[]{
  if(depth>20)throw new Error('规则嵌套过深')
  const picked=pickMode(ctx,rule.trim(),mode)
  const split=splitRule(picked.body,ops)
  if(split.operator)return combine(split.parts,split.operator as Op,p=>evalSelector(ctx,p,purpose,picked.mode,depth+1))
  if(picked.mode==='json')return jsonpath(ctx,picked.body)
  if(picked.mode==='xpath')return xpath(ctx,picked.body)
  return domChain(ctx,picked.body,picked.mode,purpose)
}
// AnalyzeRule's ##regex##replacement and ##match##replacement### suffix.
// RE2JS uses a linear-time engine; unsupported Java regexes fail explicitly.
function replacementRule(rule:string):{base:string,pattern:string,replacement:string,first:boolean}{
  const fields=rule.split('##')
  if(fields.length===1)return{base:rule,pattern:'',replacement:'',first:false}
  let replacement=fields[2]??'',first=false
  if(fields.length===4&&fields[3]==='#')first=true
  else if(fields.length===3&&replacement.endsWith('#')){replacement=replacement.slice(0,-1);first=true}
  else if(fields.length>3)throw new Error('暂不支持多段净化规则')
  return{base:fields[0]!,pattern:fields[1]!,replacement,first}
}
// Java Pattern accepts a backslash before a non-ASCII literal such as （.
// RE2 rejects that redundant escape; preserve double backslashes and remove
// only the redundant escape, without replacing unsupported lookarounds.
function javaPattern(pattern:string):string{
  let out=''
  for(let i=0;i<pattern.length;i++){
    const c=pattern[i]!
    if(c==='\\'&&i+1<pattern.length){
      const next=pattern[++i]!
      out+=(next.charCodeAt(0)>127?'':'\\')+next
    }else out+=c
  }
  return out
}
function transform(text:string,rule:ReturnType<typeof replacementRule>):string{
  if(!rule.pattern)return text
  if(rule.pattern.length>2048)throw new Error('正则规则超过长度限制')
  const re=RE2JS.compile(javaPattern(rule.pattern))
  if(rule.first){
    const match=re.matcher(text)
    return match.find()?re.matcher(match.group(0)??'').replaceFirst(rule.replacement,true):''
  }
  return re.matcher(text).replaceAll(rule.replacement,true)
}
export function inspectRule(rule:string,purpose:Purpose):void{
  assertDeclarative(rule)
  const parts=replacementRule(rule)
  if(parts.pattern)RE2JS.compile(javaPattern(parts.pattern))
  if(!parts.base&&purpose==='list')throw new Error('空列表规则')
  if(parts.pattern&&purpose==='list')throw new Error('暂不支持列表正则替换')
  // Syntax preflight only, actual rule evaluation uses the real response kind.
  if(parts.base)splitRule(parts.base,ops)
  if(/(?:^|@json:)\$.*\[\s*(?:\?|\()/i.test(parts.base)){
    const scan=splitRule(parts.base,ops);for(const part of scan.parts)filterPlan(part.trim().replace(/^@json:/i,''))
  }
}
export function listRule(ctx:Context,rule:string):Context[]{
  inspectRule(rule,'list')
  const out=evalSelector(ctx,rule,'list')
  return out.flatMap(x=>x.kind==='json'&&Array.isArray(x.value)?x.value.map(fromJson):[x]).slice(0,MAX_RESULTS)
}
export function valueRule(ctx:Context,rule:string):string{
  if(!rule)return ''
  inspectRule(rule,'value')
  const r=replacementRule(rule)
  return (r.base?evalSelector(ctx,r.base,'value').flatMap(asStrings):asStrings(ctx))
    .map(t=>transform(t,r)).filter(s=>s.trim()).join('\n').trim()
}
export function cleanText(text:string,rule:string):string{
  if(!rule)return text
  const parsed=replacementRule(rule.startsWith('##')?rule:'##'+rule)
  assertDeclarative(rule)
  return transform(text,parsed).trim()
}

