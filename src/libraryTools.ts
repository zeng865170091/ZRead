import {bookProgress,recentBooks,chapterIndexOf,type Book,type Bookmark,type Chapter} from './models'
export type ShelfSort='recent'|'title'|'author'|'progress'
export const shelfGroups=(books:Book[])=>[...new Set(books.map(b=>b.group?.trim()||'').filter(Boolean))].sort((a,b)=>a.localeCompare(b,'zh-CN'))
export function filteredBooks(books:Book[],activeId:string,term:string,group:string|null,sort:ShelfSort):Book[]{
 const q=term.trim().toLowerCase()
 const filtered=recentBooks(books.filter(b=>(group===null||(b.group?.trim()||'')===group)&&(!q||(b.title+' '+b.author).toLowerCase().includes(q))),activeId)
 if(sort==='title')filtered.sort((a,b)=>a.title.localeCompare(b.title,'zh-CN'))
 if(sort==='author')filtered.sort((a,b)=>a.author.localeCompare(b.author,'zh-CN')||a.title.localeCompare(b.title,'zh-CN'))
 if(sort==='progress'){const progress=new Map(filtered.map(b=>[b,bookProgress(b)]));filtered.sort((a,b)=>progress.get(b)!-progress.get(a)!)}
 return filtered
}
export function makeBookmark(book:Book,label:string,now=Date.now(),id:string=crypto.randomUUID()):Bookmark{
 const current=book.chapters[chapterIndexOf(book,book.position.chapterId)]
 if(!current)throw new Error('当前章节无法定位')
 if((book.bookmarks?.length??0)>=1000)throw new Error('每本书最多 1000 个书签，请清理不使用的书签')
 return {id,label:label.trim().slice(0,80)||current.title+' · '+Math.round(book.position.ratio*100)+'%',position:{...book.position},createdAt:now}
}
export interface TextMatch {chapterId:string;chapterTitle:string;offset:number;length:number;matched:string;snippet:string}
export const MAX_TEXT_MATCHES=200
export async function searchCachedText(book:Book,term:string,active:()=>boolean=()=>true,readBody?:(chapter:Chapter)=>Promise<string|undefined>):Promise<{matches:TextMatch[];limited:boolean;cached:number}>{
 const q=term.trim().slice(0,100),matches:TextMatch[]=[]
 let cached=0,limited=false
 if(!q)return {matches,limited,cached}
 for(let i=0;i<book.chapters.length;i++){
  if(!active())return {matches:[],limited:false,cached:0}
  const chapter=book.chapters[i]!
  if(limited){if(chapter.cached||chapter.text!==undefined)cached++;continue}
  const text=chapter.text??(chapter.cached&&readBody?await readBody(chapter):undefined)
  if(!active())return {matches:[],limited:false,cached:0}
  if(chapter.cached&&text===undefined&&readBody)throw new Error('独立正文缓存缺失，请清理或恢复后重试')
  if(text!==undefined){
   cached++
   let start=0
   while(!limited){
    const offset=text.indexOf(q,start);if(offset<0)break
    if(matches.length>=MAX_TEXT_MATCHES){limited=true;break}
    matches.push({chapterId:chapter.id,chapterTitle:chapter.title,offset,length:q.length,matched:q,
     snippet:(offset>28?'…':'')+text.slice(Math.max(0,offset-28),offset+q.length+48).replace(/\s+/g,' ')+(offset+q.length+48<text.length?'…':'')})
    start=offset+Math.max(1,q.length)
   }
  }
  // Keep the desktop responsive and allow the new query to cancel old work.
  if(i%32===31)await new Promise<void>(resolve=>setTimeout(resolve,0))
 }
 return active()?{matches,limited,cached}:{matches:[],limited:false,cached:0}
}
