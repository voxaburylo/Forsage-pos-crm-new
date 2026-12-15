import { beforeEach,describe,expect,it,vi } from 'vitest'
import type { CustomerOrder, OrderItem } from './ordersPageModel'
import { arriveAll, hasArrivalSwitch } from './orderArrival'
import { itemsToMarkArrived } from './orderBulkOrdered'

const mock=vi.hoisted(()=>({write:vi.fn(),rights:vi.fn(),sync:vi.fn()}))
vi.mock('@/lib/desktopBridge',()=>({desktopBridge:()=>({staff:{myRights:mock.rights},orders:{bulkArrival:mock.write}})}))
vi.mock('@/features/products/productApi',()=>({requestDesktopSync:mock.sync}))
vi.mock('@/components/ui/Toast',()=>({toast:{error:vi.fn()}}))

const line={id:'part',source_type:'supplier',item_type:'product',item_status:'ordered',product_id:null} as OrderItem
const rows:OrderItem[]=[line,{...line,id:'other',product_id:'p1'},{...line,id:'work',item_type:'service'},
  {...line,id:'shelf',source_type:'warehouse'},{...line,id:'old',item_status:'arrived'},{...line,id:'unplaced',item_status:'pending'}]
const order={id:'order',status:'ordered',updated_at:'v8',items:rows} as CustomerOrder

describe('supplier arrival from the orders list',()=>{
  beforeEach(()=>{
    vi.resetAllMocks()
    mock.rights.mockResolvedValue({order_picking:true})
    mock.write.mockResolvedValue({updated:2})
  })
  it('marks only ordered supplier goods, including a part still waiting for a catalogue link',async()=>{
    const ids=itemsToMarkArrived([order]).map(i=>i.itemId)
    expect(ids).toEqual(['part','other'])
    await arriveAll(order,ids)
    expect(mock.write).toHaveBeenCalledWith(ids,undefined,{order_id:order.id,expected_updated_at:'v8'})
    expect(mock.sync).toHaveBeenCalledTimes(1)
    expect(rows.map(i=>hasArrivalSwitch(order,i))).toEqual([true,true,false,false,true,false])
  })
  it('does not guess at a partial, duplicated or stale selection',async()=>{
    for (const ids of [['part'],['part','part'],['part','shelf']])
      await expect(arriveAll(order,ids)).rejects.toThrow()
    for (const changed of [{status:'completed'},{status:'quoted'},{sale_id:'paid'},{updated_at:undefined},
      {lan_sync:{state:'cached' as const,message:'offline'}}]) {
      const next={...order,...changed}
      await expect(arriveAll(next,['part','other'])).rejects.toThrow()
    }
    expect(mock.write).not.toHaveBeenCalled()
    expect(mock.sync).not.toHaveBeenCalled()
  })
  it('requires a compatible till and confirmation of every row',async()=>{
    mock.rights.mockResolvedValueOnce({})
    await expect(arriveAll(order,['part','other'])).rejects.toThrow(/головного ПК/)
    expect(mock.write).not.toHaveBeenCalled()
    mock.write.mockResolvedValueOnce({updated:1})
    await expect(arriveAll(order,['part','other'])).rejects.toThrow(/не підтвердила/)
    expect(mock.sync).not.toHaveBeenCalled()
  })
})
