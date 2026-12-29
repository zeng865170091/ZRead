import {describe,it,expect,vi} from 'vitest'
import {parseEditedSource,sourceEditorText,newSourceTemplate,diagnoseSource} from '../src/sourceEditor'
import {normalizeResourceReference,compileResourceRequest} from '../src/legado/requests'
import {openOnlineBook,loadChapter} from '../src/sources'
import type {RequestOptions} from '../src/legado/requests'
const raw={...JSON.parse(newSourceTemplate()),bookSourceName:'测试源',bookSourceUrl:'https://example.org',enabled:true,
 ruleBookInfo:{name:'@json:$.name',tocUrl:'@json:$.toc'},ruleToc:{chapterList:'@json:$.chapters[*]',chapterName:'@json:$.name',chapterUrl:'@json:$.url',nextTocUrl:'@json:$.links[*]'},
 ruleContent:{content:'@json:$.body',nextContentUrl:'@json:$.links[*]'}}
const source=()=>parseEditedSource(JSON.stringify(raw))
const post=(url:string,body:Record<string,unknown>)=>url+','+JSON.stringify({method:'POST',body})
describe('source editor and diagnostic',()=>{
 it('edits metadata without changing bound identity, refuses malformed and resets health',()=>{
  const old={...source(),health:{checkedAt:1,durationMs:1,outcome:'result' as const,count:1}}
  const parsed=JSON.parse(sourceEditorText(old));parsed.bookSourceGroup='新组';parsed.bookSourceName='改名'
  const changed=parseEditedSource(JSON.stringify(parsed),old)
  expect(changed.group).toBe('新组');expect(changed.name).toBe('改名');expect(changed.id).toBe(old.id);expect(changed.health).toBeUndefined()
  expect(()=>parseEditedSource(JSON.stringify({...parsed,bookSourceUrl:'https://other.org'}),old)).toThrow(/地址/)
  expect(()=>parseEditedSource('[]')).toThrow()
  const unsupported=parseEditedSource(JSON.stringify({...parsed,jsLib:'untrusted()'}),old)
  expect(unsupported.enabled).toBe(false);expect(unsupported.problems.length).toBeGreaterThan(0)
 })
 it('canonicalizes resource plans, validates same origin and denies credentials or dynamic scripts',()=>{
  const a=normalizeResourceReference('https://example.org/book',post('/detail',{id:1}))
  const b=normalizeResourceReference('https://example.org/book',post('/detail',{id:2}))
  expect(a).not.toBe(b)
  const plan=compileResourceRequest('https://example.org',a)
  expect(plan.url).toBe('https://example.org/detail');expect(plan.options.method).toBe('POST');expect(JSON.parse(plan.options.body!)).toEqual({id:1})
  expect(()=>normalizeResourceReference('https://example.org',post('https://other.org/detail',{id:1}))).toThrow()
  expect(()=>normalizeResourceReference('https://example.org',post('/detail',{token:'bad'}))).toThrow()
  expect(()=>normalizeResourceReference('https://example.org','/detail?q={{key}}')).toThrow()
 })
 it('diagnoses selected candidate detail, multi-page directory, and POST chapter without storing text',async()=>{
  const src=source();expect(src.problems).toEqual([])
  const result={sourceId:src.id,url:normalizeResourceReference(src.origin,post('/detail',{id:1})),title:'书',author:'作者'}
  const pages:Record<string,string>={
   '/detail':JSON.stringify({name:'书',toc:post('/toc',{id:1})}),
   '/toc':JSON.stringify({chapters:[{name:'一',url:post('/body',{chapter:1})}],links:['/toc2','/toc3']}),
   '/toc2':JSON.stringify({chapters:[{name:'二',url:post('/body',{chapter:2})}],links:['/toc2','/toc3']}),
   '/toc3':JSON.stringify({chapters:[{name:'三',url:'/c3'}],links:['/toc2','/toc3']}),
   '/body':JSON.stringify({body:'合法合成正文'})
  }
  const fetch=vi.fn(async (_:string,url:string,opts?:RequestOptions)=>{
   const path=new URL(url).pathname
   if(['/detail','/toc','/body'].includes(path))expect(opts?.method).toBe('POST')
   if(!pages[path])throw new Error('fixture missing')
   return pages[path]!
  })
  const diagnostic=await diagnoseSource(src,result,fetch)
  expect(diagnostic.stages.map(s=>[s.stage,s.outcome])).toEqual([['detail','ok'],['toc','ok'],['content','ok']])
  expect(diagnostic.stages[1]?.summary).toBe('3 章')
  expect(diagnostic.stages[2]?.summary).not.toContain('合法合成正文')
  expect(fetch).toHaveBeenCalledTimes(5)
  const failed=await diagnoseSource(src,result,async(_,url)=>{if(url.includes('/toc'))throw Error('directory failed');return pages['/detail']!})
  expect(failed.stages.map(s=>[s.stage,s.outcome])).toEqual([['detail','ok'],['toc','error']])
 })
 it('loads explicit content page list with full directory and prevents mixing known chapters',async()=>{
  const src=source(),chapter={id:'1',title:'一',url:'https://example.org/one'}
  const next='https://example.org/two',other='https://example.org/three'
  const fetch=vi.fn(async (_:string,url:string)=>{
   const path=new URL(url).pathname
   return JSON.stringify(path==='/one'?{body:'首段',links:['/p2','/p3','/two']}:path==='/p2'?{body:'次段'}:{body:'末段'})
  })
  expect(await loadChapter(src,chapter,fetch,next,[chapter.url,next,other])).toBe('首段\n次段\n末段')
  await expect(loadChapter(src,chapter,fetch,next)).rejects.toThrow(/完整目录/)
  await expect(loadChapter(src,chapter,async()=>JSON.stringify({body:'首段',links:['/three']}),next,[chapter.url,next,other])).rejects.toThrow(/混章/)
 })
})
