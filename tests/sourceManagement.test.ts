import {describe,it,expect} from 'vitest'
import {groupOptions,groupsOf,filterSources,groupSearchResults,scopedSearchSources,UNGROUPED} from '../src/sourceManagement'
import type {Source,SearchResult} from '../src/models'
const source=(id:string,group:string,enabled=true,problems:string[]=[]):Source=>({id,name:id,group,enabled,problems,origin:'https://example.org',raw:{}})
describe('source management',()=>{
 const sources=[source('A','玄幻，科幻'),source('B','科幻',false),source('C','玄幻',true,['unsupported']),source('D','')]
 it('supports multi-group sources, ungrouped and independent status filters',()=>{
   expect(groupsOf(sources[0]!)).toEqual(['玄幻','科幻'])
   expect(groupsOf(sources[3]!)).toEqual([UNGROUPED])
   expect(groupOptions(sources).find(x=>x.id==='科幻')?.count).toBe(2)
   expect(filterSources(sources,'','科幻','enabled').map(x=>x.id)).toEqual(['A'])
   expect(filterSources(sources,'','玄幻','unsupported').map(x=>x.id)).toEqual(['C'])
   expect(filterSources(sources,'','科幻','disabled').map(x=>x.id)).toEqual(['B'])
 })
 it('does not schedule disabled/unsupported sources and prioritizes prior actual search result',()=>{
   const a={...sources[0]!,health:{checkedAt:1,durationMs:20,outcome:'error' as const,count:0}}
   const d={...sources[3]!,health:{checkedAt:2,durationMs:20,outcome:'result' as const,count:1}}
   expect(scopedSearchSources([a,sources[1]!,sources[2]!,d],'',1).map(x=>x.id)).toEqual(['D'])
 })
})
describe('aggregate results',()=>{
 const r=(id:string,title:string,author:string,url:string):SearchResult=>({sourceId:id,title,author,url})
 it('groups normalized title and known author without losing source choice',()=>{
   const rows=[r('A','测试书','作者','https://example.org/1'),r('B','测试书 ','作者','https://example.org/2'),r('B','测试书','作者','https://example.org/2')]
   expect(groupSearchResults(rows)).toHaveLength(1)
   expect(groupSearchResults(rows)[0]?.results.map(x=>x.sourceId)).toEqual(['A','B'])
 })
 it('does not merge unknown authors or different authors merely by title',()=>{
   const rows=[r('A','测试书','作者甲','https://example.org/1'),r('B','测试书','作者乙','https://example.org/2'),r('C','测试书','','https://example.org/3'),r('D','测试书','','https://example.org/4')]
   expect(groupSearchResults(rows)).toHaveLength(4)
 })
})
