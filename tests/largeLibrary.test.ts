import {it,expect} from 'vitest'
import {initialState,chapterIndexOf,bookProgress,type Book} from '../src/models'
import {filteredBooks} from '../src/libraryTools'
import {createBackup,parseBackup} from '../src/backup'
import {splitSnapshot,verifyBodyPlan,bodyKey,backupBodyBatches} from '../src/bodyStore'
it('reindexes replaced/in-place chapter arrays and preserves shelf progress ordering',()=>{
 const b:Book={id:'b',kind:'local',title:'b',author:'',chapters:[{id:'a',title:'一'},{id:'c',title:'二'}],position:{chapterId:'c',ratio:.2}}
 expect(chapterIndexOf(b,'c')).toBe(1)
 b.chapters.reverse();expect(chapterIndexOf(b,'c')).toBe(0)
 b.chapters[0]!.id='new';expect(chapterIndexOf(b,'new')).toBe(0)
 b.chapters=[...b.chapters,{id:'end',title:'末'}];expect(chapterIndexOf(b,'end')).toBe(2)
 expect(chapterIndexOf(b,'missing')).toBe(-1)
})
it('roundtrips 120 books / 36,000 chapters, position, text and settings; rejects damaged backup',()=>{
 const state=initialState()
 state.settings.systemFont='微软雅黑';state.settings.paragraphSpacing=8;state.settings.phonePosition={x:120,y:240}
 state.books=Array.from({length:120},(_,i)=>({
  id:'book-'+i,kind:'local',title:'合成书 '+i,author:'作者',format:'txt',
  chapters:Array.from({length:300},(_,j)=>({id:'c-'+j,title:'合成章 '+j,text:('合成内容 '+i+':'+j+'\n').repeat(12)})),
  position:{chapterId:'c-'+(i+100),ratio:.3,anchor:'text',offset:5},group:'组'+i%3,
  bookmarks:[{id:'mark',label:'书签',position:{chapterId:'c-15',ratio:.1,anchor:'text',offset:3},createdAt:1}]
 }))
 state.activeBookId='book-119'
 const ordered=filteredBooks(state.books,state.activeBookId,'',null,'progress')
 expect(bookProgress(ordered[0]!)).toBeGreaterThanOrEqual(bookProgress(ordered.at(-1)!))
 const full=JSON.stringify(createBackup(state,1))
 const restored=parseBackup(full)
 expect(restored.books).toHaveLength(120);expect(restored.books.reduce((sum,b)=>sum+b.chapters.length,0)).toBe(36000)
 expect(restored.books.at(-1)?.chapters.at(-1)?.text).toBe(state.books.at(-1)?.chapters.at(-1)?.text)
 expect(restored.books[55]?.position).toEqual(state.books[55]?.position)
 expect(restored.books[55]?.bookmarks).toEqual(state.books[55]?.bookmarks)
 expect(restored.settings).toEqual(state.settings)
 const split=splitSnapshot(restored)
 expect(split.updates).toHaveLength(36000)
 expect(verifyBodyPlan(split,new Map())).toEqual([])
 const sizes=new Map(split.updates.map(row=>[row.key,row.bytes]));const lean=splitSnapshot(split.metadata)
 expect(lean.updates).toHaveLength(0);expect(verifyBodyPlan(lean,sizes)).toEqual([])
 sizes.delete(bodyKey(restored.books[119]!,restored.books[119]!.chapters[299]!))
 expect(()=>verifyBodyPlan(lean,sizes)).toThrow('缺失')
 const damaged=JSON.parse(full);delete damaged.state.books[119].chapters[299].text
 expect(()=>parseBackup(JSON.stringify(damaged))).toThrow('本地书缺少正文')
},60000)

it('caps backup IPC batches by chapter count and byte size',()=>{
 const chapters=Array.from({length:130},(_,i)=>({id:String(i),title:'fixture',cached:true,cachedBytes:100}))
 expect(backupBodyBatches(chapters).map(b=>b.length)).toEqual([64,64,2])
 expect(backupBodyBatches([{...chapters[0]!,cachedBytes:8*1024*1024},{...chapters[1]!,cachedBytes:8*1024*1024}]).map(x=>x.length)).toEqual([1,1])
 expect(backupBodyBatches([{...chapters[0]!,text:'already loaded'}])).toEqual([])
})
