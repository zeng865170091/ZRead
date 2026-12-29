import {initialState,type State,type Book,type Chapter,type ReadingHistoryEntry,type Bookmark,type Source} from './models'
import {MAX_STATE_BYTES,MAX_SOURCE_RECORDS,ensureSnapshotCapacity,assertFileSize} from './importLimits'
import {importSources,allowedUrl} from './sources'
import {normalizeReaderSettings} from './readerSettings'

export const MAX_BACKUP_BYTES=MAX_STATE_BYTES+1024*1024
const MAX_BOOKS=10000,MAX_CHAPTERS=200000
type Dict=Record<string,unknown>
const record=(value:unknown,label:string):Dict=>{
  if(!value||typeof value!=='object'||Array.isArray(value))throw new Error(label+' 格式错误')
  return value as Dict
}
function string(value:unknown,label:string,max:number,empty=false):string{
  if(typeof value!=='string'||value.length>max||(!empty&&!value.trim()))throw new Error(label+' 格式或长度错误')
  return value
}
const optString=(value:unknown,label:string,max:number)=>value===undefined?undefined:string(value,label,max,true)
function array(value:unknown,label:string,max:number):unknown[]{
  if(!Array.isArray(value)||value.length>max)throw new Error(label+' 数量或格式错误')
  return value
}
function dateNumber(value:unknown,label:string):number{
  if(typeof value!=='number'||!Number.isSafeInteger(value)||value<0)throw new Error(label+' 时间无效')
  return value
}
function position(value:unknown):Book['position']{
  const p=record(value,'阅读位置'),chapterId=string(p.chapterId,'阅读章节',16384)
  if(typeof p.ratio!=='number'||!Number.isFinite(p.ratio)||p.ratio<0||p.ratio>1)throw new Error('阅读比例无效')
  const result:Book['position']={chapterId,ratio:p.ratio}
  if(p.anchor==='section')result.anchor='section'
  else if(p.anchor==='text'){
    if(typeof p.offset!=='number'||!Number.isInteger(p.offset)||p.offset<0||p.offset>2097152)throw new Error('文字锚点无效')
    result.anchor='text';result.offset=p.offset
  }else if(p.anchor!==undefined)throw new Error('阅读锚点无效')
  return result
}
function validateBookmarks(value:unknown,chapterIds:Set<string>):Bookmark[]|undefined{
  if(value===undefined)return undefined
  const seen=new Set<string>()
  return array(value,'书签',1000).map(item=>{
    const b=record(item,'书签'),id=string(b.id,'书签标识',128),p=position(b.position)
    if(seen.has(id)||!chapterIds.has(p.chapterId))throw new Error('书签重复或章节不存在')
    seen.add(id);return {id,label:string(b.label,'书签名称',4096,true),position:p,createdAt:dateNumber(b.createdAt,'书签')}
  })
}
function validateSources(value:unknown):Source[]{
  const originals=array(value,'书源',MAX_SOURCE_RECORDS)
  const rawRows=originals.map(item=>{
    const s=record(item,'书源'),raw=record(s.raw,'书源规则')
    const id=string(s.id,'书源地址',12000)
    if(typeof raw.bookSourceUrl!=='string'||raw.bookSourceUrl.trim()!==id||typeof s.enabled!=='boolean')throw new Error('书源地址或启停状态不一致')
    // Restore only rule data; prior JS grants, health and diagnostics are not trusted.
    return {...raw,bookSourceName:string(s.name,'书源名称',4096),bookSourceGroup:string(s.group,'书源分组',4096,true),enabled:s.enabled}
  })
  if(!rawRows.length)return []
  const parsed=importSources(JSON.stringify(rawRows))
  if(parsed.rejected||parsed.duplicates||parsed.sources.length!==originals.length)throw new Error('备份中存在无效或重复书源')
  return parsed.sources
}
function validateHistory(value:unknown,bookIds:Set<string>):ReadingHistoryEntry[]{
  if(value===undefined)return []
  const ids=new Set<string>()
  return array(value,'阅读历史',200).map(item=>{
    const h=record(item,'阅读历史'),id=string(h.id,'历史标识',128),bookId=string(h.bookId,'历史书籍',128)
    if(ids.has(id)||!bookIds.has(bookId))throw new Error('阅读历史标识重复或书籍已不存在')
    ids.add(id)
    return {id,bookId,sourceId:optString(h.sourceId,'历史来源',12000),title:string(h.title,'历史书名',4096),chapterTitle:string(h.chapterTitle,'历史章节',4096,true),position:position(h.position),openedAt:dateNumber(h.openedAt,'历史')}
  })
}
export interface BackupEnvelope {format:'zread-backup';version:1;exportedAt:number;state:State}
export function createBackup(state:State,at=Date.now()):BackupEnvelope{
  ensureSnapshotCapacity(state)
  return {format:'zread-backup',version:1,exportedAt:at,state}
}
export function sourceExport(sources:Source[]):Record<string,unknown>[]{
  return sources.map(s=>{
    const raw={...s.raw,bookSourceName:s.name,bookSourceGroup:s.group,enabled:s.enabled}
    delete (raw as Dict).scriptAllowed
    return raw
  })
}
export function parseBackup(text:string):State{
  assertFileSize(new Blob([text]).size,MAX_BACKUP_BYTES,'备份文件')
  const envelope=record(JSON.parse(text),'备份')
  if(envelope.format!=='zread-backup'||envelope.version!==1)throw new Error('不是受支持的 ZRead 备份格式')
  dateNumber(envelope.exportedAt,'备份')
  const raw=record(envelope.state,'备份数据')
  if(raw.version!==1)throw new Error('不支持的数据库格式')
  const sources=validateSources(raw.sources),sourceById=new Map(sources.map(s=>[s.id,s]))
  const bookIds=new Set<string>();let totalChapters=0
  const books=array(raw.books,'书籍',MAX_BOOKS).map(item=>{
    const b=record(item,'书籍'),id=string(b.id,'书籍标识',128)
    if(bookIds.has(id))throw new Error('书籍标识重复')
    bookIds.add(id)
    if(b.kind!=='local'&&b.kind!=='online')throw new Error('书籍类型无效')
    const sourceId=optString(b.sourceId,'书籍来源',12000),url=optString(b.url,'书籍地址',12000)
    let origin=''
    if(b.kind==='online'){
      if(!sourceId||!url)throw new Error('在线书籍缺少来源')
      origin=sourceById.get(sourceId)?.origin??new URL(sourceId).origin
      allowedUrl(origin,url)
    }
    const chapterIds=new Set<string>()
    const chapters=array(b.chapters,'章节',50000).map((item):Chapter=>{
      const c=record(item,'章节'),chapterId=string(c.id,'章节标识',16384),chapterUrl=optString(c.url,'章节地址',12000)
      if(chapterIds.has(chapterId))throw new Error('章节标识重复')
      chapterIds.add(chapterId);if(++totalChapters>MAX_CHAPTERS)throw new Error('总章节数量超限')
      const body=c.text===undefined?undefined:string(c.text,'正文',2097152,true)
      if(b.kind==='local'&&body===undefined)throw new Error('本地书缺少正文')
      if(b.kind==='online'){if(!chapterUrl)throw new Error('在线章节缺少地址');allowedUrl(origin,chapterUrl)}
      return {id:chapterId,title:string(c.title,'章节标题',4096,true),text:body,url:chapterUrl}
    })
    const p=position(b.position)
    if(!chapters.length||!chapterIds.has(p.chapterId))throw new Error('书籍阅读位置对应章节不存在')
    const format:Book['format']=b.format==='txt'||b.format==='epub'?b.format:undefined
    return {id,title:string(b.title,'书名',4096),author:string(b.author,'作者',4096,true),kind:b.kind as Book['kind'],format,sourceId,url,chapters,position:p,
      group:optString(b.group,'书架分组',80),bookmarks:validateBookmarks(b.bookmarks,chapterIds),lastReadAt:b.lastReadAt===undefined?undefined:dateNumber(b.lastReadAt,'最近阅读')}
  })
  const activeBookId=string(raw.activeBookId,'活动书籍',128,true)
  if(activeBookId&&!bookIds.has(activeBookId))throw new Error('活动书籍不存在')
  const state:State={...initialState(),books,sources,activeBookId,history:validateHistory(raw.history,bookIds),settings:normalizeReaderSettings(record(raw.settings,'阅读设置'))}
  ensureSnapshotCapacity(state)
  return state
}
