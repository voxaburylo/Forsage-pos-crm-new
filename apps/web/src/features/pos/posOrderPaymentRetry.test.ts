import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import { posOrderApi } from './posOrderApi'

const pc=vi.hoisted(()=>({get:vi.fn(),addPayment:vi.fn()}))
vi.mock('@/lib/desktopBridge',()=>({desktopBridge:()=>({orders:pc})}))
vi.mock('@/stores/authStore',()=>({useAuthStore:{getState:()=>({session:{user:{id:'cashier'}}})}}))
vi.mock('@/features/products/productApi',()=>({requestDesktopSync:vi.fn()}))
vi.mock('@/lib/api',()=>({api:{}}))
const before={id:'o1',customer_id:'c1',updated_at:'v1',total_amount:109500,prepayment:20000,total_paid:20000}
const payment={amount:89500,method:'cash' as const,expected_order:{customer_id:'c1',updated_at:'v1',due:89500,paid:20000}}
describe('order payment with an unanswered request on this workstation',()=>{
  beforeEach(async()=>{
    vi.resetAllMocks()
    const storage=new Map<string,string>()
    vi.stubGlobal('localStorage',{
      getItem:(k:string)=>storage.get(k)??null,
      setItem:(k:string,v:string)=>storage.set(k,v),
      removeItem:(k:string)=>storage.delete(k),
    })
    pc.addPayment.mockRejectedValueOnce(Error('lost reply'))
    await expect(posOrderApi.addPayment('o1',payment)).rejects.toThrow('lost reply')
    expect(pc.get).not.toHaveBeenCalled()
  })
  afterEach(()=>vi.unstubAllGlobals())
  it('allows the exact retry only after a current till reply and preserves the operation ID',async()=>{
    pc.get.mockResolvedValueOnce(before)
    pc.addPayment.mockResolvedValueOnce({order:{...before,total_paid:109500}})
    await posOrderApi.addPayment('o1',payment)
    expect(pc.get).toHaveBeenCalledWith('o1')
    expect(pc.addPayment.mock.calls[1][1].payment_id).toBe(pc.addPayment.mock.calls[0][1].payment_id)
  })
  it('does not retry a write from a stale, cached, different or closed order even if the operator changes payment method',async()=>{
    for (const invalid of [{total_paid:60000},{updated_at:'v2'},{lan_sync:{state:'cached'}},{sale_id:'sale'},{customer_id:'c2'},{id:'o2'},{status:'completed'},{total_paid:null}]) {
      pc.get.mockResolvedValueOnce({...before,...invalid})
      await expect(posOrderApi.addPayment('o1',{...payment,method:'card'})).rejects.toThrow('Звірте')
    }
    pc.get.mockRejectedValueOnce(Error('offline'))
    await expect(posOrderApi.addPayment('o1',payment)).rejects.toThrow('offline')
    expect(pc.addPayment).toHaveBeenCalledTimes(1)
  })
})
