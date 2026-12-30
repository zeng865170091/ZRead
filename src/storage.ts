import {withReadRetry} from './networkRetry'
import { invoke, isTauri } from '@tauri-apps/api/core'
import { initialState, type State,type Book,type Chapter } from './models'
import { recheckSource } from './sources'
import {normalizeReaderSettings} from './readerSettings'
import {mergeReadingOverlay,updateReadingOverlay,type ReadingProgress,type ReadingOverlay} from './readingProgress'
import {bodyKey,splitSnapshot,verifyBodyPlan} from './bodyStore'
import type {RequestOptions} from './legado/requests'
let dbPromise: Promise<IDBDatabase> | undefined
function db(): Promise<IDBDatabase> {
  if (!dbPromise) dbPromise = new Promise((resolve, reject) => {
    const request = indexedDB.open('zread-dev', 2)
    request.onupgradeneeded = () => {
      const d=request.result
      if(!d.objectStoreNames.contains('app'))d.createObjectStore('app')
      if(!d.objectStoreNames.contains('chapterBodies'))d.createObjectStore('chapterBodies')
      if(!d.objectStoreNames.contains('chapterSizes'))d.createObjectStore('chapterSizes')
      // The versionchange transaction is atomic, including progress overlays.
      const tx=request.transaction!
      const app=tx.objectStore('app'),state=app.get('state'),reading=app.get('reading')
      let count=0
      const migrate=()=>{
        if(++count!==2||!state.result)return
        try{
          const parsed=mergeReadingOverlay(JSON.parse(state.result) as State,reading.result)
          if(!parsed.books.some(b=>b.chapters.some(c=>c.text!==undefined)))return
          const plan=splitSnapshot(parsed);verifyBodyPlan(plan,new Map())
          const bodies=tx.objectStore('chapterBodies'),sizes=tx.objectStore('chapterSizes')
          for(const row of plan.updates){bodies.put(row.text,row.key);sizes.put(row.bytes,row.key)}
          app.put(plan.raw,'state');app.delete('reading')
        }catch{tx.abort()}
      }
      state.onsuccess=migrate;reading.onsuccess=migrate
    }
    request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error);request.onblocked=()=>reject(new Error('请关闭其他 ZRead 窗口后重新开启'))
  })
  return dbPromise
}
export async function loadState(): Promise<State> {
  let raw: string | null
  let overlay:ReadingOverlay|undefined
  if (isTauri()) raw = await invoke<string | null>('load_state')
  else {
    const d = await db()
    const values=await new Promise<{raw:string|null;overlay?:ReadingOverlay}>((resolve,reject)=>{
      const tx=d.transaction('app'),store=tx.objectStore('app')
      const state=store.get('state'),progress=store.get('reading')
      tx.oncomplete=()=>resolve({raw:state.result??null,overlay:progress.result})
      tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error)
    })
    raw=values.raw;overlay=values.overlay
  }
  if (!raw) return initialState()
  const parsed = JSON.parse(raw) as State
  if (parsed.version !== 1 || !Array.isArray(parsed.books) || !Array.isArray(parsed.sources) || !parsed.settings) throw new Error('数据格式不兼容')
  const state=mergeReadingOverlay({ ...initialState(), ...parsed, sources: parsed.sources.map(recheckSource), history:Array.isArray(parsed.history)?parsed.history.slice(0,200):[],settings: normalizeReaderSettings(parsed.settings) },overlay)
  // Legacy browser data migrates in one IndexedDB transaction. Native SQLite
  // runs the same migration before returning metadata from load_state.
  if(!isTauri()&&state.books.some(b=>b.chapters.some(c=>c.text!==undefined)))throw new Error('旧正文迁移未完成，已保护原数据')
  return state
}
export async function saveState(state: State|string): Promise<void> {
  const raw = typeof state==='string'?state:JSON.stringify(state)
  if (isTauri()) { await invoke('save_state', { value: raw }); return }
  const plan=splitSnapshot(typeof state==='string'?JSON.parse(raw) as State:state)
  const d=await db()
  await new Promise<void>((resolve,reject)=>{
    const tx=d.transaction(['app','chapterBodies','chapterSizes'],'readwrite'),meta=tx.objectStore('app'),bodies=tx.objectStore('chapterBodies'),sizes=tx.objectStore('chapterSizes')
    const keys=sizes.getAllKeys(),values=sizes.getAll()
    let readyCount=0,failed:unknown
    const apply=()=>{
      if(++readyCount!==2)return
      try{
        const existing=new Map(keys.result.map((k,i)=>[String(k),values.result[i] as number]))
        const remove=verifyBodyPlan(plan,existing)
        for(const key of remove){bodies.delete(key);sizes.delete(key)}
        for(const row of plan.updates){bodies.put(row.text,row.key);sizes.put(row.bytes,row.key)}
        meta.put(plan.raw,'state');meta.delete('reading')
      }catch(e){failed=e;tx.abort()}
    }
    keys.onsuccess=apply;values.onsuccess=apply
    tx.oncomplete=()=>resolve();tx.onerror=()=>reject(failed??tx.error);tx.onabort=()=>reject(failed??tx.error??new Error('保存已取消'))
  })
}
/** Small independent reading updates. The full snapshot atomically clears older overlays. */
export async function saveReadingProgress(value:ReadingProgress):Promise<void>{
  if(isTauri()){await invoke('save_reading_progress',{value});return}
  const d=await db()
  await new Promise<void>((resolve,reject)=>{
    const tx=d.transaction('app','readwrite'),store=tx.objectStore('app'),request=store.get('reading')
    request.onsuccess=()=>store.put(updateReadingOverlay(request.result,value),'reading')
    tx.oncomplete=()=>resolve();tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error)
  })
}
export async function loadChapterBody(book:Pick<Book,'id'|'sourceId'>,chapter:Pick<Chapter,'id'>):Promise<string|undefined>{
  if(isTauri())return (await invoke<string|null>('load_chapter_body',{bookId:book.id,sourceId:book.sourceId??'',chapterId:chapter.id}))??undefined
  const d=await db()
  return new Promise((resolve,reject)=>{
    const request=d.transaction('chapterBodies').objectStore('chapterBodies').get(bodyKey(book,chapter))
    request.onsuccess=()=>resolve(typeof request.result==='string'?request.result:undefined);request.onerror=()=>reject(request.error)
  })
}
export async function loadChapterBodies(book:Pick<Book,'id'|'sourceId'>,chapters:readonly Pick<Chapter,'id'>[]):Promise<(string|undefined)[]>{
  if(chapters.length>64)throw new Error('单次正文读取最多 64 章')
  if(isTauri())return (await invoke<(string|null)[]>('load_chapter_bodies',{bookId:book.id,sourceId:book.sourceId??'',chapterIds:chapters.map(c=>c.id)})).map(v=>v??undefined)
  const d=await db()
  return new Promise((resolve,reject)=>{
    const tx=d.transaction('chapterBodies'),store=tx.objectStore('chapterBodies')
    const values=chapters.map(c=>store.get(bodyKey(book,c)))
    tx.oncomplete=()=>resolve(values.map(r=>typeof r.result==='string'?r.result:undefined))
    tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error)
  })
}
export async function fetchHtml(origin: string, url: string,request?:RequestOptions,active=()=>true): Promise<string> {
  if (!isTauri()) throw new Error('浏览器预览只支持离线阅读；在线书源请使用桌面版')
  return withReadRetry(()=>invoke<string>('fetch_html', { origin, url, request }),request,active)
}
