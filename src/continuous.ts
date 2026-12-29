export const MAX_READER_WINDOW = 12
export interface SectionMetric {index:number;top:number;height:number}
export function locateReadingPosition(sections:SectionMetric[],offset:number){
  if(!sections.length)return undefined
  const target=[...sections].reverse().find(s=>s.top<=offset)??sections[0]!
  return {index:target.index,ratio:Math.max(0,Math.min(1,(offset-target.top)/Math.max(1,target.height)))}
}
export function extendReaderWindow(indices:number[],direction:1|-1,current:number,total:number,limit=MAX_READER_WINDOW):number[]|undefined{
  if(!indices.length)return undefined
  const candidate=(direction===1?indices[indices.length-1]!:indices[0]!)+direction
  if(candidate<0||candidate>=total)return undefined
  const next=direction===1?[...indices,candidate]:[candidate,...indices]
  while(next.length>limit){
    if(direction===1 && next[0]!<current-1)next.shift()
    else if(direction===-1&&next[next.length-1]!>current+1)next.pop()
    else return undefined // Never evict the active chapter or its nearest neighbor.
  }
  return next
}
