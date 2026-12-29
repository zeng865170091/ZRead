import {describe,it,expect,vi} from 'vitest'
const {invoke,isTauri}=vi.hoisted(()=>({invoke:vi.fn(),isTauri:vi.fn()}))
vi.mock('@tauri-apps/api/core',()=>({invoke,isTauri}))
import {checkUpdate,applyUpdate} from '../src/updater'
describe('update frontend gate',()=>{
 it('does not check or execute updates in browser preview',async()=>{
  isTauri.mockReturnValue(false)
  expect((await checkUpdate()).status).toBe('disabled')
  await expect(applyUpdate({status:'available',message:'fixture',version:'1.2.3',sha256:'a'.repeat(64)})).rejects.toThrow()
  expect(invoke).not.toHaveBeenCalled()
 })
 it('passes only expected signed version and SHA to native, never an arbitrary path or URL',async()=>{
  isTauri.mockReturnValue(true)
  invoke.mockResolvedValue({status:'available',message:'fixture',version:'1.2.3',sha256:'a'.repeat(64),size:123})
  const status=await checkUpdate();expect(invoke).toHaveBeenCalledWith('check_update')
  await applyUpdate(status);expect(invoke).toHaveBeenCalledWith('apply_update',{expectedVersion:'1.2.3',expectedSha256:'a'.repeat(64)})
  await expect(applyUpdate({status:'available',message:'bad',version:'x',sha256:'bad'})).rejects.toThrow()
 })
})
