import {describe,it,expect} from 'vitest'
import {createBackup,parseBackup,sourceExport} from '../src/backup'
import {initialState,type Book} from '../src/models'
import {importSources,recheckSource} from '../src/sources'
import {makeHistory} from '../src/readingExperience'
const make=()=>{
 const state=initialState(),b:Book={id:'book',title:'本地',author:'作者',kind:'local',format:'txt',chapters:[{id:'c1',title:'一',text:'合成正文'}],position:{chapterId:'c1',ratio:.3,anchor:'text',offset:2},bookmarks:[{id:'mark',label:'标记',position:{chapterId:'c1',ratio:.3},createdAt:10}]}
 const raw={bookSourceName:'源',bookSourceUrl:'https://example.org',bookSourceGroup:'组',scriptAllowed:true,searchUrl:'@js:"/search?q="+encodeURIComponent(key)',ruleSearch:{bookList:'@json:$.list[*]',name:'@json:$.title',bookUrl:'@json:$.url'},ruleToc:{chapterList:'@json:$.chapters[*]',chapterName:'@json:$.title',chapterUrl:'@json:$.url'},ruleContent:{content:'@json:$.text'}}
 const src=recheckSource({...importSources(JSON.stringify(raw)).sources[0]!,scriptAllowed:true,enabled:true})
 state.books=[b];state.activeBookId=b.id;state.history=[makeHistory(b,100,'history')];state.sources=[src];return state
}
describe('local backup and source export',()=>{
 it('restores full text, positions, history, bookmarks, settings but never grants script authorization',()=>{
  const original=make(),data=JSON.stringify(createBackup(original,1000)),restored=parseBackup(data)
  expect(restored.books[0]?.chapters[0]?.text).toBe('合成正文');expect(restored.books[0]?.position).toEqual(original.books[0]?.position)
  expect(restored.books[0]?.bookmarks).toEqual(original.books[0]?.bookmarks);expect(restored.history[0]?.id).toBe('history')
  expect(restored.activeBookId).toBe('book');expect(restored.settings).toEqual(original.settings)
  expect(restored.sources[0]?.scriptAllowed).toBeUndefined();expect(restored.sources[0]?.enabled).toBe(false)
  expect(original.sources[0]?.enabled).toBe(true)
 })
 it('exports Legado configs only, strips local JS permission',()=>{
  const original=make(),out=sourceExport(original.sources)
  expect(out[0]?.bookSourceGroup).toBe('组');expect(out[0]?.scriptAllowed).toBeUndefined()
  expect((out[0] as any)?.raw).toBeUndefined()
 })
 it('rejects invalid or duplicate books, invalid positions and missing local content',()=>{
  const data=createBackup(make(),1000);data.state.books.push({...data.state.books[0]!})
  expect(()=>parseBackup(JSON.stringify(data))).toThrow(/重复/)
  const d=createBackup(make(),1000);d.state.books[0]!.position.chapterId='missing'
  expect(()=>parseBackup(JSON.stringify(d))).toThrow(/章节不存在/)
  const broken=createBackup(make(),1000);delete broken.state.books[0]!.chapters[0]!.text
  expect(()=>parseBackup(JSON.stringify(broken))).toThrow(/缺少正文/)
  expect(()=>parseBackup(JSON.stringify({format:'foreign',version:1}))).toThrow(/备份格式/)
 })
 it('rejects cross-origin/credential online links before restoring',()=>{
  const data=createBackup(make(),1000)
  const b=data.state.books[0]!;b.kind='online';b.sourceId='https://example.org';b.url='https://other.example/book';b.chapters[0]!.url='https://example.org/chapter'
  expect(()=>parseBackup(JSON.stringify(data))).toThrow(/同源/)
  b.url='https://example.org/book';b.chapters[0]!.url='https://example.org/chapter?token=bad'
  expect(()=>parseBackup(JSON.stringify(data))).toThrow(/凭据/)
 })
})
