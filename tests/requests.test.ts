import {describe,it,expect,vi} from 'vitest'
import {compileSearchRequest,encodeQueryKeyword,safeHeaders,sameOriginUrl,sourceGetOptions} from '../src/legado/requests'
import {importSources,searchSource,openOnlineBook,loadChapter} from '../src/sources'
const origin='https://example.org'
describe('safe Legado request planning',()=>{
 it('encodes actual UTF-8 and GBK/GB18030 bytes',()=>{
   expect(encodeQueryKeyword('测试','utf8')).toBe('%E6%B5%8B%E8%AF%95')
   expect(encodeQueryKeyword('测试','gbk')).toBe('%B2%E2%CA%D4')
   expect(encodeQueryKeyword('测试','gb18030')).toBe('%B2%E2%CA%D4')
   expect(()=>encodeQueryKeyword('😀','gbk')).toThrow()
   expect(compileSearchRequest(origin,'/s?q={{key}},{"charset":"GBK"}','测试').url).toBe('https://example.org/s?q=%B2%E2%CA%D4')
 })
 it('supports declarative form POST and safe headers',()=>{
   const p=compileSearchRequest(origin,'/search,{"method":"POST","body":"keyword={{key}}&page={{page}}","charset":"GBK","headers":{"Accept":"application/json"}}','测试',2,{"User-Agent":"ZRead fixture"})
   expect(p).toEqual({url:origin+'/search',options:{method:'POST',headers:{'user-agent':'ZRead fixture',accept:'application/json','content-type':'application/x-www-form-urlencoded'},body:'keyword=%B2%E2%CA%D4&page=2'}})
 })
 it('supports relaxed JSON5 options and structured JSON POST without evaluating strings',()=>{
   const p=compileSearchRequest(origin,"/search,{method:'POST',body:{keyword:'{{key}}',page:'{{page}}'},headers:{'Content-Type':'application/json'}}",'一"二',3)
   expect(JSON.parse(p.options.body!)).toEqual({keyword:'一"二',page:'3'})
   expect(p.options.headers['content-type']).toBe('application/json')
 })
 it('rejects credentials, dangerous headers, scripts, methods and non-origin URLs',()=>{
   const reject=(template:string)=>expect(()=>compileSearchRequest(origin,template,'测试')).toThrow()
   reject('/s,{"method":"DELETE"}')
   reject('/s,{"method":"GET","body":"x=q"}')
   reject('/s,{"headers":{"Authorization":"Bearer notallowed"}}')
   reject('/s,{"headers":{"Cookie":"id=x"}}')
   reject('/s,{"method":"POST","body":"password={{key}}"}')
   reject('/s,{"method":"POST","body":{"token":"{{key}}"}}')
   reject('/s,{"webView":true}')
   reject('/s,{"charset":"unknown"}')
   reject('https://other.example/s?q={{key}}')
   reject('/s?token={{key}}')
   reject('/s?keyword={{js.run()}}')
   expect(()=>safeHeaders({'Referer':'https://other.example/page'},origin)).toThrow()
   expect(()=>safeHeaders({'User-Agent':'bad\r\nCookie: x'},origin)).toThrow()
   expect(()=>sameOriginUrl(origin,'/s?api_key=x')).toThrow()
 })
 it('normalizes safe source headers for chapter GET requests',()=>{
   expect(sourceGetOptions(origin,{Accept:'text/html',Referer:'/catalog'})).toEqual({method:'GET',headers:{accept:'text/html',referer:origin+'/catalog'}})
 })
})
describe('request options through book pipeline',()=>{
 it('passes POST search plan while retaining validated source headers for detail and chapter',async()=>{
   const src=importSources(JSON.stringify({
    bookSourceName:'fixture',bookSourceUrl:origin,
    header:'{"User-Agent":"ZRead fixture"}',
    searchUrl:'/s,{"method":"POST","charset":"GBK","body":"q={{key}}"}',
    ruleSearch:{bookList:'$.data',name:'$.title',bookUrl:'$.url'},
    ruleToc:{chapterList:'@css:.chapter',chapterName:'@text',chapterUrl:'@href'},
    ruleContent:{content:'@css:article@text'}
   })).sources[0]!
   expect(src.problems).toEqual([])
   const calls:unknown[]=[]
   const fetch=vi.fn(async (base:string,url:string,options?:unknown)=>{
      calls.push({base,url,options})
      if(url.endsWith('/s'))return '{"data":[{"title":"样本书","url":"/book"}]}'
      if(url.endsWith('/book'))return '<a class="chapter" href="/c1">第一章</a>'
      if(url.endsWith('/c1'))return '<article>合成正文</article>'
      throw new Error('unknown fixture')
   })
   const results=await searchSource(src,'测试',fetch)
   expect(results).toHaveLength(1)
   const book=await openOnlineBook(src,results[0]!,fetch)
   expect(await loadChapter(src,book.chapters[0]!,fetch)).toBe('合成正文')
   expect(calls).toEqual([
     {base:origin,url:origin+'/s',options:{method:'POST',headers:{'user-agent':'ZRead fixture','content-type':'application/x-www-form-urlencoded'},body:'q=%B2%E2%CA%D4'}},
     {base:origin,url:origin+'/book',options:{method:'GET',headers:{'user-agent':'ZRead fixture'}}},
     {base:origin,url:origin+'/c1',options:{method:'GET',headers:{'user-agent':'ZRead fixture'}}}
   ])
 })
})
