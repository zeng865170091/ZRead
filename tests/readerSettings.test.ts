import {describe,it,expect} from 'vitest'
import {normalizeReaderSettings,fontCss} from '../src/readerSettings'
describe('reader settings',()=>{
 it('migrates older settings with sane defaults',()=>{
  const s=normalizeReaderSettings({layout:'compact',theme:'light',fontSize:21,lineHeight:2,continuous:false})
  expect(s).toEqual({layout:'compact',theme:'light',fontSize:21,lineHeight:2,continuous:false,font:'mono',readerWidth:840,shortcuts:true,autoScrollSpeed:45,sidebarWidth:280,phoneWidth:390,phoneHeight:720,phonePosition:undefined,systemFont:"",phoneMinimal:true,paragraphSpacing:0,pageMargin:24,customColors:false,readerForeground:"#d4d4d4",readerBackground:"#1e1e1e"})
 })
 it('clamps invalid values and recognizes ordinary options',()=>{
  const s=normalizeReaderSettings({fontSize:999,lineHeight:NaN,readerWidth:0,font:'serif',theme:'warm',shortcuts:false})
  expect(s.fontSize).toBe(36);expect(s.lineHeight).toBe(1.8);expect(s.readerWidth).toBe(480);expect(fontCss(s.font)).toContain('serif');expect(s.shortcuts).toBe(false)
 })
})

it('persists system font and constrains an imported window location',()=>{
  const s=normalizeReaderSettings({systemFont:'微软雅黑',phonePosition:{x:-100,y:200.4},phoneMinimal:false})
  expect(s.phonePosition).toEqual({x:-100,y:200});expect(s.phoneMinimal).toBe(false)
  expect(fontCss(s.font,s.systemFont)).toMatch(/^"微软雅黑",/)
  expect(fontCss('sans','abc",evil')).toMatch(/^"abc\\"/)
  expect(normalizeReaderSettings({systemFont:'bad\nname',phonePosition:{x:Infinity,y:2}}).systemFont).toBe('')
})

it('normalizes paragraph spacing, margins and custom colors',()=>{
  const s=normalizeReaderSettings({paragraphSpacing:999,pageMargin:-1,customColors:true,readerForeground:'#A1B2C3',readerBackground:'url(x)'})
  expect(s.paragraphSpacing).toBe(24);expect(s.pageMargin).toBe(4);expect(s.readerForeground).toBe('#a1b2c3');expect(s.readerBackground).toBe('#1e1e1e')
})
