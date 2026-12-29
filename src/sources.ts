import { markRaw } from 'vue'
import {MAX_SOURCE_RECORDS} from './importLimits'
import {compileSearchRequest,safeHeaders,compileResourceRequest,normalizeResourceReference,type RequestOptions,type RequestPlan} from './legado/requests'
export {compileSearchRequest} from './legado/requests'
import type { Book, Chapter, Source, SearchResult } from './models'
import { parseResponse, listRule, valueRule, cleanText, inspectRule, assertDeclarative, type Context } from './legado/rules'
type Dict = Record<string, unknown>
type FetchHtml = (origin: string, url: string,options?:RequestOptions) => Promise<string>
const obj = (v: unknown): Dict => {
  if (typeof v === 'string' && v.trimStart().startsWith('{')) {
    try { return obj(JSON.parse(v)) } catch { return {} }
  }
  return v && typeof v === 'object' && !Array.isArray(v) ? v as Dict : {}
}
const str = (v: unknown) => typeof v === 'string' ? v.trim() : ''
const ruleKeys = {
  ruleSearch: ['bookList', 'name', 'bookUrl'],
  ruleToc: ['chapterList', 'chapterName', 'chapterUrl'],
  ruleContent: ['content']
} as const
export function allowedUrl(base:string,input:string):string{
  return normalizeResourceReference(base,input)
}
export function compileSearchUrl(base:string,template:string,keyword:string,page=1):string{
  const plan=compileSearchRequest(base,template,keyword,page)
  if(plan.options.method!=='GET')throw new Error('使用请求计划处理 POST')
  return plan.url
}
export function inspectSource(raw: Dict): string[] {
  const problems: string[] = []
  if (raw.bookSourceType !== undefined && raw.bookSourceType !== 0 && raw.bookSourceType !== '0') problems.push('仅支持文本书源')
  for (const k of ['loginUrl', 'loginCheckJs', 'jsLib', 'loginUi']) if (raw[k] && raw[k] !== '{}' && raw[k] !== 'null') problems.push('暂不支持 ' + k)
  try { safeHeaders(raw.header,str(raw.bookSourceUrl)); compileSearchRequest(str(raw.bookSourceUrl),str(raw.searchUrl),'test',1,raw.header) }catch(e){problems.push('搜索 URL: '+String(e instanceof Error?e.message:e))}
  for (const [group, keys] of Object.entries(ruleKeys)) {
    const r = obj(raw[group]); for (const key of keys) if (!str(r[key])) problems.push(group + '.' + key + ' 缺失')
  }
  for(const [group,keys] of Object.entries({
    ruleSearch:['bookList','name','author','bookUrl'],
    ruleBookInfo:['init','name','author','tocUrl'],
    ruleToc:['chapterList','chapterName','chapterUrl','nextTocUrl'],
    ruleContent:['content','nextContentUrl']
  }))for(const key of keys){
    const value=str(obj(raw[group])[key])
    if(value){
      try {inspectRule(value,['bookList','chapterList','init'].includes(key)?'list':'value')}
      catch(e){problems.push(group+'.'+key+': '+String(e instanceof Error?e.message:e))}
    }
  }
  const cleanup=str(obj(raw.ruleContent).replaceRegex)
  if(cleanup){try{assertDeclarative(cleanup);cleanText('测试',cleanup)}catch(e){problems.push('ruleContent.replaceRegex: '+String(e instanceof Error?e.message:e))}}
  for(const [group,keys] of Object.entries({
    ruleToc:['preUpdateJs'],
    ruleContent:['webJs','sourceRegex','payAction']
  }))for(const key of keys)if(str(obj(raw[group])[key]))problems.push('暂不支持 '+group+'.'+key)
  return [...new Set(problems)]
}
export function importSources(text: string): { sources: Source[]; rejected: number; duplicates:number } {
  const parsed: unknown = JSON.parse(text)
  const rows: unknown[] = Array.isArray(parsed) ? parsed : [parsed]
  if (rows.length > MAX_SOURCE_RECORDS) throw new Error('每次最多导入 '+MAX_SOURCE_RECORDS+' 个书源')
  let rejected = 0,duplicates=0; const sources = new Map<string, Source>()
  for (const row of rows) {
    const raw = obj(row); const name = str(raw.bookSourceName); const address = str(raw.bookSourceUrl)
    let origin = ''
    try {
      const u = new URL(address)
      if (!['http:','https:'].includes(u.protocol) || u.username || u.password) throw new Error()
      origin = u.origin
    } catch { rejected++; continue }
    if (!name) { rejected++; continue }
    const problems = inspectSource(raw)
    if(sources.has(address))duplicates++
    sources.set(address, { id: address, name, group: str(raw.bookSourceGroup), origin, enabled: raw.enabled !== false && problems.length === 0, raw:markRaw(raw), problems })
  }
  return { sources: [...sources.values()], rejected, duplicates }
}
/** Recheck stored rules on upgrade without automatically enabling old disabled sources. */
export function recheckSource(source:Source):Source{
  const problems=inspectSource(source.raw)
  return {...source,raw:markRaw(source.raw),problems,enabled:source.enabled&&!problems.length}
}
const requireSupported = (source: Source) => { if (!source.enabled || source.problems.length) throw new Error('该书源未启用或规则不兼容') }
export async function searchSource(source: Source, keyword: string, fetch: FetchHtml): Promise<SearchResult[]> {
  requireSupported(source)
  return searchPage(source,compileSearchRequest(str(source.raw.bookSourceUrl),str(source.raw.searchUrl),keyword,1,source.raw.header),fetch)
}
async function searchPage(source:Source,plan:RequestPlan,fetch:FetchHtml):Promise<SearchResult[]>{
  const url=plan.url
  const d = parseResponse(await fetch(source.origin, url,plan.options)); const rule = obj(source.raw.ruleSearch)
  let rejected=0
  const results=listRule(d, str(rule.bookList)).slice(0,100).flatMap(el => {
    const title = valueRule(el, str(rule.name)); const link = valueRule(el, str(rule.bookUrl))
    if (!title || !link) return []
    try { return [{ sourceId: source.id, title, author: valueRule(el, str(rule.author)), url: allowedUrl(url, link) }] } catch { rejected++;return [] }
  })
  if(!results.length&&rejected)throw new Error('搜索结果地址未通过同源或 URL 参数检查')
  return results
}
export async function searchSourcePages(source:Source,keyword:string,fetch:FetchHtml,maxPages:number,active:()=>boolean=()=>true):Promise<{results:SearchResult[];warning?:string;pages:number}>{
  requireSupported(source)
  const results:SearchResult[]=[],seen=new Set<string>(),seenPlan=new Set<string>()
  let pages=0
  const limit=Math.min(3,Math.max(1,Number.isInteger(maxPages)?maxPages:1))
  for(let page=1;page<=limit&&active();page++){
    try{
      const plan=compileSearchRequest(str(source.raw.bookSourceUrl),str(source.raw.searchUrl),keyword,page,source.raw.header)
      const key=JSON.stringify(plan)
      if(seenPlan.has(key))break // no explicit pagination, do not refetch
      seenPlan.add(key)
      const found=await searchPage(source,plan,fetch)
      if(!active())break
      pages++
      let additions=0
      for(const result of found){
        if(seen.has(result.url))continue
        seen.add(result.url);results.push(result);additions++
      }
      if(!additions)break
    }catch(e){
      if(!results.length)throw e
      return {results,pages,warning:'第 '+page+' 页失败：'+String(e instanceof Error?e.message:e)}
    }
  }
  return {results,pages}
}
async function fetchResource(source:Source,ref:string,fetch:FetchHtml){
  const plan=compileResourceRequest(source.origin,ref,source.raw.header)
  return parseResponse(await fetch(source.origin,plan.url,plan.options))
}
export type OnlineStage='detail'|'toc'
export async function openOnlineBook(source: Source, result: SearchResult, fetch: FetchHtml,onStage?:(stage:OnlineStage,summary:string)=>void): Promise<Book> {
  requireSupported(source)
  let url = allowedUrl(source.origin, result.url)
  let d = await fetchResource(source,url,fetch)
  const info = obj(source.raw.ruleBookInfo)
  const init=str(info.init);let detail:Context=d
  if(init){
    const selected=listRule(d,init);if(!selected.length)throw new Error('书籍详情初始化规则未匹配')
    detail=selected[0]!
  }
  const title = valueRule(detail, str(info.name)) || result.title
  const author = valueRule(detail, str(info.author)) || result.author
  onStage?.('detail',title+(author?' · '+author:''))
  const toc = valueRule(detail, str(info.tocUrl))
  if (toc) { const next = allowedUrl(url, toc); if (next !== url) { url = next; d = await fetchResource(source,url,fetch) } }
  const rule = obj(source.raw.ruleToc); const dedup = new Set<string>(),visited=new Set<string>()
  const chapters: Chapter[] = []
  // Explicit single next link or a finite list of page links. Deduplicate a
  // page menu across pages, but reject an actual single-link loop.
  const queue:string[]=[]
  for(let page=0;page<16;page++){
    if(visited.has(url))throw new Error('目录分页出现循环')
    visited.add(url)
    for(const el of listRule(d,str(rule.chapterList))){
      const name=valueRule(el,str(rule.chapterName));const href=valueRule(el,str(rule.chapterUrl))
      if(!name||!href)continue
      try{
        const u=allowedUrl(url,href);if(dedup.has(u))continue;dedup.add(u)
        chapters.push({id:u,title:name,url:u})
      }catch{/* Reject cross-origin or malformed book URLs. */}
    }
    const next=valueRule(d,str(rule.nextTocUrl))
    const links=next.split('\n').map(s=>s.trim()).filter(Boolean)
    for(const link of links){
      const target=allowedUrl(url,link)
      if(visited.has(target)){
        if(links.length===1&&!queue.length)throw new Error('目录分页出现循环')
        continue
      }
      if(!queue.includes(target))queue.push(target)
    }
    if(!queue.length)break
    if(page===15||queue.length+visited.size>16)throw new Error('目录分页超过 16 页，尚未完整加载')
    url=queue.shift()!;d=await fetchResource(source,url,fetch)
  }
  if (!chapters.length) throw new Error('没有识别到章节，请核对目录规则')
  onStage?.('toc',chapters.length+' 章')
  return { id: crypto.randomUUID(), title, author, kind: 'online', sourceId: source.id, url: result.url, chapters, position: { chapterId: chapters[0]!.id, ratio: 0 } }
}
export async function loadChapter(source: Source, chapter: Chapter, fetch: FetchHtml, nextChapterUrl?:string,knownChapters?:readonly string[]): Promise<string> {
  requireSupported(source)
  const rule=obj(source.raw.ruleContent)
  const parts:string[]=[];const visited=new Set<string>()
  let url=allowedUrl(source.origin,chapter.url||'')
  const boundary=nextChapterUrl?allowedUrl(source.origin,nextChapterUrl):''
  const known=new Set((knownChapters??[]).map(ref=>allowedUrl(source.origin,ref)))
  const queue:string[]=[]
  let total=0
  for(let page=0;page<8;page++){
    if(visited.has(url))throw new Error('正文分页出现循环')
    visited.add(url)
    const d=await fetchResource(source,url,fetch)
    const content=valueRule(d,str(rule.content))
    if(!content)throw new Error('正文为空，请核对书源规则')
    total+=content.length;if(total>2*1024*1024)throw new Error('正文分页内容超过上限')
    parts.push(content)
    const next=valueRule(d,str(rule.nextContentUrl))
    if(!next&&!queue.length)break
    const links=next.split('\n').map(s=>s.trim()).filter(Boolean)
    if(links.length>1&&!knownChapters)throw new Error('缺少完整目录，无法安全判断多地址正文分页')
    for(const link of links){
      const target=allowedUrl(url,link)
      if(target===boundary)continue
      if(visited.has(target)){
        if(links.length===1&&!queue.length)throw new Error('正文分页出现循环')
        continue
      }
      if(known.has(target))throw new Error('正文分页指向其他已知章节，已阻止混章')
      if(!boundary)throw new Error('缺少下一章地址，无法确认正文分页边界')
      if(!queue.includes(target))queue.push(target)
    }
    if(!queue.length)break
    if(page===7||visited.size+queue.length>8)throw new Error('正文分页超过 8 页，尚未完整加载')
    url=queue.shift()!
  }
  const value=cleanText(parts.join('\n'),str(rule.replaceRegex))
  if(!value)throw new Error('净化后正文为空，请核对书源规则')
  return value
}
