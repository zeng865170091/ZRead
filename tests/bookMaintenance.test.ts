import {describe,it,expect} from 'vitest'
import {matchesKnownBook,refreshDirectory,switchBookSource,cacheTargets,clearOnlineCache} from '../src/bookMaintenance'
import type {Book} from '../src/models'
const create=(source='a',titles=['第一章','第二章','第三章']):Book=>({
 id:source,title:'试读',author:'作者',kind:'online',sourceId:source,url:'https://'+source+'.example/book',
 chapters:titles.map((title,i)=>({id:source+i,url:'https://'+source+'.example/c/'+i,title})),
 position:{chapterId:source+'1',ratio:.6,anchor:'section'}
})
describe('online maintenance',()=>{
 it('appends additions only, preserves original cached objects and progress',()=>{
  const old=create();old.chapters[1]!.text='cached'
  const fresh=create('a',['第一章','第二章','第三章','第四章'])
  const merged=refreshDirectory(old,fresh)
  expect(merged.added).toBe(1);expect(merged.chapters[1]).toBe(old.chapters[1])
  expect(old.chapters).toHaveLength(3);expect(old.position.ratio).toBe(.6)
 })
 it('rejects truncated, reordered, renamed and URL changed directories',()=>{
  const old=create()
  for(const next of [create('a',['第一章']),create('a',['第二章','第一章','第三章']),create('a',['第一章','第二章（修改）','第三章']),create('b')])
   expect(()=>refreshDirectory(old,next)).toThrow()
  const urlChanged=create();urlChanged.chapters[0]!.url='https://a.example/new'
  expect(()=>refreshDirectory(old,urlChanged)).toThrow()
 })
 it('matches known identity only; rejects unknown or different author',()=>{
  const old=create()
  expect(matchesKnownBook(old,{title:' 试读 ',author:'作者'})).toBe(true)
  expect(matchesKnownBook(old,{title:'试读',author:''})).toBe(false)
  expect(matchesKnownBook(old,{title:'试读',author:'另一作者'})).toBe(false)
 })
 it('switch matches a unique chapter name even when order changes, never copies cached content',()=>{
  const old=create();old.chapters[1]!.text='from old source'
  const next=create('b',['序章','第一章','第二章','第三章']);next.chapters[2]!.text='unverified'
  const switched=switchBookSource(old,next)
  expect(switched.id).toBe(old.id);expect(switched.sourceId).toBe('b')
  expect(switched.position).toEqual({chapterId:'b2',ratio:0,anchor:'section'})
  expect(switched.chapters.every(c=>c.text===undefined)).toBe(true)
  expect(old.chapters[1]!.text).toBe('from old source')
 })
 it('refuses missing or ambiguous current chapter or mismatched identity',()=>{
  const old=create()
  expect(()=>switchBookSource(old,create('b',['第一章','第三章']))).toThrow()
  expect(()=>switchBookSource(old,create('b',['第二章','第二章']))).toThrow()
  expect(()=>switchBookSource(create('a',['第二章','第二章','第三章']),create('b'))).toThrow()
  expect(()=>switchBookSource(old,{...create('b'),author:'different'})).toThrow()
 })
 it('caches only after current position and only missing chapters; preserves local books and active chapter on clear',()=>{
  const b=create();b.chapters[1]!.text='read'
  expect(cacheTargets(b,20)).toEqual([2]);b.chapters[0]!.text='old';b.chapters[2]!.text='next'
  expect(clearOnlineCache(b,new Set(['a1']))).toBe(2)
  expect(b.chapters[1]!.text).toBe('read')
  b.kind='local';expect(clearOnlineCache(b,new Set())).toBe(0)
  expect(cacheTargets(b,20)).toEqual([]);expect(b.chapters[1]!.text).toBe('read')
 })
})

it('supports bounded cache ranges, leaves already cached chapters alone',()=>{
 const b=create('a',Array.from({length:800},(_,i)=>String(i)))
 b.chapters[5]!.cached=true
 const targets=cacheTargets(b,900,4,799)
 expect(targets).toHaveLength(500);expect(targets.slice(0,3)).toEqual([4,6,7])
 expect(cacheTargets(b,10,20,10)).toEqual([])
 expect(cacheTargets(b,10,NaN,20)).toEqual([])
})
