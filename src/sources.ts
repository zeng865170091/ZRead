import { markRaw } from 'vue'
import {MAX_SOURCE_RECORDS} from './importLimits'
import type { Book, Chapter, Source, SearchResult } from './models'
import { parseResponse, listRule, valueRule, cleanText, inspectRule, assertDeclarative, type Context } from './legado/rules'
type Dict = Record<string, unknown>
type FetchHtml = (origin: string, url: string) => Promise<string>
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
export function allowedUrl(base: string, input: string): string {
  const b = new URL(base)
  const u = new URL(input, b)
  if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password || u.origin !== b.origin) {
    throw new Error('仅允许同源 HTTP/HTTPS 地址')
  }
  u.hash = ''; return u.href
}

// Adapt the declarative portion of the Legado URL-rule contract. No script,
// credentials, request headers, arbitrary POST bodies, browser or proxy access.
export function compileSearchUrl(base: string, template: string, keyword: string, page=1):string {
  let raw=template.trim()
  const optionsAt=raw.search(/,\s*\{/)
  if(optionsAt>=0){
    const options=obj(raw.slice(optionsAt+1))
    if(!Object.keys(options).length&&raw.slice(optionsAt+1).trim()!=='{}')throw new Error('URL 参数不是合法 JSON')
    for(const [k,v] of Object.entries(options)){
      if(k==='method'&&String(v).toUpperCase()==='GET')continue
      if(k==='charset'&&/^utf-?8$/i.test(String(v)))continue
      if(k==='webView'&&(v===false||v==='false'||v===0))continue
      throw new Error('暂不支持 URL 参数 '+k)
    }
    raw=raw.slice(0,optionsAt)
  }
  if(!raw||/<\/?js>|@js:|\{|\}|<|>/.test(raw.replace(/\{\{(?:key|page)\}\}/g,'')))throw new Error('搜索 URL 必须是 GET 模板')
  return allowedUrl(base,raw.replace(/\{\{key\}\}/g,encodeURIComponent(keyword)).replace(/\{\{page\}\}/g,String(page)))
}
export function inspectSource(raw: Dict): string[] {
  const problems: string[] = []
  if (raw.bookSourceType !== undefined && raw.bookSourceType !== 0 && raw.bookSourceType !== '0') problems.push('仅支持文本书源')
  for (const k of ['loginUrl', 'loginCheckJs', 'jsLib', 'header', 'loginUi']) if (raw[k] && raw[k] !== '{}' && raw[k] !== 'null') problems.push('暂不支持 ' + k)
  try { compileSearchUrl(str(raw.bookSourceUrl),str(raw.searchUrl),'test') }catch(e){problems.push('搜索 URL: '+String(e instanceof Error?e.message:e))}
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
  const url=compileSearchUrl(str(source.raw.bookSourceUrl),str(source.raw.searchUrl),keyword)
  const d = parseResponse(await fetch(source.origin, url)); const rule = obj(source.raw.ruleSearch)
  return listRule(d, str(rule.bookList)).slice(0, 100).flatMap(el => {
    const title = valueRule(el, str(rule.name)); const link = valueRule(el, str(rule.bookUrl))
    if (!title || !link) return []
    try { return [{ sourceId: source.id, title, author: valueRule(el, str(rule.author)), url: allowedUrl(url, link) }] } catch { return [] }
  })
}
export async function openOnlineBook(source: Source, result: SearchResult, fetch: FetchHtml): Promise<Book> {
  requireSupported(source)
  let url = allowedUrl(source.origin, result.url)
  let d = parseResponse(await fetch(source.origin, url))
  const info = obj(source.raw.ruleBookInfo)
  const init=str(info.init);let detail:Context=d
  if(init){
    const selected=listRule(d,init);if(!selected.length)throw new Error('书籍详情初始化规则未匹配')
    detail=selected[0]!
  }
  const title = valueRule(detail, str(info.name)) || result.title
  const author = valueRule(detail, str(info.author)) || result.author
  const toc = valueRule(detail, str(info.tocUrl))
  if (toc) { const next = allowedUrl(url, toc); if (next !== url) { url = next; d = parseResponse(await fetch(source.origin, url)) } }
  const rule = obj(source.raw.ruleToc); const dedup = new Set<string>(),visited=new Set<string>()
  const chapters: Chapter[] = []
  // Only follow explicit same-origin TOC pagination; no silent truncation if
  // the configured maximum is exceeded or the source loops.
  for(let page=0;page<8;page++){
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
    if(!next)break
    if(page===7)throw new Error('目录分页超过 8 页，尚未完整加载')
    url=allowedUrl(url,next);d=parseResponse(await fetch(source.origin,url))
  }
  if (!chapters.length) throw new Error('没有识别到章节，请核对目录规则')
  return { id: crypto.randomUUID(), title, author, kind: 'online', sourceId: source.id, url: result.url, chapters, position: { chapterId: chapters[0]!.id, ratio: 0 } }
}
export async function loadChapter(source: Source, chapter: Chapter, fetch: FetchHtml, nextChapterUrl?:string): Promise<string> {
  requireSupported(source)
  const rule=obj(source.raw.ruleContent)
  const parts:string[]=[];const visited=new Set<string>()
  let url=allowedUrl(source.origin,chapter.url||'')
  const boundary=nextChapterUrl?allowedUrl(source.origin,nextChapterUrl):''
  let total=0
  for(let page=0;page<8;page++){
    if(visited.has(url))throw new Error('正文分页出现循环')
    visited.add(url)
    const d=parseResponse(await fetch(source.origin,url))
    const content=valueRule(d,str(rule.content))
    if(!content)throw new Error('正文为空，请核对书源规则')
    total+=content.length;if(total>2*1024*1024)throw new Error('正文分页内容超过上限')
    parts.push(content)
    const next=valueRule(d,str(rule.nextContentUrl))
    if(!next)break
    if(next.includes('\n'))throw new Error('正文分页规则出现多个不同地址，暂不支持')
    const target=allowedUrl(url,next)
    if(target===boundary)break
    if(visited.has(target))throw new Error('正文分页出现循环')
    if(!boundary)throw new Error('缺少下一章地址，无法确认正文分页边界')
    if(page===7)throw new Error('正文分页超过 8 页，尚未完整加载')
    url=target
  }
  const value=cleanText(parts.join('\n'),str(rule.replaceRegex))
  if(!value)throw new Error('净化后正文为空，请核对书源规则')
  return value
}
