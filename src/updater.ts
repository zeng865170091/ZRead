import {invoke,isTauri} from '@tauri-apps/api/core'
export interface UpdateStatus {status:'disabled'|'unavailable'|'current'|'available';message:string;version?:string;sha256?:string;size?:number;keyFingerprint?:string}
export async function checkUpdate():Promise<UpdateStatus>{
  if(!isTauri())return {status:'disabled',message:'浏览器预览不执行 EXE 更新，请在 Windows 免安装程序中使用。'}
  return invoke<UpdateStatus>('check_update')
}
export async function applyUpdate(status:UpdateStatus):Promise<void>{
  if(!isTauri()||status.status!=='available'||typeof status.version!=='string'||!status.sha256||!/^\d+\.\d+\.\d+$/.test(status.version)||!/^[0-9a-f]{64}$/.test(status.sha256))
    throw new Error('需要经过签名验证的可用更新')
  return invoke('apply_update',{expectedVersion:status.version,expectedSha256:status.sha256})
}
