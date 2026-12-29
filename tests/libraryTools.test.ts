import {describe,it,expect} from 'vitest'
import {filteredBooks,shelfGroups,makeBookmark,searchCachedText,MAX_TEXT_MATCHES} from '../src/libraryTools'
import {switchBookSource} from '../src/bookMaintenance'
import type {Book} from '../src/models'
const make=(id:string,group?:string):Book=>({id,title:id,author:'作者',kind:'local',group,
 chapters:[{id:'1',title:'第一章',text:'开头关键词后续关键词'},{id:'2',title:'第二章',text:'另外的关键词'},{id:'3',title:'未缓存'}],
 position:{chapterId:'1',ratio:.3,anchor:'section'}})
describe('bookshelf tools',()=>{
 it('lists groups and filters ungrouped, grouped, title and query independently',()=>{
  const list=[make('B','小说'),make('A','小说'),make('C'),make('D','科幻')]
  expect(shelfGroups(list)).toEqual(['科幻','小说'])
  expect(filteredBooks(list,'','',null,'title').map(b=>b.id)).toEqual(['A','B','C','D'])
  expect(filteredBooks(list,'','作者','小说','title').map(b=>b.id)).toEqual(['A','B'])
  expect(filteredBooks(list,'','','','recent').map(b=>b.id)).toEqual(['C'])
  expect(list[0]!.id).toBe('B')
 })
 it('creates a durable independent bookmark with chapter and anchor ratio',()=>{
  const b=make('A'),mark=makeBookmark(b,'',100,'mark')
  expect(mark).toEqual({id:'mark',label:'第一章 · 30%',position:{chapterId:'1',ratio:.3,anchor:'section'},createdAt:100})
  b.position.ratio=.5;expect(mark.position.ratio).toBe(.3)
 })
 it('returns literal exact cached matches and offsets, omits missing online chapters',async()=>{
  const b=make('A');b.kind='online'
  const r=await searchCachedText(b,'关键词')
  expect(r.cached).toBe(2);expect(r.matches.map(m=>[m.chapterId,m.offset])).toEqual([['1',2],['1',7],['2',3]])
  expect(r.matches.every(m=>m.matched==='关键词')).toBe(true)
 })
 it('limits result count and cooperatively cancels',async()=>{
  const b=make('A');b.chapters[0]!.text='a'.repeat(500)
  expect((await searchCachedText(b,'a')).matches).toHaveLength(MAX_TEXT_MATCHES)
  expect((await searchCachedText(b,'a')).limited).toBe(true)
  expect((await searchCachedText(b,'a',()=>false)).matches).toEqual([])
 })
 it('preserves group and uniquely remaps bookmarks without old ratio on source switch',()=>{
  const b=make('A','小说');b.kind='online';b.sourceId='a';b.bookmarks=[makeBookmark(b,'mark',100,'b')]
  const next={...make('A'),kind:'online' as const,sourceId:'b',chapters:[{id:'new1',title:'第一章'},{id:'new2',title:'第二章'}]}
  const switched=switchBookSource(b,next)
  expect(switched.group).toBe('小说');expect(switched.bookmarks?.[0]?.position).toEqual({chapterId:'new1',ratio:0,anchor:'section'})
  expect(()=>switchBookSource({...b,bookmarks:[{...b.bookmarks![0]!,position:{chapterId:'3',ratio:0}}]},next)).toThrow()
 })
})
