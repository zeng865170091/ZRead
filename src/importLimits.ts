export const MAX_SOURCE_FILE_BYTES = 64 * 1024 * 1024
export const MAX_TXT_FILE_BYTES = 64 * 1024 * 1024
export const MAX_SOURCE_RECORDS = 10000
export const MAX_STATE_BYTES = 128 * 1024 * 1024
export function snapshotBytes(value:unknown):number {
  return new Blob([JSON.stringify(value)]).size
}
export function ensureSnapshotCapacity(value:unknown,max=MAX_STATE_BYTES):void {
  const size=snapshotBytes(value)
  if(size>max)throw new Error('导入后本地数据将超过 128 MiB，请先移除不使用的书籍、缓存或书源；本次文件未导入')
}
export function assertFileSize(size:number,max:number,label:string):void {
  if(size>max)throw new Error(label+'超过 '+Math.round(max/1024/1024)+' MiB')
}
