import { afterEach, expect, it, vi } from 'vitest'
import { invoicePriceProblem, withReceivingReview } from './receivingReview'

afterEach(() => vi.unstubAllGlobals())
const token = 'a'.repeat(64)
const warning = new Error('Error invoking remote method: RECEIVING_REPEAT:' + token + ':Накладна вже є.\nПеревірили?')
it('cancels a duplicate without resending and preserves the server explanation', async () => {
  const confirm = vi.fn(()=>false)
  vi.stubGlobal('window', {confirm})
  const send = vi.fn().mockRejectedValue(warning)
  await expect(withReceivingReview(send)).rejects.toThrow('не проведено')
  expect(confirm).toHaveBeenCalledWith('Накладна вже є.\nПеревірили?')
  expect(send).toHaveBeenCalledTimes(1)
})
it('sends one confirmation and never loops when the snapshot changes', async()=>{
  vi.stubGlobal('window',{confirm:()=>true})
  const send = vi.fn().mockRejectedValueOnce(warning).mockResolvedValueOnce('posted')
  expect(await withReceivingReview(send)).toBe('posted')
  expect(send).toHaveBeenLastCalledWith(token)
  const stale = vi.fn().mockRejectedValue(warning)
  await expect(withReceivingReview(stale)).rejects.toThrow('змінився')
  expect(stale).toHaveBeenCalledTimes(2)
})
it('checks both unit fields even with no previous price',()=>{
  expect(invoicePriceProblem({purchase_price:1234567000,retail_price:0})?.field).toBe('purchase')
  expect(invoicePriceProblem({purchase_price:0,retail_price:1234567000})?.field).toBe('retail')
  expect(invoicePriceProblem({purchase_price:9500,retail_price:12550})).toBeNull()
})
