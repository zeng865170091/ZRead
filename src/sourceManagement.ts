import type {Source,SearchResult} from './models'

export type SourceState='all'|'enabled'|'disabled'|'unsupported'|'healthy'|'failed'|'untested'|'empty'
export const ALL_GROUPS=''
export const UNGROUPED='__ungrouped__'
export function groupsOf(source:Source):string[]{
  const values=source.group.split(/[;,；，\n]/).map(s=>s.trim()).filter(Boolean)
  return values.length?[...new Set(values)]:[UNGROUPED]
}
export function groupOptions(sources:Source[]):{id:string;label:string;count:number}[]{
  const counts=new Map<string,number>()
  for(const source of sources)for(const group of groupsOf(source))counts.set(group,(counts.get(group)??0)+1)
  return [...counts].map(([id,count])=>({id,label:id===UNGROUPED?'未分组':id,count})).sort((a,b)=>a.label.localeCompare(b.label,'zh-CN'))
}
export function filterSources(sources:Source[],query:string,group:string,state:SourceState):Source[]{
  const term=query.trim().toLowerCase()
  return sources.filter(source=>{
    const compatible=!source.problems.length
    if(group!==ALL_GROUPS&&!groupsOf(source).includes(group))return false
    if(term&&!(source.name+' '+source.group+' '+source.origin).toLowerCase().includes(term))return false
    if(state==='enabled')return compatible&&source.enabled
    if(state==='disabled')return compatible&&!source.enabled
    if(state==='unsupported')return !compatible
    if(state==='healthy')return compatible&&source.health?.outcome==='result'
    if(state==='failed')return compatible&&source.health?.outcome==='error'
    if(state==='empty')return compatible&&source.health?.outcome==='empty'
    if(state==='untested')return compatible&&!source.health
    return true
  })
}
export function scopedSearchSources(sources:Source[],group:string,limit:number):Source[]{
  const enabled=filterSources(sources,'',group,'enabled')
  // Preserve the import order as the tie breaker. A previously returned search
  // may prioritize a source, but does not prove that all of its books work.
  const score=(s:Source)=>s.health?.outcome==='result'?1:s.health?.outcome==='error'?-1:0
  return [...enabled].sort((a,b)=>score(b)-score(a)).slice(0,limit>0?limit:enabled.length)
}
export interface SearchGroup {id:string;title:string;author:string;results:SearchResult[]}
const normalize=(x:string)=>x.normalize('NFKC').toLowerCase().replace(/\s+/g,' ').trim()
export function groupSearchResults(rows:SearchResult[]):SearchGroup[]{
  const grouped=new Map<string,SearchGroup>(),seen=new Set<string>()
  for(const r of rows){
    const unique=r.sourceId+'\0'+r.url
    if(seen.has(unique))continue
    seen.add(unique)
    const name=normalize(r.title),author=normalize(r.author)
    // Never merge across sources merely because two titles match when the
    // author is missing; cross-source book identity needs stronger evidence.
    const id=author?'book:'+name+'\0'+author:'source:'+unique
    const group=grouped.get(id)
    if(group)group.results.push(r)
    else grouped.set(id,{id,title:r.title,author:r.author,results:[r]})
  }
  return [...grouped.values()]
}
