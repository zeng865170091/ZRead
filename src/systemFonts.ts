import {invoke,isTauri} from '@tauri-apps/api/core'
import {normalizeFontName} from './readerSettings'
export function normalizeFontList(raw:unknown):string[]{
  if(!Array.isArray(raw))return []
  return Array.from(new Set(raw.slice(0,4096).map(normalizeFontName).filter(s=>s&&!s.startsWith('@')))).sort((a,b)=>a.localeCompare(b,'zh-CN'))
}
export async function installedFonts():Promise<string[]>{
  return isTauri()?normalizeFontList(await invoke('list_system_fonts')):[]
}
