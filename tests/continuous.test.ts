import {describe,it,expect} from 'vitest'
import {extendReaderWindow,locateReadingPosition} from '../src/continuous'
describe('continuous reading',()=>{
 it('tracks the actual visible chapter and section-relative progress',()=>{
   const sections=[{index:1,top:20,height:200},{index:2,top:220,height:400}]
   expect(locateReadingPosition(sections,10)).toEqual({index:1,ratio:0})
   expect(locateReadingPosition(sections,420)).toEqual({index:2,ratio:.5})
   expect(locateReadingPosition(sections,900)).toEqual({index:2,ratio:1})
 })
 it('extends forwards and backwards without duplicates or boundary overflow',()=>{
   expect(extendReaderWindow([1,2],1,2,4)).toEqual([1,2,3])
   expect(extendReaderWindow([1,2],-1,1,4)).toEqual([0,1,2])
   expect(extendReaderWindow([0],-1,0,4)).toBeUndefined()
   expect(extendReaderWindow([3],1,3,4)).toBeUndefined()
 })
 it('keeps the active and neighboring chapters in a bounded window',()=>{
   expect(extendReaderWindow([0,1,2,3],1,3,10,4)).toEqual([1,2,3,4])
   expect(extendReaderWindow([0,1,2,3],1,1,10,4)).toBeUndefined()
   expect(extendReaderWindow([3,4,5,6],-1,3,10,4)).toEqual([2,3,4,5])
 })
})
