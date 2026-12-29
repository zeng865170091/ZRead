import {describe,it,expect,vi} from 'vitest'
import {evaluatePureScript} from '../src/legado/scriptSandbox'
import {importSources,recheckSource,searchSource,openOnlineBook,loadChapter,sourceHasPureScript} from '../src/sources'
import {scriptScope,splitPureScript,inspectScriptRule} from '../src/legado/scriptRules'
vi.mock('../src/legado/scriptClient',async()=>{
 const {evaluatePureScript}=await import('../src/legado/scriptSandbox')
 return {runScript:evaluatePureScript}
})
describe('isolated JS sandbox',()=>{
 it('supports pure expressions, input, arrays, and deterministic fresh context',async()=>{
  expect(await evaluatePureScript('result.name.trim()+"-"+page',{result:{name:' title '},page:2})).toBe('title-2')
  expect(await evaluatePureScript('globalThis.secret=1; [key,baseUrl,result]',{result:42,key:'测试',baseUrl:'https://example.org'})).toEqual(['测试','https://example.org',42])
  expect(await evaluatePureScript('typeof secret',{result:null})).toBe('undefined')
  expect(await evaluatePureScript('return result+1',{result:1})).toBe(2)
 })
 it('has no host network, process, window, filesystem, Tauri or Java bindings',async()=>{
  expect(await evaluatePureScript('[typeof fetch,typeof XMLHttpRequest,typeof WebSocket,typeof document,typeof window,typeof process,typeof require,typeof java,typeof Packages,typeof __TAURI_INTERNALS__,typeof Deno,typeof importScripts]',{result:null})).toEqual(Array(12).fill('undefined'))
  expect(await evaluatePureScript('Function("return typeof process")()',{result:null})).toBe('undefined')
  await expect(evaluatePureScript('fetch("https://example.org")',{result:null})).rejects.toThrow(/执行失败/)
 })
 it('interrupts infinite code and refuses memory/stack/result abuse; later calls still work',async()=>{
  const start=Date.now()
  await expect(evaluatePureScript('while(true){}',{result:null},30)).rejects.toThrow(/执行失败|超时/)
  expect(Date.now()-start).toBeLessThan(2500)
  await expect(evaluatePureScript('new ArrayBuffer(64*1024*1024); "allocated"',{result:null},100)).rejects.toThrow()
  await expect(evaluatePureScript('function recurse(){return recurse()} recurse()',{result:null})).rejects.toThrow()
  await expect(evaluatePureScript('"x".repeat(3*1024*1024)',{result:null})).rejects.toThrow()
  await expect(evaluatePureScript('({f(){}})',{result:null})).rejects.toThrow()
  expect(await evaluatePureScript('1+1',{result:null})).toBe(2)
 })
 it('rejects known Legado host access and disallows scripts until explicit opt-in',()=>{
  expect(()=>inspectScriptRule('@js:result','value',false)).toThrow(/显式/)
  expect(()=>splitPureScript('@js:java.ajax("/x")')).toThrow(/宿主/)
  expect(splitPureScript('@css:.title@text@js:result.trim()')).toEqual({prefix:'@css:.title@text',code:'result.trim()'})
 })
 it('supports opted-in search URL, list JSON transform, post-extract title and body scripts with safe plan',async()=>{
  const raw={bookSourceName:'synthetic',bookSourceUrl:'https://example.org',enabled:true,scriptAllowed:true,
   searchUrl:'@js:"/find?q="+encodeURIComponent(key)+"&p="+page',
   ruleSearch:{bookList:'@js:result.items.filter(x=>x.kind==="novel")',name:'@json:$.name@js:result.trim()',author:'@json:$.author',bookUrl:'@json:$.url'},
   ruleBookInfo:{name:'@json:$.name'},ruleToc:{chapterList:'@json:$.chapters[*]',chapterName:'@json:$.name',chapterUrl:'@json:$.url'},
   ruleContent:{content:'@json:$.body<js>result.toUpperCase()</js>'}}
  const imported=importSources(JSON.stringify(raw)).sources[0]!
  expect(sourceHasPureScript(imported.raw)).toBe(true)
  expect(imported.scriptAllowed).toBeUndefined();expect(imported.enabled).toBe(false)
  const allowed=recheckSource({...imported,scriptAllowed:true,enabled:true})
  expect(allowed.problems).toEqual([])
  const fetch=vi.fn(async (_:string,url:string)=>{
   if(url.includes('/find?'))return JSON.stringify({items:[{kind:'novel',name:' 测试 ',author:'作者',url:'/book'},{kind:'other',name:'ignore',url:'/other'}]})
   if(url.endsWith('/book'))return JSON.stringify({name:'测试',chapters:[{name:'第一章',url:'/chapter'}]})
   if(url.endsWith('/chapter'))return JSON.stringify({body:'synthetic'})
   throw Error('unexpected '+url)
  })
  const results=await searchSource(allowed,'测试',fetch);expect(results).toHaveLength(1);expect(results[0]!.title).toBe('测试')
  expect(fetch.mock.calls[0]?.[1]).toContain('%E6%B5%8B%E8%AF%95')
  const b=await openOnlineBook(allowed,results[0]!,fetch)
  expect(await loadChapter(allowed,b.chapters[0]!,fetch)).toBe('SYNTHETIC')
  const revoked=recheckSource({...allowed,scriptAllowed:false})
  expect(revoked.enabled).toBe(false);expect(revoked.problems.length).toBeGreaterThan(0)
 })
 it('still rejects cross-origin and credential requests returned by JS',async()=>{
  const raw={bookSourceName:'synthetic',bookSourceUrl:'https://example.org',searchUrl:'@js:"https://other.example/search"',ruleSearch:{bookList:'@json:$.items[*]',name:'@json:$.name',bookUrl:'@json:$.url'},ruleToc:{chapterList:'@json:$.items[*]',chapterName:'@json:$.name',chapterUrl:'@json:$.url'},ruleContent:{content:'@json:$.body'}}
  const old=importSources(JSON.stringify(raw)).sources[0]!,source=recheckSource({...old,enabled:true,scriptAllowed:true})
  const fetch=vi.fn()
  await expect(searchSource(source,'test',fetch)).rejects.toThrow(/同源/)
  expect(fetch).not.toHaveBeenCalled()
  expect(scriptScope(false).allow).toBe(false)
 })
})
