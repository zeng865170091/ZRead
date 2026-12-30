import {it,expect} from 'vitest'
import {readerParagraphs,locateParagraph} from '../src/readerParagraphs'
it('keeps original UTF-16 anchors across paragraph spacing and line breaks',()=>{
 const value='第一段😀\r\n\n第二段\n末尾'
 const p=readerParagraphs(value)!
 expect(p.map(x=>x.text)).toEqual(['第一段😀','第二段','末尾'])
 expect(p.map(x=>value.slice(x.start,x.end))).toEqual(p.map(x=>x.text))
 expect(locateParagraph(p,value.indexOf('二'))).toEqual({index:1,offset:1})
 expect(locateParagraph(p,6)).toEqual({index:1,offset:0})
 expect(locateParagraph(p,value.length+1)).toBeUndefined()
 expect(readerParagraphs('x\n'.repeat(1600))).toBeUndefined()
})
