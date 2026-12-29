import { invoke, isTauri } from '@tauri-apps/api/core'
import { initialState, type State } from './models'
import { recheckSource } from './sources'
import {normalizeReaderSettings} from './readerSettings'
import type {RequestOptions} from './legado/requests'
let dbPromise: Promise<IDBDatabase> | undefined
function db(): Promise<IDBDatabase> {
  if (!dbPromise) dbPromise = new Promise((resolve, reject) => {
    const request = indexedDB.open('zread-dev', 1)
    request.onupgradeneeded = () => request.result.createObjectStore('app')
    request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error)
  })
  return dbPromise
}
export async function loadState(): Promise<State> {
  let raw: string | null
  if (isTauri()) raw = await invoke<string | null>('load_state')
  else {
    const d = await db()
    raw = await new Promise<string | null>((resolve, reject) => {
      const req = d.transaction('app').objectStore('app').get('state')
      req.onsuccess = () => resolve(req.result ?? null); req.onerror = () => reject(req.error)
    })
  }
  if (!raw) return initialState()
  const parsed = JSON.parse(raw) as State
  if (parsed.version !== 1 || !Array.isArray(parsed.books) || !Array.isArray(parsed.sources) || !parsed.settings) throw new Error('数据格式不兼容')
  return { ...initialState(), ...parsed, sources: parsed.sources.map(recheckSource), settings: normalizeReaderSettings(parsed.settings) }
}
export async function saveState(state: State|string): Promise<void> {
  const raw = typeof state==='string'?state:JSON.stringify(state)
  if (isTauri()) { await invoke('save_state', { value: raw }); return }
  const d = await db()
  await new Promise<void>((resolve, reject) => {
    const tx = d.transaction('app', 'readwrite')
    tx.objectStore('app').put(raw, 'state')
    tx.oncomplete = () => resolve(); tx.onerror = () => reject(tx.error); tx.onabort = () => reject(tx.error)
  })
}
export async function fetchHtml(origin: string, url: string,request?:RequestOptions): Promise<string> {
  if (!isTauri()) throw new Error('浏览器预览只支持离线阅读；在线书源请使用桌面版')
  return invoke<string>('fetch_html', { origin, url, request })
}
