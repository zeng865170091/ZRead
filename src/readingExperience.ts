import {chapterIndexOf,type Book,type ReadingHistoryEntry} from './models'
import {locateParagraph} from './readerParagraphs'
export const MAX_HISTORY=200
export function makeHistory(book:Book,openedAt=Date.now(),id:string=crypto.randomUUID()):ReadingHistoryEntry{
  return {id,bookId:book.id,sourceId:book.sourceId,title:book.title,chapterTitle:book.chapters[chapterIndexOf(book,book.position.chapterId)]?.title??'未定位',position:{...book.position},openedAt}
}
export function addHistory(history:ReadingHistoryEntry[],entry:ReadingHistoryEntry):ReadingHistoryEntry[]{
  return [entry,...history.filter(x=>x.id!==entry.id)].slice(0,MAX_HISTORY)
}
export function canOpenHistory(entry:ReadingHistoryEntry,book:Book|undefined):boolean{
  return !!book&&entry.bookId===book.id&&entry.sourceId===book.sourceId&&chapterIndexOf(book,entry.position.chapterId)>=0
}
export function updateHistory(history:ReadingHistoryEntry[],id:string,book:Book):ReadingHistoryEntry[]{
  return history.map(entry=>entry.id===id&&entry.bookId===book.id&&entry.sourceId===book.sourceId?{...entry,chapterTitle:book.chapters[chapterIndexOf(book,book.position.chapterId)]?.title??entry.chapterTitle,position:{...book.position}}:entry)
}
function article(reader:HTMLElement,index:number):HTMLElement|null{
  return reader.querySelector('.reader-chapter[data-chapter-index="'+index+'"] .text')
}
/** Capture the character on the first visible line, without storing novel text
 * or relying on the old layout's pixel height. */
export function captureTextOffset(reader:HTMLElement,index:number):number|undefined{
  const el=article(reader,index)
  if(!el)return undefined
  const rect=el.getBoundingClientRect(),viewport=reader.getBoundingClientRect()
  if(rect.top>=viewport.top+8)return 0
  if(rect.bottom<=viewport.top+8)return undefined
  const x=Math.max(rect.left+2,viewport.left+2),y=Math.min(rect.bottom-1,viewport.top+10)
  const doc=reader.ownerDocument as Document & {caretRangeFromPoint?:(x:number,y:number)=>Range|null;caretPositionFromPoint?:(x:number,y:number)=>{offsetNode:Node;offset:number}|null}
  const range=doc.caretRangeFromPoint?.(x,y)
  const pos=doc.caretPositionFromPoint?.(x,y)
  for(const candidate of [{node:range?.startContainer,offset:range?.startOffset},{node:pos?.offsetNode,offset:pos?.offset}]){
    const node=candidate.node,offset=candidate.offset
    if(!node||node.nodeType!==Node.TEXT_NODE||offset===undefined||!el.contains(node))continue
    if(node.parentElement===el)return offset
    const segment=node.parentElement?.closest<HTMLElement>('.reader-paragraph')
    if(segment&&el.contains(segment))return Number(segment.dataset.start)+offset
  }
  // A viewport beginning in paragraph spacing anchors to the next actual text.
  const next=[...el.querySelectorAll<HTMLElement>('.reader-paragraph')].find(p=>p.getBoundingClientRect().bottom>=y)
  return next?Number(next.dataset.start):undefined
}
export function scrollToTextOffset(reader:HTMLElement,index:number,offset:number):boolean{
  const el=article(reader,index)
  if(!el||!Number.isInteger(offset)||offset<0)return false
  let node=el.firstChild,localOffset=offset
  const segments=[...el.querySelectorAll<HTMLElement>('.reader-paragraph')]
  if(segments.length){
    const found=locateParagraph(segments.map(p=>({start:Number(p.dataset.start),end:Number(p.dataset.end)})),offset)
    if(!found)return false
    const segment=segments[found.index]!
    node=segment.firstChild;localOffset=found.offset
    if(!node){reader.scrollTop+=segment.getBoundingClientRect().top-reader.getBoundingClientRect().top-8;return true}
  }
  if(!node||node.nodeType!==Node.TEXT_NODE||localOffset>(node.textContent?.length??0))return false
  const range=reader.ownerDocument.createRange()
  range.setStart(node,localOffset);range.setEnd(node,Math.min(node.textContent?.length??0,localOffset+1))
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
