import {initialState,type State,type ReaderFont} from './models'
export type ReaderSettings=State['settings']
const number=(v:unknown,fallback:number,min:number,max:number)=>typeof v==='number'&&Number.isFinite(v)?Math.max(min,Math.min(max,v)):fallback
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
    phoneWidth:Math.round(number(value.phoneWidth,defaults.phoneWidth,320,560)),phoneHeight:Math.round(number(value.phoneHeight,defaults.phoneHeight,480,960))
  }
}
export function fontCss(font:ReaderFont):string{
  return font==='serif'?'"Noto Serif CJK SC","SimSun",serif':font==='sans'?'"Microsoft YaHei","Noto Sans CJK SC",sans-serif':'Consolas,"Microsoft YaHei","Noto Sans Mono CJK SC",monospace'
}
