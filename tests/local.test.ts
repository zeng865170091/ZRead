import { describe, it, expect } from 'vitest'
import { decodeTxt, parseTxt } from '../src/local'
describe('TXT', () => {
  it('detects UTF-8 and preserves Chinese', () => {
    const input = new TextEncoder().encode('你好，世界。')
    expect(decodeTxt(input.buffer as ArrayBuffer)).toBe('你好，世界。')
  })
  it('supports GBK/GB18030 legacy text', () => {
    expect(decodeTxt(Uint8Array.from([0xc4,0xe3,0xba,0xc3]).buffer)).toBe('你好')
  })
  it('supports UTF-16 with BOM', () => {
    expect(decodeTxt(Uint8Array.from([0xff,0xfe,0x41,0x00]).buffer)).toBe('A')
  })
  it('splits chapter headings without losing introductory text', () => {
    const chapters = parseTxt('开篇文字\r\n第一章 开始\r\n故事一。\r\n第二章 继续\r\n故事二。')
    expect(chapters.map(c => c.title)).toEqual(['正文','第一章 开始','第二章 继续'])
    expect(chapters.map(c => c.text)).toEqual(['开篇文字','故事一。','故事二。'])
  })
  it('provides readable sections for heading-free books', () => {
    const text = '一'.repeat(25001)
    const chapters = parseTxt(text)
    expect(chapters.length).toBe(3)
    expect(chapters.map(c => c.text).join('')).toBe(text)
  })
  it('rejects empty content by returning no chapters', () => { expect(parseTxt(' \n\n')).toEqual([]) })
})
