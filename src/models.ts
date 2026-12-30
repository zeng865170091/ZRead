export interface Chapter { id: string; title: string; text?: string; url?: string; cached?:boolean; cachedBytes?:number }
export interface Bookmark {id:string;label:string;position:Book['position'];createdAt:number}
export interface Book {
  id: string; title: string; author: string; kind: 'local' | 'online'; format?:'txt'|'epub';
  sourceId?: string; url?: string; chapters: Chapter[]; lastReadAt?: number; group?:string; bookmarks?:Bookmark[];
  position: { chapterId: string; ratio: number; anchor?: 'section'|'text'; offset?:number };
}
export interface SourceHealth {checkedAt:number;durationMs:number;outcome:'result'|'empty'|'error';count:number;message?:string;category?:'timeout'|'network'|'http'|'rule'|'policy'|'other'}
export interface SourceDiagnostic {checkedAt:number;durationMs:number;title:string;stages:{stage:'detail'|'toc'|'content';outcome:'ok'|'error';summary:string}[]}
export interface Source {
  id: string; name: string; group: string; origin: string; enabled: boolean;
  raw: Record<string, unknown>; problems: string[]; health?:SourceHealth; diagnostic?:SourceDiagnostic; scriptAllowed?:boolean;
}
export interface SearchResult { sourceId: string; title: string; author: string; url: string }
export type Layout = 'workbench' | 'compact' | 'line'
export type ReaderFont = 'mono'|'sans'|'serif'
export type ReaderTheme = 'dark'|'light'|'warm'
export interface ReadingHistoryEntry {id:string;bookId:string;sourceId?:string;title:string;chapterTitle:string;position:Book['position'];openedAt:number}
export interface State {
  version: 1; books: Book[]; sources: Source[]; activeBookId: string; history:ReadingHistoryEntry[];
  settings: { layout: Layout; theme: ReaderTheme; fontSize: number; lineHeight: number; continuous: boolean; font:ReaderFont; readerWidth:number; shortcuts:boolean; autoScrollSpeed:number; sidebarWidth:number; phoneWidth:number;phoneHeight:number;phonePosition?:{x:number;y:number};systemFont:string;phoneMinimal:boolean;paragraphSpacing:number;pageMargin:number;customColors:boolean;readerForeground:string;readerBackground:string };
}
export const initialState = (): State => ({
  version: 1, books: [], sources: [], activeBookId: '',history:[],
  settings: { layout: 'workbench', theme: 'dark', fontSize: 17, lineHeight: 1.8, continuous: true, font:'mono',readerWidth:840,shortcuts:true,autoScrollSpeed:45,sidebarWidth:280,phoneWidth:390,phoneHeight:720,systemFont:"",phoneMinimal:true,paragraphSpacing:0,pageMargin:24,customColors:false,readerForeground:"#d4d4d4",readerBackground:"#1e1e1e" }
})

const chapterIndexCache=new WeakMap<Chapter[],{length:number;indices:Map<string,number>}>()
/** Chapter arrays are replaced on directory changes. Guard in-place edits too. */
export function chapterIndexOf(book:Pick<Book,'chapters'>,id:string):number{
  const list=book.chapters
  let cached=chapterIndexCache.get(list),index=cached?.indices.get(id)
  if(cached?.length===list.length&&index!==undefined&&list[index]?.id===id)return index
  if(cached?.length===list.length&&index===undefined){
    // An in-place rename could introduce an ID not recorded in the cache.
    const found=list.findIndex(c=>c.id===id)
    if(found<0)return -1
  }
  const indices=new Map<string,number>()
  list.forEach((c,i)=>{if(!indices.has(c.id))indices.set(c.id,i)})
  cached={length:list.length,indices};chapterIndexCache.set(list,cached)
  return indices.get(id)??-1
}
export function bookProgress(book: Book): number {
  const index = chapterIndexOf(book,book.position.chapterId)
  if (index < 0 || !book.chapters.length) return 0
  const ratio = Number.isFinite(book.position.ratio) ? Math.max(0, Math.min(1, book.position.ratio)) : 0
  return Math.max(0, Math.min(100, Math.round((index + ratio) / book.chapters.length * 100)))
}

export function recentBooks(books: Book[], activeId: string): Book[] {
  return [...books].sort((a,b) => {
    const times = (b.lastReadAt ?? 0) - (a.lastReadAt ?? 0)
    if (times) return times
    return Number(b.id === activeId) - Number(a.id === activeId)
  })
}
