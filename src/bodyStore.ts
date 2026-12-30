import type {State,Book,Chapter} from './models'
import {MAX_STATE_BYTES} from './importLimits'
export const hasBody=(chapter:Chapter)=>chapter.text!==undefined||chapter.cached===true
export const bodyKey=(book:Pick<Book,'id'|'sourceId'>,chapter:Pick<Chapter,'id'>)=>JSON.stringify([book.id,book.sourceId??'',chapter.id])
export const bodySize=(text:string)=>new TextEncoder().encode(JSON.stringify(text)).length
export interface BodyUpdate {key:string;text:string;bytes:number}
export interface SplitSnapshot {metadata:State;raw:string;updates:BodyUpdate[];keep:Set<string>}
export function splitSnapshot(state:State):SplitSnapshot{
  const keep=new Set<string>(),updates:BodyUpdate[]=[]
  const books=state.books.map(b=>({...b,chapters:b.chapters.map(c=>{
    const key=bodyKey(b,c),{text,cached,cachedBytes,...meta}=c
    if(!hasBody(c)){
      if(b.kind==='local')throw new Error('本地正文缺失，已中止保存')
      return meta
    }
    if(keep.has(key))throw new Error('章节缓存身份重复')
    keep.add(key)
    const bytes=text!==undefined?bodySize(text):cachedBytes
    if(!Number.isSafeInteger(bytes)||bytes===undefined||bytes<0||bytes>8*1024*1024)throw new Error('正文缓存大小无效')
    if(text!==undefined)updates.push({key,text,bytes})
    return {...meta,cached:true,cachedBytes:bytes}
  })}))
  const metadata={...state,books},raw=JSON.stringify(metadata)
  return {metadata,raw,updates,keep}
}
export function verifyBodyPlan(plan:SplitSnapshot,existing:Map<string,number>,limit=MAX_STATE_BYTES):string[]{
  const up=new Map(plan.updates.map(row=>[row.key,row.bytes]))
  let bytes=new TextEncoder().encode(plan.raw).length
  for(const b of plan.metadata.books)for(const c of b.chapters)if(c.cached){
    const key=bodyKey(b,c),size=up.get(key)??existing.get(key)
    if(size===undefined||size!==c.cachedBytes)throw new Error('独立正文缓存缺失或大小不一致，原数据保留')
    bytes+=size
  }
  if(bytes>limit)throw new Error('本地数据超过 192 MiB，请清理不使用的书籍或缓存')
  return [...existing.keys()].filter(key=>!plan.keep.has(key))
}

/** Keep IPC transfer and in-memory batch bounded, even near size limit. */
export function backupBodyBatches(chapters:readonly Chapter[]):Chapter[][]{
  const batches:Chapter[][]=[];let batch:Chapter[]=[],bytes=0
  for(const chapter of chapters){
    if(chapter.text!==undefined||!chapter.cached)continue
    const size=chapter.cachedBytes??8*1024*1024
    if(batch.length&&(batch.length>=64||bytes+size>12*1024*1024)){batches.push(batch);batch=[];bytes=0}
    batch.push(chapter);bytes+=size
  }
  if(batch.length)batches.push(batch)
  return batches
}
