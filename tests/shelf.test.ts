import { describe, it, expect } from 'vitest'
import { bookProgress, recentBooks, type Book } from '../src/models'
function book(id:string, chapterId='1', ratio=0, lastReadAt?:number): Book {
  return {id,title:id,author:'',kind:'local',chapters:[{id:'1',title:'第一章'},{id:'2',title:'第二章'}],position:{chapterId,ratio},lastReadAt}
}
describe('independent bookshelf',()=>{
  it('calculates progress across chapters and clamps invalid values',()=>{
    expect(bookProgress(book('A','1',0))).toBe(0)
    expect(bookProgress(book('A','2',0.5))).toBe(75)
    expect(bookProgress(book('A','2',3))).toBe(100)
    expect(bookProgress(book('A','missing',0.5))).toBe(0)
  })
  it('supports existing saved books without lastReadAt and keeps original data order',()=>{
    const books=[book('A'),book('B'),book('C')]
    expect(recentBooks(books,'B').map(b=>b.id)).toEqual(['B','A','C'])
    expect(books.map(b=>b.id)).toEqual(['A','B','C'])
  })
  it('prioritizes recent reading times',()=>{
    expect(recentBooks([book('A','1',0,100),book('B'),book('C','2',0,200)],'A').map(b=>b.id)).toEqual(['C','A','B'])
  })
})
