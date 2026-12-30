import {isTauri} from '@tauri-apps/api/core'
import {getCurrentWindow, currentMonitor, availableMonitors} from '@tauri-apps/api/window'
import {PhysicalPosition,PhysicalSize} from '@tauri-apps/api/dpi'

export interface Size {width:number;height:number}
export interface Point {x:number;y:number}
export interface WorkArea {position:Point;size:Size;scaleFactor:number}
interface Geometry {inner:Size;outer:Size;position:Point;maximized:boolean}
export interface WindowPort {
  fullscreen():Promise<boolean>;maximized():Promise<boolean>;unmaximize():Promise<void>;maximize():Promise<void>
  inner():Promise<Size>;outer():Promise<Size>;position():Promise<Point>
  monitor():Promise<WorkArea|null>;monitors():Promise<WorkArea[]>
  setSize(size:Size):Promise<void>;setPosition(position:Point):Promise<void>
}
export const PHONE_PRESETS=[{width:360,height:640},{width:390,height:720},{width:430,height:800}] as const
const bounded=(n:number,min:number,max:number,fallback:number)=>Math.round(Number.isFinite(n)?Math.max(min,Math.min(max,n)):fallback)
export function normalizePhoneSize(size:Size):Size{
  return {width:bounded(size.width,320,560,390),height:bounded(size.height,480,960,720)}
}
function clamp(n:number,min:number,max:number){return Math.min(Math.max(n,min),Math.max(min,max))}
export function fitPhoneSize(requested:Size,area:WorkArea,frame:Size,preferred?:Point):{size:Size;position:Point;logical:Size}{
  const pref=normalizePhoneSize(requested),scale=area.scaleFactor>0?area.scaleFactor:1
  const maxW=Math.floor(area.size.width-Math.max(0,frame.width)-12*scale),maxH=Math.floor(area.size.height-Math.max(0,frame.height)-12*scale)
  if(maxW<320*scale||maxH<270*scale)throw new Error('当前显示器可用空间不足')
  const size={width:Math.min(Math.round(pref.width*scale),maxW),height:Math.min(Math.round(pref.height*scale),maxH)}
  const position={
    x:Math.round(clamp(preferred?.x??area.position.x+(area.size.width-size.width-Math.max(0,frame.width))/2,area.position.x,area.position.x+area.size.width-size.width-Math.max(0,frame.width))),
    y:Math.round(clamp(preferred?.y??area.position.y+(area.size.height-size.height-Math.max(0,frame.height))/2,area.position.y,area.position.y+area.size.height-size.height-Math.max(0,frame.height)))
  }
  return {size,position,logical:{width:Math.round(size.width/scale),height:Math.round(size.height/scale)}}
}
function overlap(g:Geometry,a:WorkArea):number{
  return Math.max(0,Math.min(g.position.x+g.outer.width,a.position.x+a.size.width)-Math.max(g.position.x,a.position.x))
     *Math.max(0,Math.min(g.position.y+g.outer.height,a.position.y+a.size.height)-Math.max(g.position.y,a.position.y))
}
export function fitRestore(g:Geometry,area:WorkArea):{size:Size;position:Point}{
  const frame={width:Math.max(0,g.outer.width-g.inner.width),height:Math.max(0,g.outer.height-g.inner.height)}
  const size={width:Math.min(g.inner.width,Math.max(1,area.size.width-frame.width)),height:Math.min(g.inner.height,Math.max(1,area.size.height-frame.height))}
  return {size,position:{x:clamp(g.position.x,area.position.x,area.position.x+area.size.width-size.width-frame.width),y:clamp(g.position.y,area.position.y,area.position.y+area.size.height-size.height-frame.height)}}
}
/** Window sizing is scoped to the app's main window, with original size,
 * location and maximized state retained for a reversible session. */
export class PhoneWindowController{
  private original?:Geometry
  constructor(private port:WindowPort){}
  get active(){return !!this.original}
  private async geometry(maximized:boolean):Promise<Geometry>{
    const [inner,outer,position]=await Promise.all([this.port.inner(),this.port.outer(),this.port.position()])
    return {inner,outer,position,maximized}
  }
  async location():Promise<Point>{return this.port.position()}
  async enter(requested:Size,preferred?:Point):Promise<Size>{
    if(this.original)return this.resize(requested)
    if(await this.port.fullscreen())throw new Error('请先退出全屏，再切换手机阅读')
    const max=await this.port.maximized()
    try{
      if(max)await this.port.unmaximize()
      this.original=await this.geometry(max)
      return await this.resize(requested,preferred,true)
    }catch(e){
      if(this.original){try{await this.restore()}catch{/* retain original for a retry */}}
      else if(max){try{await this.port.maximize()}catch{/* surface original error */}}
      throw e
    }
  }
  async resize(requested:Size,preferred?:Point,entering=false):Promise<Size>{
    if(!this.original)throw new Error('尚未进入手机阅读')
    const monitors=preferred?await this.port.monitors():[]
    const saved=preferred&&monitors.find(a=>preferred.x>=a.position.x&&preferred.x<a.position.x+a.size.width&&preferred.y>=a.position.y&&preferred.y<a.position.y+a.size.height)
    const area=saved||(await this.port.monitor()??(await this.port.monitors())[0])
    if(!area)throw new Error('无法获取显示器可用区域')
    if(await this.port.maximized())await this.port.unmaximize()
    const g=await this.geometry(false)
    const fit=fitPhoneSize(requested,area,{width:g.outer.width-g.inner.width,height:g.outer.height-g.inner.height},preferred??(entering?undefined:g.position))
    await this.port.setSize(fit.size);await this.port.setPosition(fit.position)
    return fit.logical
  }
  async restore():Promise<void>{
    const old=this.original;if(!old)return
    if(await this.port.maximized())await this.port.unmaximize()
    const monitors=await this.port.monitors()
    const match=[...monitors].sort((a,b)=>overlap(old,b)-overlap(old,a))[0]
    const area=match&&overlap(old,match)>0?match:await this.port.monitor()??monitors[0]
    if(!area)throw new Error('无法获取显示器，原窗口位置仍已保留')
    const fit=fitRestore(old,area)
    await this.port.setSize(fit.size);await this.port.setPosition(fit.position)
    if(old.maximized)await this.port.maximize()
    this.original=undefined
  }
}
export function nativePhoneWindow():PhoneWindowController|undefined{
  if(!isTauri())return undefined
  const w=getCurrentWindow()
  if(w.label!=='main')return undefined
  const area=(m:Awaited<ReturnType<typeof currentMonitor>>):WorkArea|null=>m?{position:m.workArea.position,size:m.workArea.size,scaleFactor:m.scaleFactor}:null
  return new PhoneWindowController({
    fullscreen:()=>w.isFullscreen(),maximized:()=>w.isMaximized(),unmaximize:()=>w.unmaximize(),maximize:()=>w.maximize(),
    inner:()=>w.innerSize(),outer:()=>w.outerSize(),position:()=>w.outerPosition(),monitor:async()=>area(await currentMonitor()),
    monitors:async()=>(await availableMonitors()).flatMap(m=>{const a=area(m);return a?[a]:[]}),
    setSize:size=>w.setSize(new PhysicalSize(size.width,size.height)),setPosition:p=>w.setPosition(new PhysicalPosition(p.x,p.y))
  })
}

export async function watchNativePhoneMove(callback:(point:Point)=>void):Promise<(()=>void)|undefined>{
  if(!isTauri())return
  const w=getCurrentWindow()
  if(w.label!=='main')return
  return await w.onMoved(e=>callback(e.payload))
}
