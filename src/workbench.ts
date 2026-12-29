import type {Chapter} from './models'
export const CHAPTER_PAGE_SIZE=100
export const SHELF_PAGE_SIZE=50
export function filteredChapters(chapters:Chapter[],query:string):Chapter[]{
  const key=query.trim().toLowerCase()
  return key?chapters.filter(c=>c.title.toLowerCase().includes(key)):chapters
}
export function pageCount(count:number,size:number):number{return Math.max(1,Math.ceil(count/size))}
export function pageForIndex(index:number,size:number):number{return Math.max(1,Math.floor(Math.max(0,index)/size)+1)}
export function pageItems<T>(items:T[],page:number,size:number):T[]{const safe=Math.max(1,Math.min(pageCount(items.length,size),page));return items.slice((safe-1)*size,safe*size)}
export const clampSidebar=(value:number)=>Math.round(Math.max(220,Math.min(520,Number.isFinite(value)?value:280)))
