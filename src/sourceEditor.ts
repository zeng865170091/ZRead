import {importSources,openOnlineBook,loadChapter,type OnlineStage} from './sources'
import type {Source,SearchResult,SourceDiagnostic} from './models'
import type {RequestOptions} from './legado/requests'
export const MAX_EDIT_BYTES=1024*1024
export function parseEditedSource(value:string,existing?:Source):Source{
  if(new TextEncoder().encode(value).length>MAX_EDIT_BYTES)throw new Error('单个编辑书源超过 1 MiB，请使用文件导入')
  const parsed:unknown=JSON.parse(value)
  if(!parsed||typeof parsed!=='object'||Array.isArray(parsed))throw new Error('需要一个书源 JSON 对象')
  const result=importSources(value)
  if(result.sources.length!==1||result.rejected)throw new Error('书源名称或地址无效')
  const source=result.sources[0]!
  if(existing&&source.id!==existing.id)throw new Error('已有书源地址不可直接改变，请新建书源，避免破坏书籍关联')
  return {...source,enabled:(existing?.enabled??source.enabled)&&!source.problems.length}
}
export function sourceEditorText(source:Source){
  return JSON.stringify({...source.raw,bookSourceName:source.name,bookSourceGroup:source.group,enabled:source.enabled},null,2)
}
export const newSourceTemplate=()=>JSON.stringify({
  bookSourceName:'新书源',bookSourceUrl:'https://source.example',bookSourceGroup:'',
  enabled:false,searchUrl:'/search?q={{key}}',
  ruleSearch:{bookList:'@css:.result',name:'@css:.title@text',author:'@css:.author@text',bookUrl:'@css:a@href'},
  ruleBookInfo:{name:'@css:h1@text',tocUrl:'@css:.toc@href'},
  ruleToc:{chapterList:'@css:.chapter',chapterName:'@text',chapterUrl:'@href'},
  ruleContent:{content:'@css:#content@text'}
},null,2)
export async function diagnoseSource(source:Source,result:SearchResult,fetch:(origin:string,url:string,options?:RequestOptions)=>Promise<string>):Promise<SourceDiagnostic>{
  const started=performance.now(),stages:SourceDiagnostic['stages']=[]
  let nextStage:'detail'|'toc'|'content'='detail'
  try{
    if(result.sourceId!==source.id)throw new Error('测试候选与书源不匹配')
    const current={...source,enabled:true}
    const book=await openOnlineBook(current,result,fetch,(stage:OnlineStage,summary)=>{
      stages.push({stage,outcome:'ok',summary:summary.slice(0,300)})
      nextStage=stage==='detail'?'toc':'content'
    })
    const chapter=book.chapters[0]!
    const body=await loadChapter(current,chapter,fetch,book.chapters[1]?.url,book.chapters.flatMap(c=>c.url?[c.url]:[]))
    stages.push({stage:'content',outcome:'ok',summary:chapter.title.slice(0,120)+' · '+body.length+' 字符（不保存正文）'})
  }catch(e){stages.push({stage:nextStage,outcome:'error',summary:String(e instanceof Error?e.message:e).slice(0,300)})}
  return {checkedAt:Date.now(),durationMs:Math.round(performance.now()-started),title:result.title.slice(0,120),stages}
}
