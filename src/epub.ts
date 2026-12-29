import {unzipSync} from 'fflate'
import {assertFileSize} from './importLimits'
import {splitLong} from './local'
import type {Book,Chapter} from './models'

export const MAX_EPUB_BYTES=64*1024*1024
const MAX_EPUB_TEXT_BYTES=64*1024*1024,MAX_EPUB_ENTRY=8*1024*1024,MAX_ENTRIES=10000
const TEXT_ENTRY=/\.(?:xml|opf|xhtml|html|htm|ncx)$/i
function validArchivePath(path:string){
  if(!path||path.length>1024||path.includes('\\')||path.includes('\0')||path.startsWith('/')||/^[a-z]:/i.test(path)||path.split('/').some(x=>x==='..'||x==='.'))
    throw new Error('EPUB 包含不安全文件路径')
}
function resolvePath(base:string,href:string):string{
  if(!href||href.includes('\\')||href.startsWith('/')||/^[a-z][a-z\d+.-]*:/i.test(href)||href.includes('?'))throw new Error('EPUB 包含外部或不支持的资源地址')
  const pieces=base.split('/').slice(0,-1)
  for(const raw of href.split('#')[0]!.split('/')){
    const part=decodeURIComponent(raw)
    if(part.includes('/')||part.includes('\\')||part.includes('\0'))throw new Error('EPUB 路径编码不安全')
    if(part==='..'){if(!pieces.length)throw new Error('EPUB 资源超出压缩包');pieces.pop()}
    else if(part&&part!=='.')pieces.push(part)
  }
  const path=pieces.join('/');validArchivePath(path);return path
}
function text(bytes:Uint8Array):string{
  if(bytes[0]===0xff&&bytes[1]===0xfe)return new TextDecoder('utf-16le',{fatal:true}).decode(bytes)
  if(bytes[0]===0xfe&&bytes[1]===0xff)return new TextDecoder('utf-16be',{fatal:true}).decode(bytes)
  return new TextDecoder('utf-8',{fatal:true}).decode(bytes)
}
function parseXml(raw:string,label:string):Document{
  // Only the standard bare HTML doctype is tolerated; no custom entity
  // declarations or external DTDs. The DOM is never inserted into the UI.
  const clean=raw.replace(/<!DOCTYPE\s+html\s*>/gi,'')
  if(/<!DOCTYPE|<!ENTITY/i.test(clean))throw new Error(label+' 包含不支持的 DTD 或实体声明')
  const doc=new DOMParser().parseFromString(clean,'application/xml')
  if(doc.getElementsByTagName('parsererror').length)throw new Error(label+' 不是有效 XML/XHTML')
  return doc
}
const all=(doc:Document|Element,name:string)=>Array.from(doc.getElementsByTagNameNS('*',name))
const firstText=(doc:Document,name:string)=>all(doc,name)[0]?.textContent?.trim()||''
const ignored=new Set(['script','style','svg','math','iframe','object','embed','audio','video','img','link','meta','head','nav','noscript','form'])
const blocks=new Set(['p','div','section','article','blockquote','li','h1','h2','h3','h4','h5','h6','pre','tr','br','hr','dt','dd'])
function bodyText(doc:Document):string{
  const body=all(doc,'body')[0]
  if(!body)return ''
  const parts:string[]=[]
  const stack:{node:Node;closing:boolean}[]=[{node:body,closing:false}]
  let count=0
  while(stack.length){
    if(++count>500000)throw new Error('EPUB 单章结构过于复杂')
    const {node,closing}=stack.pop()!
    if(node.nodeType===Node.TEXT_NODE||node.nodeType===Node.CDATA_SECTION_NODE){parts.push(node.textContent??'');continue}
    if(node.nodeType!==Node.ELEMENT_NODE)continue
    const tag=(node as Element).localName.toLowerCase()
    if(ignored.has(tag))continue
    if(closing){if(blocks.has(tag))parts.push('\n');continue}
    if(blocks.has(tag))parts.push('\n')
    stack.push({node,closing:true})
    for(let i=node.childNodes.length-1;i>=0;i--)stack.push({node:node.childNodes[i]!,closing:false})
  }
  return parts.join('').replace(/\r\n?/g,'\n').replace(/[\t \u00a0]+/g,' ').split('\n').map(s=>s.trim()).filter(Boolean).join('\n')
}

interface ZipMeta {crc:number;size:number;originalSize:number;compression:number}
function inspectZip(bytes:Uint8Array):ZipMeta[]{
  if(bytes.length<22)throw new Error('EPUB ZIP 文件不完整')
  const v=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength)
  const u16=(i:number)=>v.getUint16(i,true),u32=(i:number)=>v.getUint32(i,true)
  let e=bytes.length-22
  while(e>=Math.max(0,bytes.length-65557)){
    if(u32(e)===0x06054b50&&e+22+u16(e+20)===bytes.length)break
    e--
  }
  if(e<Math.max(0,bytes.length-65557)||u16(e+4)||u16(e+6)||u16(e+8)!==u16(e+10))throw new Error('EPUB ZIP 目录无效或跨卷')
  const count=u16(e+10),size=u32(e+12),offset=u32(e+16)
  if(!count||count>MAX_ENTRIES||offset+size!==e)throw new Error('EPUB ZIP 目录异常或不支持 ZIP64')
  const meta:ZipMeta[]=[],ranges:{start:number;end:number}[]=[]
  let i=offset
  for(let n=0;n<count;n++){
    if(i+46>e||u32(i)!==0x02014b50)throw new Error('EPUB ZIP 条目无效')
    const flags=u16(i+8),compression=u16(i+10),crc=u32(i+16),compressed=u32(i+20),originalSize=u32(i+24)
    const nameSize=u16(i+28),extra=u16(i+30),comment=u16(i+32),local=u32(i+42)
    if(flags&0x41||u16(i+34)||local+30>offset||u32(local)!==0x04034b50||u16(local+8)!==compression||(u16(local+6)&0x41))
      throw new Error('EPUB ZIP 加密或本地条目无效')
    const start=local+30+u16(local+26)+u16(local+28),end=start+compressed
    if(start>offset||end>offset||i+46+nameSize+extra+comment>e)throw new Error('EPUB ZIP 条目越界')
    ranges.push({start:local,end})
    meta.push({crc,size:compressed,originalSize,compression})
    i+=46+nameSize+extra+comment
  }
  if(i!==e)throw new Error('EPUB ZIP 目录长度异常')
  ranges.sort((a,b)=>a.start-b.start)
  for(let n=1;n<ranges.length;n++)if(ranges[n]!.start<ranges[n-1]!.end)throw new Error('EPUB ZIP 条目重叠')
  return meta
}
const crcTable=Uint32Array.from({length:256},(_,n)=>{
  let crc=n
  for(let bit=0;bit<8;bit++)crc=(crc>>>1)^((crc&1)?0xedb88320:0)
  return crc>>>0
})
function crc32(bytes:Uint8Array):number{
  let crc=0xffffffff
  for(const byte of bytes)crc=(crc>>>8)^crcTable[(crc^byte)&255]!
  return (crc^0xffffffff)>>>0
}

/** Read only bounded text resources. Never extract archive entries onto disk. */
export function parseEpub(bytes:Uint8Array,filename:string):Book{
  assertFileSize(bytes.length,MAX_EPUB_BYTES,'EPUB 文件')
  let entries=0,total=0
  const meta=inspectZip(bytes),selected=new Map<string,ZipMeta>()
  const seen=new Set<string>()
  const files=unzipSync(bytes,{filter(entry){
    const m=meta[entries++]
    if(!m||entry.size!==m.size||entry.originalSize!==m.originalSize||entry.compression!==m.compression)throw new Error('EPUB ZIP 条目声明不一致')
    validArchivePath(entry.name)
    if(seen.has(entry.name))throw new Error('EPUB 包含重复文件路径')
    seen.add(entry.name)
    if(entry.name==='META-INF/encryption.xml')throw new Error('不支持加密或 DRM EPUB')
    if(entry.name!=='mimetype'&&!TEXT_ENTRY.test(entry.name))return false
    if(entry.compression!==0&&entry.compression!==8)throw new Error('EPUB 压缩方法不支持')
    if(entry.compression===0&&entry.size!==entry.originalSize)throw new Error('EPUB 文件大小声明异常')
    if(entry.originalSize>MAX_EPUB_ENTRY)throw new Error('EPUB 单个文本资源超过 8 MiB')
    total+=entry.originalSize
    if(total>MAX_EPUB_TEXT_BYTES)throw new Error('EPUB 解压文本超过 64 MiB')
    selected.set(entry.name,m)
    return true
  }})
  if(entries!==meta.length)throw new Error('EPUB ZIP 条目数量不一致')
  for(const [path,m] of selected){const data=files[path];if(!data||data.length!==m.originalSize||crc32(data)!==m.crc)throw new Error('EPUB ZIP 数据校验失败：'+path)}
  const read=(path:string)=>{
    const entry=files[path];if(!entry)throw new Error('EPUB 缺少资源 '+path)
    return text(entry)
  }
  if(read('mimetype').trim()!=='application/epub+zip')throw new Error('文件不是 EPUB')
  const container=parseXml(read('META-INF/container.xml'),'EPUB 容器')
  const packagePath=all(container,'rootfile')[0]?.getAttribute('full-path')||''
  validArchivePath(packagePath)
  const opf=parseXml(read(packagePath),'EPUB 书籍信息')
  const title=firstText(opf,'title')||filename.replace(/\.epub$/i,'')
  const author=firstText(opf,'creator')
  const manifest=new Map<string,{href:string;type:string}>()
  for(const item of all(opf,'item')){
    const id=item.getAttribute('id'),href=item.getAttribute('href'),type=item.getAttribute('media-type')||''
    if(id&&href){if(manifest.has(id))throw new Error('EPUB 清单存在重复标识');manifest.set(id,{href,type})}
  }
  const chapters:Chapter[]=[]
  let sequence=0
  const spineSeen=new Set<string>()
  for(const item of all(opf,'itemref')){
    if(item.getAttribute('linear')==='no')continue
    const id=item.getAttribute('idref')||'',entry=manifest.get(id)
    if(!entry)throw new Error('EPUB 阅读顺序引用不存在')
    if(!['application/xhtml+xml','text/html'].includes(entry.type))continue
    const path=resolvePath(packagePath,entry.href)
    if(spineSeen.has(path))throw new Error('EPUB 阅读顺序包含重复资源')
    spineSeen.add(path)
    const doc=parseXml(read(path),'EPUB 正文 '+path)
    const content=bodyText(doc);if(!content.trim())continue
    sequence++
    const heading=firstText(doc,'h1')||firstText(doc,'h2')||firstText(doc,'title')||'阅读段 '+sequence
    const parts=splitLong(content)
    for(let i=0;i<parts.length;i++){
      chapters.push({id:'epub-'+chapters.length,title:parts.length>1?heading+' · '+(i+1):heading,text:parts[i]!.trim()})
      if(chapters.length>50000)throw new Error('EPUB 阅读段过多')
    }
  }
  if(!chapters.length)throw new Error('EPUB 没有可阅读的文本正文')
  return {id:crypto.randomUUID(),title,author,kind:'local',format:'epub',chapters,position:{chapterId:chapters[0]!.id,ratio:0}}
}
export async function importEpub(file:File):Promise<Book>{
  assertFileSize(file.size,MAX_EPUB_BYTES,'EPUB 文件')
  return parseEpub(new Uint8Array(await file.arrayBuffer()),file.name)
}
