import {describe,it,expect} from 'vitest'
import {initialState,type Book} from '../src/models'
import {readingProgress,updateReadingOverlay,mergeReadingOverlay,type ReadingOverlay} from '../src/readingProgress'
const book=(id:string):Book=>({id,title:id,author:'',kind:'local',chapters:[{id:'a',title:'一',text:'first'},{id:'b',title:'二',text:'second'}],position:{chapterId:'a',ratio:0}})
describe('lightweight reading progress',()=>{
 it('keeps independent latest book progress and active id without copying chapters',()=>{
  const a=book('a'),b=book('b'),state=initialState();state.books=[a,b]
  const one=readingProgress({...a,position:{chapterId:'b',ratio:.4,anchor:'section'},lastReadAt:5})
  expect(Object.keys(one).sort()).toEqual(['bookId','lastReadAt','position'])
  const two=readingProgress({...b,position:{chapterId:'a',ratio:.9}})
  const overlay=updateReadingOverlay(updateReadingOverlay(undefined,one),two)
  expect(overlay.activeBookId).toBe('b')
  mergeReadingOverlay(state,overlay)
  expect(a.position).toEqual(one.position);expect(b.position).toEqual(two.position)
  expect(a.chapters[0]!.text).toBe('first');expect(a.lastReadAt).toBe(5)
  expect(state.activeBookId).toBe('b')
 })
 it('does not restore removed chapter, unknown book or invalid ratio',()=>{
  const a=book('a'),state=initialState();state.books=[a]
  const missing:ReadingOverlay={activeBookId:'gone',items:[{bookId:'a',position:{chapterId:'gone',ratio:.5}}]}
  mergeReadingOverlay(state,missing);expect(a.position.chapterId).toBe('a');expect(state.activeBookId).toBe('')
  mergeReadingOverlay(state,{activeBookId:'a',items:[{bookId:'a',position:{chapterId:'b',ratio:9}}]})
  expect(a.position.chapterId).toBe('a')
 })
 it('replaces older reading of same book',()=>{
  const a=book('a'),old=readingProgress(a),next=readingProgress({...a,position:{chapterId:'b',ratio:.1}})
  const overlay=updateReadingOverlay(updateReadingOverlay(undefined,old),next)
  expect(overlay.items).toEqual([next])
 })
})
