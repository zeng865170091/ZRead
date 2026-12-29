import {describe,it,expect} from 'vitest'
import {zipSync,strToU8} from 'fflate'
import {parseEpub} from '../src/epub'
const fixture=(overrides:Record<string,string>={})=>zipSync(Object.fromEntries(Object.entries({
 'mimetype':'application/epub+zip',
 'META-INF/container.xml':'<?xml version="1.0"?><container xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/book.opf"/></rootfiles></container>',
 'OEBPS/book.opf':'<package xmlns="http://www.idpf.org/2007/opf" xmlns:dc="http://purl.org/dc/elements/1.1/"><metadata><dc:title>合成 EPUB</dc:title><dc:creator>作者</dc:creator></metadata><manifest><item id="two" href="text/two.xhtml" media-type="application/xhtml+xml"/><item id="one" href="text/one.xhtml" media-type="application/xhtml+xml"/><item id="nav" href="text/nav.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="one"/><itemref idref="two"/><itemref idref="nav" linear="no"/></spine></package>',
 'OEBPS/text/one.xhtml':'<?xml version="1.0"?><!DOCTYPE html><html xmlns="http://www.w3.org/1999/xhtml"><head><title>章</title></head><body><h1>第一章</h1><p>测试正文</p><script>恶意不显示</script><img src="https://example.test/tracker"/><p>下一段</p></body></html>',
 'OEBPS/text/two.xhtml':'<html xmlns="http://www.w3.org/1999/xhtml"><body><h2>第二章</h2><p>结束</p></body></html>',
 ...overrides
}).map(([name,value])=>[name,strToU8(value)])))
describe('EPUB local import',()=>{
 it('reads metadata, spine order, textual paragraphs; excludes scripts and remote images',()=>{
  const b=parseEpub(fixture(),'test.epub')
  expect(b.title).toBe('合成 EPUB');expect(b.author).toBe('作者');expect(b.format).toBe('epub')
  expect(b.chapters.map(c=>c.title)).toEqual(['第一章','第二章'])
  expect(b.chapters[0]!.text).toBe('第一章\n测试正文\n下一段')
 })
 it('rejects traversal, DRM, missing resource and unsafe XML',()=>{
  expect(()=>parseEpub(fixture({'../evil.xhtml':'bad'}),'bad.epub')).toThrow(/路径/)
  expect(()=>parseEpub(fixture({'META-INF/encryption.xml':'<encryption/>'}),'bad.epub')).toThrow(/DRM/)
  expect(()=>parseEpub(fixture({'OEBPS/text/one.xhtml':'<!DOCTYPE html SYSTEM "https://example.test/external.dtd"><html><body>bad</body></html>'}),'bad.epub')).toThrow(/DTD/)
  expect(()=>parseEpub(fixture({'OEBPS/book.opf':'<package><manifest><item id="one" href="https://example.test/book.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="one"/></spine></package>'}),'bad.epub')).toThrow(/外部/)
 })
 it('rejects oversized textual resources before decompression',()=>{
  expect(()=>parseEpub(fixture({'OEBPS/text/one.xhtml':'a'.repeat(8*1024*1024+1)}),'bad.epub')).toThrow(/超过/)
 })
 it('rejects malformed CRC, nonzip and truncated file',()=>{
  const bytes=fixture(),v=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength)
  const e=bytes.length-22,first=v.getUint32(e+16,true)
  v.setUint32(first+16,0,true)
  expect(()=>parseEpub(bytes,'bad.epub')).toThrow(/校验/)
  expect(()=>parseEpub(strToU8('not zip'),'bad.epub')).toThrow()
  expect(()=>parseEpub(fixture().subarray(0,200),'bad.epub')).toThrow()
 })
})
