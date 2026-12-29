import {describe,it,expect,vi} from 'vitest'
import {importSources,searchSourcePages,compileSearchRequest} from '../src/sources'
const make=(searchUrl='/search?q={{key}}&p={{page}}')=>importSources(JSON.stringify({bookSourceName:'Fixture',bookSourceUrl:'https://example.org',searchUrl,
 ruleSearch:{bookList:'@css:.result',name:'@css:.title@text',author:'@css:.author@text',bookUrl:'@css:a@href'},
 ruleToc:{chapterList:'@css:.chapter',chapterName:'@text',chapterUrl:'@href'},ruleContent:{content:'@css:p@text'}
})).sources[0]!
const item=(i:number)=>'<div class="result"><a href="/book/'+i+'"><span class="title">书'+i+'</span></a><span class="author">作者</span></div>'
describe('declarative search pagination',()=>{
 it('follows explicit page plans, stops at page cap and deduplicates',async()=>{
  const fetch=vi.fn(async (_:string,url:string)=>{const page=Number(new URL(url).searchParams.get('p'));return page===1?item(1):page===2?item(1)+item(2):item(3)})
  const found=await searchSourcePages(make(),'test',fetch,9)
  expect(found.pages).toBe(3);expect(found.results.map(r=>r.title)).toEqual(['书1','书2','书3'])
  expect(fetch).toHaveBeenCalledTimes(3)
 })
 it('fetches one page when the request cannot change',async()=>{
  const fetch=vi.fn(async()=>item(1))
  expect((await searchSourcePages(make('/search?q={{key}}'),'test',fetch,3)).pages).toBe(1)
  expect(fetch).toHaveBeenCalledTimes(1)
 })
 it('stops duplicate pages and preserves prior results on later error',async()=>{
  const duplicate=vi.fn(async()=>item(1))
  expect((await searchSourcePages(make(),'test',duplicate,3)).pages).toBe(2)
  expect(duplicate).toHaveBeenCalledTimes(2)
  const failed=vi.fn(async (_:string,url:string)=>{if(url.endsWith('p=2'))throw new Error('offline');return item(1)})
  const found=await searchSourcePages(make(),'test',failed,3)
  expect(found.results).toHaveLength(1);expect(found.warning).toContain('第 2 页失败')
 })
 it('uses request body pagination and stops after cancellation',async()=>{
  const source=make('/search,{"method":"POST","body":"q={{key}}&page={{page}}"}')
  const fetch=vi.fn(async (_:string,_url:string,options?:{body?:string})=>item(Number(new URLSearchParams(options?.body).get('page'))))
  const found=await searchSourcePages(source,'test',fetch,2)
  expect(found.results).toHaveLength(2);expect(fetch.mock.calls[1]?.[2]?.body).toBe('q=test&page=2')
  let active=true
  const cancelled=vi.fn(async()=>{active=false;return item(1)})
  expect((await searchSourcePages(make(),'test',cancelled,3,()=>active)).results).toEqual([])
  expect(cancelled).toHaveBeenCalledTimes(1)
 })
 it('treats dollar signs in JSON keyword as literal text',()=>{
  const plan=compileSearchRequest('https://example.org','/search,{"method":"POST","body":{"q":"{{key}}"}}','$&')
  expect(JSON.parse(plan.options.body||'{}').q).toBe('$&')
 })
})
