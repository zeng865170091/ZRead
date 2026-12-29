import { describe, it, expect, vi } from 'vitest'
import { allowedUrl, importSources, searchSource, openOnlineBook, loadChapter } from '../src/sources'
const base = {
  bookSourceName:'Fixture', bookSourceUrl:'https://example.org', searchUrl:'/search?q={{key}}&p={{page}}',
  ruleSearch:{bookList:'@css:.result',name:'@css:.title@text',author:'@css:.author@text',bookUrl:'@css:a@href'},
  ruleBookInfo:{name:'@css:h1@text',tocUrl:'@css:.toc@href'},
  ruleToc:{chapterList:'@css:.chapter',chapterName:'@text',chapterUrl:'@href'},
  ruleContent:{content:'@css:#content@text'}
}
function source() { return importSources(JSON.stringify(base)).sources[0]! }
describe('book source JSON', () => {
  it('imports basic Legado-style declarations', () => {
    expect(source().problems).toEqual([])
    expect(source().enabled).toBe(true)
  })
  it('preserves unsupported rules but disables them', () => {
    const s = importSources(JSON.stringify({...base,jsLib:'alert(1)',ruleContent:{content:'@js:evil()'}})).sources[0]!
    expect(s.enabled).toBe(false); expect(s.problems.length).toBeGreaterThan(0)
  })
  it('rejects untrusted URL schemes and invalid source records', () => {
    const result=importSources(JSON.stringify([base,{bookSourceName:'wrong',bookSourceUrl:'file:///a'},{}]))
    expect(result.sources).toHaveLength(1);expect(result.rejected).toBe(2)
  })
  it('supports declared content pagination but keeps dynamic WebView disabled', () => {
    const s=importSources(JSON.stringify({...base,ruleContent:{content:'@css:p',nextContentUrl:'@css:.next@href',webJs:'dynamic()'}})).sources[0]!
    expect(s.enabled).toBe(false)
  })
  it('rejects cross-origin links and removes fragments', () => {
    expect(()=>allowedUrl('https://example.org','https://other.org/c')).toThrow()
    expect(()=>allowedUrl('https://example.org','javascript:alert(1)')).toThrow()
    expect(allowedUrl('https://example.org/book/1','./2#x')).toBe('https://example.org/book/2')
  })
  it('runs search, detail, toc and chapter using only deterministic fixtures', async () => {
    const pages:Record<string,string>={
      'https://example.org/search?q=%E6%B5%8B%E8%AF%95&p=1':'<div class="result"><a href="/b/1"><span class="title">测试</span></a><span class="author">作者</span></div><div class="result"><a href="https://other.org"><span class="title">外部</span></a></div>',
      'https://example.org/b/1':'<h1>测试书</h1><a class="toc" href="/toc/1">目录</a>',
      'https://example.org/toc/1':'<a class="chapter" href="/c/1">第一章</a><a class="chapter" href="/c/1">重复</a><a class="chapter" href="/c/2">第二章</a>',
      'https://example.org/c/1':'<div id="content"><p>第一段</p><script>不可执行</script><p>第二段<br>下一行</p></div>'
    }
    const fetch=vi.fn(async (origin:string,url:string)=>{expect(origin).toBe('https://example.org');if(!pages[url])throw new Error('unknown fixture '+url);return pages[url]!})
    const result=await searchSource(source(),'测试',fetch)
    expect(result).toHaveLength(1)
    const book=await openOnlineBook(source(),result[0]!,fetch)
    expect(book.title).toBe('测试书');expect(book.chapters.map(c=>c.title)).toEqual(['第一章','第二章'])
    expect(await loadChapter(source(),book.chapters[0]!,fetch)).toBe('第一段\n第二段\n下一行')
    expect(fetch).toHaveBeenCalledTimes(4)
  })
  it('blocks disabled sources before making requests', async () => {
    const src=source();src.enabled=false
    const fetch=vi.fn()
    await expect(searchSource(src,'测试',fetch)).rejects.toThrow();expect(fetch).not.toHaveBeenCalled()
  })
})
