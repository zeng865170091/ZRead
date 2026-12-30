import {initialState,type State,type ReaderFont} from './models'
export type ReaderSettings=State['settings']
const number=(v:unknown,fallback:number,min:number,max:number)=>typeof v==='number'&&Number.isFinite(v)?Math.max(min,Math.min(max,v)):fallback
export function normalizeFontName(value:unknown):string{
  return typeof value==='string'&&value.length<=128&&!/[\u0000-\u001f\u007f]/.test(value)?value.trim():''
}
export function normalizePhonePosition(value:unknown):{x:number;y:number}|undefined{
  if(!value||typeof value!=='object')return
  const {x,y}=value as {x:unknown;y:unknown}
  if(typeof x==='number'&&typeof y==='number'&&Number.isFinite(x)&&Number.isFinite(y)&&Math.abs(x)<=100000&&Math.abs(y)<=100000)return {x:Math.round(x),y:Math.round(y)}
}
export function normalizeColor(value:unknown,fallback:string):string{
  return typeof value==='string'&&/^#[0-9a-f]{6}$/i.test(value)?value.toLowerCase():fallback
}
export function normalizeReaderSettings(value:Partial<ReaderSettings>):ReaderSettings{
  const defaults=initialState().settings
  return {
    layout:['workbench','compact','line'].includes(value.layout??'')?value.layout!:defaults.layout,
    theme:['dark','light','warm'].includes(value.theme??'')?value.theme!:defaults.theme,
    font:['mono','sans','serif'].includes(value.font??'')?value.font!:defaults.font,
    fontSize:number(value.fontSize,defaults.fontSize,12,36),
    lineHeight:number(value.lineHeight,defaults.lineHeight,1.2,2.8),
    readerWidth:number(value.readerWidth,defaults.readerWidth,480,1400),
    continuous:typeof value.continuous==='boolean'?value.continuous:defaults.continuous,
    shortcuts:typeof value.shortcuts==='boolean'?value.shortcuts:defaults.shortcuts,
    autoScrollSpeed:number(value.autoScrollSpeed,defaults.autoScrollSpeed,10,180),
    sidebarWidth:number(value.sidebarWidth,defaults.sidebarWidth,220,520),
    phoneWidth:Math.round(number(value.phoneWidth,defaults.phoneWidth,320,560)),phoneHeight:Math.round(number(value.phoneHeight,defaults.phoneHeight,480,960)),phonePosition:normalizePhonePosition(value.phonePosition),systemFont:normalizeFontName(value.systemFont),phoneMinimal:typeof value.phoneMinimal==="boolean"?value.phoneMinimal:defaults.phoneMinimal,
    paragraphSpacing:number(value.paragraphSpacing,defaults.paragraphSpacing,0,24),pageMargin:number(value.pageMargin,defaults.pageMargin,4,64),
    customColors:typeof value.customColors==='boolean'?value.customColors:defaults.customColors,
    readerForeground:normalizeColor(value.readerForeground,defaults.readerForeground),readerBackground:normalizeColor(value.readerBackground,defaults.readerBackground)
  }
}
export function fontCss(font:ReaderFont,systemFont=""):string{
  const selected=normalizeFontName(systemFont)
  const fallback= font==='serif'?'"Noto Serif CJK SC","SimSun",serif':font==='sans'?'"Microsoft YaHei","Noto Sans CJK SC",sans-serif':'Consolas,"Microsoft YaHei","Noto Sans Mono CJK SC",monospace'
  return selected?JSON.stringify(selected)+','+fallback:fallback
}
