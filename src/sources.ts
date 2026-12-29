import type { Book, Chapter, Source, SearchResult } from './models'
type Dict = Record<string, unknown>
type FetchHtml = (origin: string, url: string) => Promise<string>
const obj = (v: unknown): Dict => {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return {}
  return v as Dict
}
const str = (v: unknown) => typeof v === 'string' ? v.trim() : ''
const isUnsupported = (s: string) => /<\/?js>|@js:|@json:|@xpath:|@regex:|##|&&|\|\||%%|\{\{|@put:|@get:/i.test(s)
const ruleKeys = {
  ruleSearch: ['bookList', 'name', 'bookUrl'],
  ruleToc: ['chapterList', 'chapterName', 'chapterUrl'],
  ruleContent: ['content']
} as const
export function allowedUrl(base: string, input: string): string {
  const b = new URL(base)
  const u = new URL(input, b)
  if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password || u.origin !== b.origin) {
    throw new Error('基础版只支持同源 HTTP/HTTPS 地址')
  }
  u.hash = ''; return u.href
}
function cssRule(rule: string): { selector: string; attr: string } {
  if (!rule || isUnsupported(rule)) throw new Error('不支持的规则: ' + rule)
  let selector = rule.replace(/^@css:/i, '')
  let attr = ''
  const idx = selector.lastIndexOf('@')
  if (idx !== -1) { attr = selector.slice(idx + 1); selector = selector.slice(0, idx) }
  if (!['', 'text', 'href', 'src', 'html', 'content', 'ownText'].includes(attr)) throw new Error('不支持的属性: ' + attr)
  // 仅支持标准 CSS 及简单的 Legado class/id/tag 规则，不猜测复杂规则语义。
  if (/^(class|id|tag)\.[\w-]+$/.test(selector)) {
    const [kind, value] = selector.split('.')
    selector = kind === 'class' ? '.' + value : kind === 'id' ? '#' + value : value!
  } else if (/^(class|id|tag)\./.test(selector)) throw new Error('暂不支持复杂 Legado 默认规则')
  if (!selector && !attr) throw new Error('空规则')
  return { selector, attr }
}
export function inspectSource(raw: Dict): string[] {
  const problems: string[] = []
  if (raw.bookSourceType !== undefined && raw.bookSourceType !== 0 && raw.bookSourceType !== '0') problems.push('仅支持文本书源')
  for (const k of ['loginUrl', 'loginCheckJs', 'jsLib', 'header', 'loginUi']) if (raw[k] && raw[k] !== '{}' && raw[k] !== 'null') problems.push('暂不支持 ' + k)
  const url = str(raw.searchUrl)
  if (!url || /<\/?js>|@js:|\{|\}|<|>/.test(url.replace(/\{\{(?:key|page)\}\}/g, '')) || /,\s*\{/.test(url)) problems.push('搜索 URL 必须是简单的 GET 模板')
  else { try { allowedUrl(str(raw.bookSourceUrl), url.replace(/\{\{key\}\}/g, 'test').replace(/\{\{page\}\}/g, '1')) } catch { problems.push('搜索 URL 必须与书源同源') } }
  for (const [group, keys] of Object.entries(ruleKeys)) {
    const r = obj(raw[group]); for (const key of keys) if (!str(r[key])) problems.push(group + '.' + key + ' 缺失')
  }
  for (const [group, keys] of Object.entries({
    ruleSearch: ['bookList','name','author','bookUrl'],
    ruleBookInfo: ['name','author','tocUrl'],
    ruleToc: ['chapterList','chapterName','chapterUrl'],
    ruleContent: ['content']
  })) for (const key of keys) {
    const value = str(obj(raw[group])[key])
    if (value) { try { const parsed = cssRule(value); if (parsed.selector) document.createDocumentFragment().querySelector(parsed.selector) } catch { problems.push(group + '.' + key + ' 不是支持的 CSS 规则') } }
  }
  for (const [group, keys] of Object.entries({
    ruleBookInfo: ['init','downloadUrls'], ruleToc: ['nextTocUrl','preUpdateJs'],
    ruleContent: ['nextContentUrl','webJs','sourceRegex','replaceRegex','payAction']
  })) for (const key of keys) if (str(obj(raw[group])[key])) problems.push('暂不支持 ' + group + '.' + key)
  return [...new Set(problems)]
}
export function importSources(text: string): { sources: Source[]; rejected: number } {
  const parsed: unknown = JSON.parse(text)
  const rows: unknown[] = Array.isArray(parsed) ? parsed : [parsed]
  if (rows.length > 1000) throw new Error('每次最多导入 1000 个书源')
  let rejected = 0; const sources = new Map<string, Source>()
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
    sources.set(address, { id: address, name, group: str(raw.bookSourceGroup), origin, enabled: raw.enabled !== false && problems.length === 0, raw, problems })
  }
  return { sources: [...sources.values()], rejected }
}
function selectList(root: ParentNode, rule: string): Element[] {
  const { selector, attr } = cssRule(rule)
  if (!selector || attr) throw new Error('列表规则应为 CSS 选择器')
  return [...root.querySelectorAll(selector)]
}
function plain(el: Element): string {
  const copy = el.cloneNode(true) as Element
  copy.querySelectorAll('script,style,noscript,iframe,object,embed,template').forEach(x => x.remove())
  copy.querySelectorAll('br').forEach(x => x.replaceWith('\n'))
  copy.querySelectorAll('p,div,li,section,h1,h2,h3').forEach(x => x.append('\n'))
  return (copy.textContent ?? '').replace(/\u00a0/g, ' ').replace(/\n[ \t]+/g, '\n').replace(/\n{3,}/g, '\n\n').trim()
}
function extract(root: Document | Element, rule: string): string {
  if (!rule) return ''
  const { selector, attr } = cssRule(rule)
  const elements = selector ? [...root.querySelectorAll(selector)] : root instanceof Element ? [root] : []
  return elements.map(el => {
    if (!attr || attr === 'text' || attr === 'html') return plain(el)
    if (attr === 'ownText') return [...el.childNodes].filter(n => n.nodeType === 3).map(n => n.textContent).join('').trim()
    return el.getAttribute(attr) ?? ''
  }).filter(Boolean).join('\n').trim()
}
const doc = (html: string) => new DOMParser().parseFromString(html, 'text/html')
const requireSupported = (source: Source) => { if (!source.enabled || source.problems.length) throw new Error('该书源未启用或规则不兼容') }
export async function searchSource(source: Source, keyword: string, fetch: FetchHtml): Promise<SearchResult[]> {
  requireSupported(source)
  const template = str(source.raw.searchUrl)
  const url = allowedUrl(str(source.raw.bookSourceUrl), template.replace(/\{\{key\}\}/g, encodeURIComponent(keyword)).replace(/\{\{page\}\}/g, '1'))
  const d = doc(await fetch(source.origin, url)); const rule = obj(source.raw.ruleSearch)
  return selectList(d, str(rule.bookList)).slice(0, 100).flatMap(el => {
    const title = extract(el, str(rule.name)); const link = extract(el, str(rule.bookUrl))
    if (!title || !link) return []
    try { return [{ sourceId: source.id, title, author: extract(el, str(rule.author)), url: allowedUrl(url, link) }] } catch { return [] }
  })
}
export async function openOnlineBook(source: Source, result: SearchResult, fetch: FetchHtml): Promise<Book> {
  requireSupported(source)
  let url = allowedUrl(source.origin, result.url)
  let d = doc(await fetch(source.origin, url))
  const info = obj(source.raw.ruleBookInfo); const title = extract(d, str(info.name)) || result.title
  const author = extract(d, str(info.author)) || result.author
  const toc = extract(d, str(info.tocUrl))
  if (toc) { const next = allowedUrl(url, toc); if (next !== url) { url = next; d = doc(await fetch(source.origin, url)) } }
  const rule = obj(source.raw.ruleToc); const dedup = new Set<string>()
  const chapters: Chapter[] = selectList(d, str(rule.chapterList)).flatMap(el => {
    const name = extract(el, str(rule.chapterName)); const href = extract(el, str(rule.chapterUrl))
    if (!name || !href) return []
    try {
      const u = allowedUrl(url, href); if (dedup.has(u)) return []; dedup.add(u)
      return [{ id: u, title: name, url: u }]
    } catch { return [] }
  })
  if (!chapters.length) throw new Error('没有识别到章节，请核对目录规则')
  return { id: crypto.randomUUID(), title, author, kind: 'online', sourceId: source.id, url: result.url, chapters, position: { chapterId: chapters[0]!.id, ratio: 0 } }
}
export async function loadChapter(source: Source, chapter: Chapter, fetch: FetchHtml): Promise<string> {
  requireSupported(source)
  const html = await fetch(source.origin, allowedUrl(source.origin, chapter.url || ''))
  const value = extract(doc(html), str(obj(source.raw.ruleContent).content))
  if (!value) throw new Error('正文为空，请核对书源规则')
  return value
}
