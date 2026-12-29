import type {Book,State} from './models'
export interface ReadingProgress {bookId:string;position:Book['position'];lastReadAt?:number}
export interface ReadingOverlay {activeBookId:string;items:ReadingProgress[]}
export function readingProgress(book:Book):ReadingProgress{
  return {bookId:book.id,position:{...book.position},lastReadAt:book.lastReadAt}
}
export function updateReadingOverlay(overlay:ReadingOverlay|undefined,value:ReadingProgress):ReadingOverlay{
  return {activeBookId:value.bookId,items:[...(Array.isArray(overlay?.items)?overlay.items:[]).filter(p=>p&&typeof p.bookId==='string'&&p.bookId!==value.bookId),value]}
}
export function mergeReadingOverlay(state:State,overlay:ReadingOverlay|undefined):State{
  if(!overlay||!Array.isArray(overlay.items))return state
  const items=new Map(overlay.items.filter(x=>x&&typeof x.bookId==='string').map(x=>[x.bookId,x]))
  for(const b of state.books){
    const r=items.get(b.id),p=r?.position
    if(!p||!b.chapters.some(c=>c.id===p.chapterId)||!Number.isFinite(p.ratio)||p.ratio<0||p.ratio>1||(p.anchor!==undefined&&p.anchor!=='section'&&p.anchor!=='text')||(p.anchor==='text'&&(!Number.isInteger(p.offset)||p.offset!<0||p.offset!>2097152)))continue
    b.position={...p}
    if(Number.isFinite(r.lastReadAt)&&r.lastReadAt!>=0)b.lastReadAt=r.lastReadAt
  }
  if(state.books.some(b=>b.id===overlay.activeBookId))state.activeBookId=overlay.activeBookId
  return state
}
