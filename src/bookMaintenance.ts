import type {Book, Chapter, SearchResult} from './models'
import {hasBody} from './bodyStore'

const normalized=(s:string)=>s.normalize('NFKC').toLowerCase().replace(/\s+/g,' ').trim()
export function matchesKnownBook(a:Pick<Book,'title'|'author'>,b:Pick<SearchResult,'title'|'author'>):boolean{
  return !!normalized(a.title)&&!!normalized(a.author)&&normalized(a.title)===normalized(b.title)&&normalized(a.author)===normalized(b.author)
}
export function refreshDirectory(old:Book,next:Book):{chapters:Chapter[];added:number}{
  if(old.kind!=='online'||next.kind!=='online'||old.sourceId!==next.sourceId||old.url!==next.url||
    normalized(old.title)!==normalized(next.title)||
    (old.author&&next.author&&normalized(old.author)!==normalized(next.author)))throw new Error('新目录书籍身份不一致，原目录保留')
  if(next.chapters.length<old.chapters.length)throw new Error('新目录缩短，原目录保留')
  // Only append. Existing cache and current chapter identity stay tied to the
  // exact same URL, title and ordinal, never to a guessed replacement.
  for(let i=0;i<old.chapters.length;i++){
    const a=old.chapters[i]!,b=next.chapters[i]!
    if(a.id!==b.id||a.url!==b.url||normalized(a.title)!==normalized(b.title))throw new Error('新目录存在改名、换地址或重排，原目录保留')
  }
  const added=next.chapters.length-old.chapters.length
  return {chapters:[...old.chapters,...next.chapters.slice(old.chapters.length).map(c=>({...c,text:undefined,cached:undefined,cachedBytes:undefined}))],added}
}
export function switchBookSource(old:Book,next:Book):Book{
  if(old.kind!=='online'||next.kind!=='online'||old.sourceId===next.sourceId||!matchesKnownBook(old,next))
    throw new Error('候选书源与原书的书名、作者不完全匹配')
  const current=old.chapters.find(c=>c.id===old.position.chapterId)
  if(!current)throw new Error('无法确认原书当前章节')
  const matches=next.chapters.filter(c=>normalized(c.title)===normalized(current.title))
  const originals=old.chapters.filter(c=>normalized(c.title)===normalized(current.title))
  if(!normalized(current.title)||matches.length!==1||originals.length!==1)throw new Error('当前章节名称在新旧目录中无法唯一匹配，保留原书')
  const bookmarks=old.bookmarks?.map(mark=>{
    const prev=old.chapters.find(c=>c.id===mark.position.chapterId)
    if(!prev)throw new Error('原书书签无法定位，保留原书')
    const name=normalized(prev.title)
    const from=old.chapters.filter(c=>normalized(c.title)===name),to=next.chapters.filter(c=>normalized(c.title)===name)
    if(!name||from.length!==1||to.length!==1)throw new Error('部分书签章节无法唯一匹配，保留原书')
    return {...mark,position:{chapterId:to[0]!.id,ratio:0,anchor:'section' as const}}
  })
  // The new edition may have different paragraph lengths. Start from the
  // matched chapter beginning, and do not copy the old source's cached text.
  return {...next,id:old.id,lastReadAt:old.lastReadAt,group:old.group,bookmarks,chapters:next.chapters.map(c=>({...c,text:undefined,cached:undefined,cachedBytes:undefined})),
    position:{chapterId:matches[0]!.id,ratio:0,anchor:'section'}}
}
export const MAX_CACHE_BATCH=500
export function cacheTargets(book:Book,limit:number,start?:number,end?:number):number[]{
  if(book.kind!=='online'||!Number.isInteger(limit)||limit<1)return []
  const current=Math.max(0,book.chapters.findIndex(c=>c.id===book.position.chapterId))
  const from=start===undefined?current:Math.max(0,Math.floor(start))
  const to=end===undefined?book.chapters.length-1:Math.min(book.chapters.length-1,Math.floor(end))
  if(!Number.isFinite(from)||!Number.isFinite(to)||from>to)return []
  const result:number[]=[]
  for(let i=from;i<=to&&result.length<Math.min(limit,MAX_CACHE_BATCH);i++)if(!hasBody(book.chapters[i]!))result.push(i)
  return result
}
export function clearOnlineCache(book:Book,keep:Set<string>):number{
  if(book.kind!=='online')return 0
  let cleared=0
  for(const c of book.chapters)if(hasBody(c)&&!keep.has(c.id)){delete c.text;delete c.cached;delete c.cachedBytes;cleared++}
  return cleared
}
