import type { Book, Chapter } from './models'
export function decodeTxt(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer)
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(buffer)
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(buffer)
  try { return new TextDecoder('utf-8', { fatal: true }).decode(buffer) }
  catch { return new TextDecoder('gb18030', { fatal: true }).decode(buffer) }
}
const heading = /^\s*(?:第[零〇一二三四五六七八九十百千万两\d]+[章节回卷部集篇](?:\s*[^\r\n]{0,60})?|(?:序章|楔子|尾声|后记|引子)(?:\s*[^\r\n]{0,35})?|chapter\s+\d+(?:\s*[^\r\n]{0,60})?)\s*$/i
function splitLong(text: string, len = 12000): string[] {
  const parts: string[] = []; let remaining = text
  while (remaining.length > len) {
    const last = remaining.lastIndexOf('\n', len)
    let end = last > len / 2 ? last + 1 : len
    if (/[\uD800-\uDBFF]/.test(remaining[end - 1])) end--
    parts.push(remaining.slice(0, end)); remaining = remaining.slice(end)
  }
  if (remaining.trim()) parts.push(remaining)
  return parts
}
export function parseTxt(text: string): Chapter[] {
  const lines = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n')
  const sections: { title: string; text: string }[] = []
  let title = '正文'; let body: string[] = []
  for (const line of lines) {
    if (heading.test(line) && line.trim().length <= 80) {
      if (body.join('\n').trim()) sections.push({ title, text: body.join('\n') })
      title = line.trim(); body = []
    } else body.push(line)
  }
  if (body.join('\n').trim()) sections.push({ title, text: body.join('\n') })
  return sections.flatMap(s => {
    const parts = splitLong(s.text)
    return parts.map((part, i) => ({ id: '', title: parts.length > 1 ? s.title + ' · ' + (i + 1) : s.title, text: part.trim() }))
  }).map((c, i) => ({ ...c, id: 'chapter-' + i }))
}
export async function importTxt(file: File): Promise<Book> {
  if (file.size > 20 * 1024 * 1024) throw new Error('基础版单个 TXT 文件上限为 20 MiB')
  const chapters = parseTxt(decodeTxt(await file.arrayBuffer()))
  if (!chapters.length) throw new Error('没有可阅读的正文')
  return { id: crypto.randomUUID(), title: file.name.replace(/\.txt$/i, ''), author: '', kind: 'local', chapters,
    position: { chapterId: chapters[0]!.id, ratio: 0 } }
}
