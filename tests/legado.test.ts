import { describe,it,expect,vi } from 'vitest'
import { splitRule,combine,parseResponse,listRule,valueRule,cleanText,inspectRule } from '../src/legado/rules'
import { importSources,compileSearchUrl,openOnlineBook,searchSource,loadChapter,recheckSource } from '../src/sources'

describe('Legado rule port',()=>{
  it('splits the first top-level operator but not quoted or nested delimiters',()=>{
    expect(splitRule('a[data-x="x||y"]||b&&c',['&&','||','%%'])).toEqual({parts:['a[data-x="x||y"]','b&&c'],operator:'||'})
    expect(splitRule('$[?(@.x && @.y)]&&$.b',['&&','||','%%'])).toEqual({parts:['$[?(@.x && @.y)]','$.b'],operator:'&&'})
    expect(()=>splitRule('a[foo||b',['||'])).toThrow()
  })
  it('follows original fallback, concatenation and first-list interleaving',()=>{
    const run=vi.fn((s:string)=>s==='a'?[1,2]:s==='b'?[3,4,5]:[])
    expect(combine(['a','b'],'&&',run)).toEqual([1,2,3,4,5])
    expect(combine(['a','b'],'%%',run)).toEqual([1,3,2,4])
    run.mockClear();expect(combine(['no','a','b'],'||',run)).toEqual([1,2]);expect(run).toHaveBeenCalledTimes(2)
  })
  it('supports original HTML default chains and index selection',()=>{
    const ctx=parseResponse('<section><div class="row"><a href="/x">甲</a></div><div class="row"><a href="/y">乙</a></div><div class="row"><a href="/z">丙</a></div></section>')
    expect(valueRule(ctx,'class.row.1@tag.a@text')).toBe('乙')
    expect(valueRule(ctx,'class.row[-1]@tag.a@href')).toBe('/z')
    expect(valueRule(ctx,'class.row[!1]@tag.a@text')).toBe('甲\n丙')
    expect(valueRule(ctx,'class.row[2:0]@tag.a@text')).toBe('丙\n乙\n甲')
    expect(listRule(ctx,'class.row@tag.a')).toHaveLength(3)
  })
  it('handles explicit CSS combinations and fallback',()=>{
    const ctx=parseResponse('<div class="a">首段</div><div class="b">第二段</div>')
    expect(valueRule(ctx,'@css:.missing@text||.a@text')).toBe('首段')
    expect(valueRule(ctx,'@css:.a@text&&.b@text')).toBe('首段\n第二段')
  })
  it('uses native XPath for lists and values in a relative item',()=>{
    const d=parseResponse('<ul><li><a href="/a">甲</a></li><li><a href="/b">乙</a></li></ul>')
    const rows=listRule(d,'@xpath://li')
    expect(rows).toHaveLength(2)
    expect(valueRule(rows[1]!,'@xpath:.//a/@href')).toBe('/b')
    expect(valueRule(rows[0]!,'@xpath:.//a/text()')).toBe('甲')
  })
  it('uses static JSONPath without script evaluation',()=>{
    const d=parseResponse('{"data":[{"title":"甲","link":"/a"},{"title":"乙","link":"/b"}]}')
    const rows=listRule(d,'@json:$.data')
    expect(rows).toHaveLength(2)
    expect(valueRule(rows[1]!,'$.title')).toBe('乙')
    expect(valueRule(rows[0]!,'link')).toBe('/a')
    expect(()=>listRule(d,'$.data[?(@.title)]')).toThrow()
  })
  it('applies bounded RE2-compatible cleanup and Java-style captures',()=>{
    const ctx=parseResponse('<p>正文 广告123</p>')
    expect(valueRule(ctx,'@css:p@text## 广告[0-9]+')).toBe('正文')
    expect(cleanText('A12B','##([0-9]+)##[$1]')).toBe('A[12]B')
    expect(()=>inspectRule('@css:p@text##(?<=x)y','value')).toThrow()
    expect(()=>inspectRule('@js:java.get("x")','value')).toThrow()
  })
  it('does not silently accept JS or arbitrary HTTP options',()=>{
    expect(()=>compileSearchUrl('https://example.org','/s,{"method":"POST"}','x')).toThrow()
    expect(()=>compileSearchUrl('https://example.org','/s,{"headers":{"Cookie":"secret"}}','x')).toThrow()
    expect(compileSearchUrl('https://example.org','/s?q={{key}},{"method":"GET","charset":"utf-8"}','测试')).toBe('https://example.org/s?q=%E6%B5%8B%E8%AF%95')
  })
})
describe('source pipeline',()=>{
  const sourceJson={
    bookSourceName:'合成合法样本',bookSourceUrl:'https://example.org',searchUrl:'/s?q={{key}}',
    ruleSearch:{bookList:'$.items',name:'$.title',author:'$.author',bookUrl:'$.link'},
    ruleBookInfo:{name:'@xpath://h1/text()',tocUrl:'@css:.toc@href'},
    ruleToc:{chapterList:'class.chapter',chapterName:'@text',chapterUrl:'@href',nextTocUrl:'@css:.next@href'},
    ruleContent:{content:'@xpath://article/text()',replaceRegex:'##广告'}
  }
  it('runs JSON search, XPath detail, default TOC, pagination and cleanup', async()=>{
    const src=importSources(JSON.stringify(sourceJson)).sources[0]!
    expect(src.problems).toEqual([])
    const pages:Record<string,string>={
      'https://example.org/s?q=fixture':'{"items":[{"title":"测试书","author":"测试","link":"/book"}]}',
      'https://example.org/book':'<h1>测试书</h1><a class="toc" href="/toc/1">目录</a>',
      'https://example.org/toc/1':'<a class="chapter" href="/c/1">第一章</a><a class="next" href="/toc/2">下一页</a>',
      'https://example.org/toc/2':'<a class="chapter" href="/c/1">重复</a><a class="chapter" href="/c/2">第二章</a>',
      'https://example.org/c/1':'<article>合成正文广告</article>'
    }
    const fetch=vi.fn(async(_origin:string,url:string)=>{if(!pages[url])throw new Error('unknown fixture');return pages[url]!})
    const search=await searchSource(src,'fixture',fetch)
    expect(search).toHaveLength(1)
    const book=await openOnlineBook(src,search[0]!,fetch)
    expect(book.chapters.map(c=>c.title)).toEqual(['第一章','第二章'])
    expect(await loadChapter(src,book.chapters[0]!,fetch)).toBe('合成正文')
    expect(fetch).toHaveBeenCalledTimes(5)
  })
  it('refuses incomplete or cyclic pagination',async()=>{
    const src=importSources(JSON.stringify(sourceJson)).sources[0]!
    const fetch=vi.fn(async(_origin:string,url:string)=>url.endsWith('/book')?'<h1>书</h1><a class="toc" href="/toc">目录</a>':'<a class="chapter" href="/c/1">第一章</a><a class="next" href="/toc">循环</a>')
    await expect(openOnlineBook(src,{sourceId:src.id,title:'书',author:'',url:'https://example.org/book'},fetch)).rejects.toThrow('循环')
  })
  it('rechecks stored sources without silently re-enabling',()=>{
    const old=importSources(JSON.stringify(sourceJson)).sources[0]!
    old.enabled=false;old.problems=['旧版不支持 XPath']
    const current=recheckSource(old)
    expect(current.problems).toEqual([]);expect(current.enabled).toBe(false)
  })
  it('imports more than the former 1000 source cap without accessing websites',()=>{
    const pack=Array.from({length:1205},(_,i)=>({...sourceJson,bookSourceUrl:'https://example.org/source/'+i}))
    expect(importSources(JSON.stringify(pack)).sources).toHaveLength(1205)
  })
})

describe('content paging and regex parity',()=>{
  it('accepts redundant Java escapes for full-width punctuation',()=>{
    expect(cleanText('正文（广告）','##\\（广告\\）')).toBe('正文')
  })
  it('stops at the next known chapter instead of consuming it',async()=>{
    const src=importSources(JSON.stringify({
      bookSourceName:'fixture',bookSourceUrl:'https://example.org',searchUrl:'/s?q={{key}}',
      ruleSearch:{bookList:'$.items',name:'$.title',bookUrl:'$.url'},
      ruleToc:{chapterList:'@css:a.chapter',chapterName:'@text',chapterUrl:'@href'},
      ruleContent:{content:'@css:article@text',nextContentUrl:'@css:.next@href'}
    })).sources[0]!
    expect(src.problems).toEqual([])
    const fetch=vi.fn(async(_:string,url:string)=>url.endsWith('/c1')?'<article>第一段</article><a class="next" href="/c1p2">下一页</a>':'<article>第二段</article><a class="next" href="/c2">下一章</a>')
    expect(await loadChapter(src,{id:'1',title:'第一章',url:'https://example.org/c1'},fetch,'https://example.org/c2')).toBe('第一段\n第二段')
    expect(fetch).toHaveBeenCalledTimes(2)
    fetch.mockClear();const unknownBoundary=fetch
    await expect(loadChapter(src,{id:'1',title:'第一章',url:'https://example.org/c1'},unknownBoundary)).rejects.toThrow('分页边界')
    expect(unknownBoundary).toHaveBeenCalledTimes(1)
  })
})

it('reports duplicates inside a source export instead of silently hiding them',()=>{
  const row={bookSourceName:'样本',bookSourceUrl:'https://example.org',searchUrl:'/s?q={{key}}',ruleSearch:{bookList:'$.items',name:'$.title',bookUrl:'$.url'},ruleToc:{chapterList:'@css:a',chapterName:'@text',chapterUrl:'@href'},ruleContent:{content:'@css:article@text'}}
  const result=importSources(JSON.stringify([row,{...row,bookSourceName:'同地址新名称'}]))
  expect(result.sources).toHaveLength(1);expect(result.duplicates).toBe(1);expect(result.rejected).toBe(0)
})

it('supports bounded static JSONPath scalar filters but never script evaluation',()=>{
 const d=parseResponse('{"items":[{"title":"甲","kind":"book","rank":1},{"title":"乙","kind":"video","rank":2},{"title":"丙","kind":"book","rank":3}]}')
 expect(valueRule(d,"$.items[?(@.kind == 'book')].title")).toBe('甲\n丙')
 expect(valueRule(d,'$.items[?(@.rank >= 2)].title')).toBe('乙\n丙')
 expect(()=>valueRule(d,'$.items[?(@.constructor == 1)].title')).toThrow()
 expect(()=>valueRule(d,'$.items[?(@.rank > 0 && @.kind == "book")]')).toThrow()
 expect(()=>valueRule(d,'$.items[?(@.rank.toString())]')).toThrow()
})
it('normalizes signed TOC list order after all pages and allows declarative page arithmetic',async()=>{
 const src=importSources(JSON.stringify({bookSourceName:'fixture',bookSourceUrl:'https://example.org',searchUrl:'/s?q={{key}}&p={{page-1}}',
 ruleSearch:{bookList:'$.items',name:'$.name',bookUrl:'$.url'},
 ruleToc:{chapterList:'-@css:a.chapter',chapterName:'@text',chapterUrl:'@href',nextTocUrl:'@css:a.next@href'},
 ruleContent:{content:'@css:p@text'}})).sources[0]!
 expect(src.problems).toEqual([])
 expect(compileSearchUrl(src.origin,src.raw.searchUrl as string,'书',2)).toContain('p=1')
 const fetch=vi.fn(async(_:string,url:string)=>url.endsWith('/book')?'<a class="chapter" href="/3">三</a><a class="next" href="/p2">下一页</a>':'<a class="chapter" href="/2">二</a><a class="chapter" href="/1">一</a>')
 const b=await openOnlineBook(src,{sourceId:src.id,title:'书',author:'',url:'https://example.org/book'},fetch)
 expect(b.chapters.map(c=>c.title)).toEqual(['一','二','三'])
 expect(()=>compileSearchUrl(src.origin,'/s?q={{key}}&p={{page*2}}','书')).toThrow()
})
