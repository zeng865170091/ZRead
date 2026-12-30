export interface Paragraph {start:number;end:number;text:string;breaks:number}
/** Index against original UTF-16 text; never rewrite text or persisted anchors. */
export function readerParagraphs(text:string,limit=1500):Paragraph[]|undefined{
  const out:Paragraph[]=[];let start=0
  for(const match of text.matchAll(/\r?\n(?:\r?\n)*/g)){
    const end=match.index!,next=end+match[0].length
    out.push({start,end,text:text.slice(start,end),breaks:(match[0].match(/\n/g)??[]).length})
    if(out.length>=limit)return undefined
    start=next
  }
  out.push({start,end:text.length,text:text.slice(start),breaks:0})
  return out
}
export function locateParagraph(paragraphs:readonly Pick<Paragraph,'start'|'end'>[],offset:number):{index:number;offset:number}|undefined{
  if(!Number.isInteger(offset)||offset<0||!paragraphs.length||offset>paragraphs.at(-1)!.end)return
  let i=paragraphs.findIndex(p=>offset<=p.end)
  if(i<0)i=paragraphs.length-1
  const p=paragraphs[i]!
  return{index:i,offset:Math.max(0,Math.min(p.end-p.start,offset-p.start))}
}
