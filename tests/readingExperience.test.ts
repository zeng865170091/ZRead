import {describe,it,expect} from 'vitest'
import {makeHistory,addHistory,canOpenHistory,updateHistory,autoScrollDelta,MAX_HISTORY} from '../src/readingExperience'
import {mergeReadingOverlay} from '../src/readingProgress'
import {initialState,type Book} from '../src/models'
const make=(id='book',sourceId?:string):Book=>({id,title:'测试',author:'',kind:sourceId?'online':'local',sourceId,
 chapters:[{id:'c1',title:'第一章',text:'text'},{id:'c2',title:'第二章',text:'more'}],position:{chapterId:'c1',ratio:.2,anchor:'text',offset:2}})
describe('reading experience',()=>{
 it('creates independent historical positions, updates on session end and bounds retention',()=>{
  const b=make(),entry=makeHistory(b,100,'entry')
  b.position={chapterId:'c2',ratio:.7,anchor:'text',offset:3}
  expect(entry.position.chapterId).toBe('c1')
  const updated=updateHistory([entry],'entry',b)
  expect(updated[0]!.position).toEqual(b.position);expect(updated[0]!.chapterTitle).toBe('第二章')
  let history=[entry]
  for(let i=0;i<250;i++)history=addHistory(history,makeHistory(b,i,'id-'+i))
  expect(history).toHaveLength(MAX_HISTORY);expect(history[0]!.id).toBe('id-249')
 })
 it('does not open stale positions across source changes or missing chapters',()=>{
  const b=make('book','a'),entry=makeHistory(b,100,'id')
  expect(canOpenHistory(entry,b)).toBe(true)
  expect(canOpenHistory(entry,{...b,sourceId:'b'})).toBe(false)
  expect(canOpenHistory(entry,{...b,chapters:[b.chapters[1]!]})).toBe(false)
  expect(canOpenHistory(entry,undefined)).toBe(false)
 })
 it('keeps subpixel scroll remainder, clamps long suspended animation frames',()=>{
  let remainder=0,pixels=0
  for(let i=0;i<100;i++){const d=autoScrollDelta(45,10,remainder);remainder=d.remainder;pixels+=d.pixels}
  expect(pixels+remainder).toBeCloseTo(45,8)
  expect(autoScrollDelta(180,10000,0).pixels).toBe(18)
 })
 it('merges valid text anchor overlays and rejects invalid offsets',()=>{
  const b=make(),state=initialState();state.books=[b]
  mergeReadingOverlay(state,{activeBookId:b.id,items:[{bookId:b.id,position:{chapterId:'c2',ratio:.5,anchor:'text',offset:3}}]})
  expect(b.position).toEqual({chapterId:'c2',ratio:.5,anchor:'text',offset:3})
  mergeReadingOverlay(state,{activeBookId:b.id,items:[{bookId:b.id,position:{chapterId:'c1',ratio:.5,anchor:'text',offset:-1}}]})
  expect(b.position.chapterId).toBe('c2')
 })
})
