import type {Book,ReadingHistoryEntry} from './models'
export const MAX_HISTORY=200
export function makeHistory(book:Book,openedAt=Date.now(),id:string=crypto.randomUUID()):ReadingHistoryEntry{
  return {id,bookId:book.id,sourceId:book.sourceId,title:book.title,chapterTitle:book.chapters.find(c=>c.id===book.position.chapterId)?.title??'未定位',position:{...book.position},openedAt}
}
export function addHistory(history:ReadingHistoryEntry[],entry:ReadingHistoryEntry):ReadingHistoryEntry[]{
  return [entry,...history.filter(x=>x.id!==entry.id)].slice(0,MAX_HISTORY)
}
export function canOpenHistory(entry:ReadingHistoryEntry,book:Book|undefined):boolean{
  return !!book&&entry.bookId===book.id&&entry.sourceId===book.sourceId&&book.chapters.some(c=>c.id===entry.position.chapterId)
}
export function updateHistory(history:ReadingHistoryEntry[],id:string,book:Book):ReadingHistoryEntry[]{
  return history.map(entry=>entry.id===id&&entry.bookId===book.id&&entry.sourceId===book.sourceId?{...entry,chapterTitle:book.chapters.find(c=>c.id===book.position.chapterId)?.title??entry.chapterTitle,position:{...book.position}}:entry)
}
function article(reader:HTMLElement,index:number):HTMLElement|null{
  return reader.querySelector('.reader-chapter[data-chapter-index="'+index+'"] .text')
}
/** Capture the character on the first visible line, without storing novel text
 * or relying on the old layout's pixel height. */
export function captureTextOffset(reader:HTMLElement,index:number):number|undefined{
  const el=article(reader,index),node=el?.firstChild
  if(!el||!node||node.nodeType!==Node.TEXT_NODE)return undefined
  const rect=el.getBoundingClientRect(),viewport=reader.getBoundingClientRect()
  if(rect.top>=viewport.top+8)return 0
  if(rect.bottom<=viewport.top+8)return undefined
  const x=Math.max(rect.left+2,viewport.left+2),y=Math.min(rect.bottom-1,viewport.top+10)
  const doc=reader.ownerDocument as Document & {caretRangeFromPoint?:(x:number,y:number)=>Range|null;caretPositionFromPoint?:(x:number,y:number)=>{offsetNode:Node;offset:number}|null}
  const range=doc.caretRangeFromPoint?.(x,y)
  if(range?.startContainer===node)return range.startOffset
  const pos=doc.caretPositionFromPoint?.(x,y)
  if(pos?.offsetNode===node)return pos.offset
  return undefined
}
export function scrollToTextOffset(reader:HTMLElement,index:number,offset:number):boolean{
  const el=article(reader,index),node=el?.firstChild
  if(!node||node.nodeType!==Node.TEXT_NODE||!Number.isInteger(offset)||offset<0||offset>(node.textContent?.length??0))return false
  const range=reader.ownerDocument.createRange()
  range.setStart(node,offset);range.setEnd(node,Math.min(node.textContent?.length??0,offset+1))
  const rect=range.getBoundingClientRect()
  if(!rect.height)return false
  reader.scrollTop+=rect.top-reader.getBoundingClientRect().top-8
  return true
}
export function autoScrollDelta(speed:number,elapsedMs:number,remainder:number):{pixels:number;remainder:number}{
  const total=Math.max(10,Math.min(180,speed))*Math.max(0,Math.min(100,elapsedMs))/1000+remainder
  const pixels=Math.floor(total)
  return {pixels,remainder:total-pixels}
}
