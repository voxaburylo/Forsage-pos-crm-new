import { describe, expect, it, vi, beforeEach } from 'vitest'
import { settlementRevision } from './settlementRevision'
import { confirmedReceipt, readOrderResult } from './orderWriteResult'

const mocks=vi.hoisted(()=>({read:vi.fn(),sale:vi.fn()}))
vi.mock('@/lib/desktopBridge',()=>({desktopBridge:()=>({orders:{get:mocks.read},pos:{getSale:mocks.sale}})}))

const line={id:'l1',name:'Колодки',sku:'GDB1550s',qty:4,item_status:'arrived',product_id:'p1',sell_price:36500}
const order={id:'o1',customer_id:'c',customer:{id:'c'},updated_at:'v1',total_paid:20000,prepayment:20000,total_amount:146000,
  status:'ready',items:[line]}
const sale={id:'sale',sale_number:'L-203',customer_id:'c'}

describe('read back the actual order before retrying a sale',()=>{
  beforeEach(()=>vi.clearAllMocks())
  it('quotes the change on the chosen lines only',()=>{
    const now={...order,total_paid:60000}
    const message=settlementRevision(order,now,89500,49500)
    expect(message).toMatch(/400.*895.*495/)
    expect(message).not.toContain('860')
    expect(settlementRevision(order,order)).toBe('')
    expect(settlementRevision(order,{...order,total_paid:0})).toBe('')
    expect(settlementRevision(order,{...order,customer_id:'b'})).toMatch(/клієнт/)
  })
  it('identifies the changed line, including partial arrivals',()=>{
    const picked={...order,items:[{...line,item_status:'pending'}]}
    expect(settlementRevision(picked,order,500,900,true)).toBe('')
    expect(settlementRevision(picked,{...order,total_paid:30000},500,900,true)).toContain('Каса прийняла')
    for(const edit of [{qty:3},{sell_price:24600},{item_status:'pending'},{partial_received_qty:1},{product_id:'p2'}])
      expect(settlementRevision(order,{...order,items:[{...line,...edit}]})).toContain(line.name)
    expect(settlementRevision(order,{...order,items:[]})).toContain('Вилучено')
    expect(settlementRevision({...order,items:[]},order)).toContain('Додано')
  })
  it('distinguishes the saved payment from the issued receipt',async()=>{
    mocks.read.mockResolvedValueOnce({...order,total_paid:146000})
    expect((await readOrderResult(order))?.message).toMatch(/Залишилося видати/)
    expect(mocks.sale).not.toHaveBeenCalled()
    mocks.read.mockResolvedValueOnce({...order,updated_at:'v2',sale_id:'sale',status:'completed'})
    mocks.sale.mockResolvedValueOnce(sale)
    expect(await readOrderResult(order)).toMatchObject({issued:true,message:'Видано, чек №L-203.'})
    expect(mocks.sale).toHaveBeenCalledWith('sale')
  })
  it('does not expose other receipts or accept stale, incomplete or foreign data',async()=>{
    for (const stale of [{lan_sync:{state:'cached'}},{customer_id:'another'},{id:'o2'},{updated_at:''},{total_paid:null}]) {
      mocks.read.mockResolvedValueOnce({...order,...stale})
      expect(await readOrderResult(order)).toBeNull()
    }
    mocks.read.mockRejectedValueOnce(Error('offline'))
    expect(await readOrderResult(order)).toBeNull()
    for (const invalid of [{customer_id:'another'},{id:'sale2'},{deleted_at:'2026-12-16'}]) {
      mocks.sale.mockResolvedValueOnce({...sale,...invalid})
      expect(await confirmedReceipt('sale','c')).toBe('')
    }
  })
})
