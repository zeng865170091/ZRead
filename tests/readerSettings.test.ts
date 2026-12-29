import {describe,it,expect} from 'vitest'
import {normalizeReaderSettings,fontCss} from '../src/readerSettings'
describe('reader settings',()=>{
 it('migrates older settings with sane defaults',()=>{
  const s=normalizeReaderSettings({layout:'compact',theme:'light',fontSize:21,lineHeight:2,continuous:false})
  expect(s).toEqual({layout:'compact',theme:'light',fontSize:21,lineHeight:2,continuous:false,font:'mono',readerWidth:840,shortcuts:true,autoScrollSpeed:45,sidebarWidth:280,phoneWidth:390,phoneHeight:720})
 })
 it('clamps invalid values and recognizes ordinary options',()=>{
  const s=normalizeReaderSettings({fontSize:999,lineHeight:NaN,readerWidth:0,font:'serif',theme:'warm',shortcuts:false})
  expect(s.fontSize).toBe(36);expect(s.lineHeight).toBe(1.8);expect(s.readerWidth).toBe(480);expect(fontCss(s.font)).toContain('serif');expect(s.shortcuts).toBe(false)
 })
})
