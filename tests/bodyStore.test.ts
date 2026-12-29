import {describe,it,expect} from 'vitest'
import {initialState,type Book} from '../src/models'
import {bodyKey,bodySize,hasBody,splitSnapshot,verifyBodyPlan} from '../src/bodyStore'
import {snapshotBytes} from '../src/importLimits'
import {searchCachedText} from '../src/libraryTools'
import {clearOnlineCache,cacheTargets,switchBookSource} from '../src/bookMaintenance'
const book=(id='b',sourceId?:string):Book=>({id,title:'书',author:'作者',kind:sourceId?'online':'local',sourceId,chapters:[{id:'a',title:'一',text:'合成正文\n第一章'}, {id:'b',title:'二',text:'合成第2章'}],position:{chapterId:'a',ratio:0}})
describe('independent body storage plan',()=>{
 it('moves正文 into separate body entries and accounts for evicted text',()=>{
  const state=initialState();state.books=[book()]
  const plan=splitSnapshot(state)
  expect(plan.metadata.books[0]?.chapters[0]?.text).toBeUndefined();expect(plan.metadata.books[0]?.chapters[0]?.cached).toBe(true)
  expect(plan.updates).toHaveLength(2);expect(plan.updates[0]?.bytes).toBe(bodySize(state.books[0]!.chapters[0]!.text!))
  expect(plan.raw).not.toContain('合成正文')
  expect(snapshotBytes(plan.metadata)).toBeGreaterThan(new TextEncoder().encode(plan.raw).length)
  expect(verifyBodyPlan(plan,new Map())).toEqual([])
  const metadataOnly=splitSnapshot(plan.metadata),existing=new Map(plan.updates.map(x=>[x.key,x.bytes]))
  expect(metadataOnly.updates).toEqual([]);expect(verifyBodyPlan(metadataOnly,existing)).toEqual([])
  expect(()=>verifyBodyPlan(metadataOnly,new Map())).toThrow(/缺失/)
  expect(()=>verifyBodyPlan(metadataOnly,existing,100)).toThrow(/超过/)
 })
 it('identifies cache key by book and source, purges old source or removed chapters',()=>{
  const state=initialState();state.books=[book('b','https://a.example')]
  const old=splitSnapshot(state),existing=new Map(old.updates.map(x=>[x.key,x.bytes]))
  const b=book('b','https://b.example');state.books=[b]
  const next=splitSnapshot(state)
  expect(old.updates[0]?.key).not.toBe(next.updates[0]?.key)
  expect(verifyBodyPlan(next,existing)).toEqual([...existing.keys()])
  const changed=switchBookSource(book('b','https://a.example'),b)
  expect(changed.chapters.every(c=>!hasBody(c))).toBe(true)
 })
 it('clears online durable bodies without losing current and skips them during cache targeting',()=>{
  const state=initialState();state.books=[book('b','https://a.example')]
  const old=splitSnapshot(state),b=old.metadata.books[0]!
  expect(cacheTargets(b,20)).toEqual([])
  expect(clearOnlineCache(b,new Set(['a']))).toBe(1)
  expect(cacheTargets(b,20)).toEqual([1])
  expect(verifyBodyPlan(splitSnapshot(old.metadata),new Map(old.updates.map(x=>[x.key,x.bytes])))).toEqual([bodyKey(b,b.chapters[1]!)])
 })
 it('searches evicted local/cache content lazily and reports missing stored content',async()=>{
  const state=initialState();state.books=[book()]
  const plan=splitSnapshot(state),b=plan.metadata.books[0]!
  const text=new Map(plan.updates.map(row=>[row.key,row.text]))
  const result=await searchCachedText(b,'合成',()=>true,c=>Promise.resolve(text.get(bodyKey(b,c))))
  expect(result.matches).toHaveLength(2);expect(b.chapters.every(c=>c.text===undefined)).toBe(true)
  await expect(searchCachedText(b,'合成',()=>true,async()=>undefined)).rejects.toThrow(/缓存缺失/)
 })
})
