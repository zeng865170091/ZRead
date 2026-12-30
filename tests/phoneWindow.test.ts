import {describe,it,expect} from 'vitest'
import {fitPhoneSize,fitRestore,normalizePhoneSize,PhoneWindowController,type WindowPort,type WorkArea} from '../src/phoneWindow'
const area:WorkArea={position:{x:0,y:0},size:{width:1920,height:1040},scaleFactor:1}
function mockWindow(){
 let inner={width:1080,height:720},position={x:120,y:80},max=false,full=false,monitor=area,failSize=false
 const log:string[]=[]
 const port:WindowPort={
  fullscreen:async()=>full,maximized:async()=>max,
  unmaximize:async()=>{log.push('unmaximize');max=false},
  maximize:async()=>{log.push('maximize');max=true},
  inner:async()=>({...inner}),outer:async()=>({width:inner.width+16,height:inner.height+40}),position:async()=>({...position}),
  monitor:async()=>monitor,monitors:async()=>[monitor],
  setSize:async next=>{log.push('setSize');if(failSize){failSize=false;throw Error('denied')}inner={...next}},
  setPosition:async next=>{log.push('setPosition');position={...next}}
 }
 return {port,log,read:()=>({inner,position,max}),setMax:(v:boolean)=>{max=v},setFullscreen:(v:boolean)=>{full=v},fail:()=>{failSize=true},moveMonitor:(m:WorkArea)=>{monitor=m}}
}
describe('reversible phone reading window',()=>{
 it('uses logical pixels, scales to DPI, and fits taskbar work area',()=>{
  expect(normalizePhoneSize({width:100,height:10000})).toEqual({width:320,height:960})
  const fit=fitPhoneSize({width:390,height:720},{position:{x:-1600,y:0},size:{width:1600,height:900},scaleFactor:1.25},{width:20,height:50})
  expect(fit.size.width).toBe(488)
  expect(fit.size.height).toBeLessThanOrEqual(835)
  expect(fit.position.x).toBeLessThan(0)
  expect(fit.position.y+fit.size.height+50).toBeLessThan(900)
 })
 it('restores original inner size and position after repeated resize',async()=>{
  const m=mockWindow(),c=new PhoneWindowController(m.port)
  expect(await c.enter({width:390,height:720})).toEqual({width:390,height:720})
  expect(m.read().inner).toEqual({width:390,height:720})
  await c.resize({width:430,height:800});expect(m.read().inner.width).toBe(430)
  await c.restore();expect(m.read()).toEqual({inner:{width:1080,height:720},position:{x:120,y:80},max:false})
  expect(c.active).toBe(false)
 })
 it('restores original maximized state and rejects fullscreen',async()=>{
  const m=mockWindow();m.setMax(true);const c=new PhoneWindowController(m.port)
  await c.enter({width:360,height:640});expect(m.log[0]).toBe('unmaximize')
  await c.restore();expect(m.read().max).toBe(true);expect(m.log.at(-1)).toBe('maximize')
  m.setFullscreen(true);await expect(c.enter({width:390,height:720})).rejects.toThrow(/全屏/)
 })
 it('rolls back failed resize and clamps original geometry after monitor removal',async()=>{
  const m=mockWindow(),c=new PhoneWindowController(m.port)
  m.fail();await expect(c.enter({width:360,height:640})).rejects.toThrow('denied');expect(c.active).toBe(false)
  expect(m.read().inner.width).toBe(1080)
  await c.enter({width:390,height:720})
  m.moveMonitor({position:{x:2000,y:200},size:{width:800,height:600},scaleFactor:1})
  await c.restore();expect(m.read().position.x).toBeGreaterThanOrEqual(2000);expect(m.read().inner.width).toBeLessThanOrEqual(784)
 })
})

it('remembers dragged position, clamps stale monitor geometry and preserves normal window',async()=>{
  const m=mockWindow(),c=new PhoneWindowController(m.port)
  await c.enter({width:360,height:640},{x:1600,y:900})
  const p=await c.location()
  expect(p.x).toBeLessThanOrEqual(1544);expect(p.y).toBeLessThanOrEqual(360)
  await c.resize({width:390,height:720})
  expect((await c.location()).x).toBeLessThanOrEqual(p.x)
  await c.restore();expect(m.read().position).toEqual({x:120,y:80})
})
