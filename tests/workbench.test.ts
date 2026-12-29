import {describe,it,expect} from 'vitest'
import {CHAPTER_PAGE_SIZE,filteredChapters,pageCount,pageForIndex,pageItems,clampSidebar} from '../src/workbench'
describe('bounded workbench rendering',()=>{
 it('paginates large chapter lists and points to active chapter',()=>{
  const chapters=Array.from({length:720},(_,i)=>({id:String(i),title:'章节 '+i}))
  expect(pageCount(chapters.length,CHAPTER_PAGE_SIZE)).toBe(8)
  expect(pageItems(chapters,pageForIndex(413,CHAPTER_PAGE_SIZE),CHAPTER_PAGE_SIZE)[13]?.id).toBe('413')
  expect(pageItems(chapters,99,CHAPTER_PAGE_SIZE)).toHaveLength(20)
  expect(filteredChapters(chapters,'章节 413')).toHaveLength(1)
 })
 it('clamps resize width and invalid values',()=>{
  expect(clampSidebar(100)).toBe(220);expect(clampSidebar(999)).toBe(520);expect(clampSidebar(NaN)).toBe(280)
 })
})
