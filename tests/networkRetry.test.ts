import {it,expect,vi} from 'vitest'
import {withReadRetry,mayRetry,failureCategory} from '../src/networkRetry'
it('retries one GET transient failure, never repeats POST, forbidden or throttled responses',async()=>{
 const run=vi.fn().mockRejectedValueOnce(Error('请求超时')).mockResolvedValueOnce('ok')
 expect(await withReadRetry(run,undefined,()=>true,async()=>{})).toBe('ok')
 expect(run).toHaveBeenCalledTimes(2)
 const post=vi.fn().mockRejectedValue(Error('连接失败'))
 await expect(withReadRetry(post,{method:'POST',headers:{},body:'x'},()=>true,async()=>{})).rejects.toThrow()
 expect(post).toHaveBeenCalledTimes(1)
 expect(mayRetry(Error('HTTP 429'))).toBe(false);expect(mayRetry(Error('HTTP 403'))).toBe(false)
 expect(mayRetry(Error('DNS 返回了非公网 IPv4'))).toBe(false)
 expect(failureCategory(Error('正文为空'))).toBe('rule')
})
it('does not start retry after cancellation and has a strict retry ceiling',async()=>{
 let active=true
 const run=vi.fn().mockRejectedValue(Error('连接失败'))
 await expect(withReadRetry(run,undefined,()=>active,async()=>{active=false})).rejects.toThrow('取消')
 expect(run).toHaveBeenCalledTimes(1)
 active=true;run.mockClear()
 await expect(withReadRetry(run,undefined,()=>active,async()=>{})).rejects.toThrow()
 expect(run).toHaveBeenCalledTimes(2)
})
