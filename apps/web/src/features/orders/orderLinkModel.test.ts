import { describe, expect, it } from 'vitest'
import type { Product } from '@/types/product'
import { canLinkItem, exactCard, linkCandidates, linkInput, packageLines, waitingRequired, type LinkItem, type LinkOrder } from './orderLinkModel'

const paid={id:'order',order_number:79,updated_at:'v1',sale_id:null,status:'ready' as const,kp_number:null,total_paid:570000}
const line:LinkItem={id:'a',order_id:paid.id,product_id:null,item_type:'product',name:'Шина',qty:2,sku:'A 12-34',
  source_type:'supplier',item_status:'arrived',sell_price:285000,buy_price:221000,expected_date:null,supplier_id:'s'}
const tyre={id:'p',sku:'A1234',name:'Шина',barcode:'100000',additional_barcodes:['200001'],updated_at:'revision',
  is_active:true,is_service:false,qty_on_hand:4,qty_reserved:2,retail_price:322000,purchase_price:200000} as Product

describe('link a supplier line without a second payment or stock movement',()=>{
  it('asks about arrived supplier packages only, never for linked lines or drafts',()=>{
    const mixed={...paid,items:[line,{...line,id:'other',product_id:'card'},{...line,id:'wait',item_status:'ordered' as const}]}
    expect(packageLines(mixed)).toEqual([line])
    expect(packageLines({...mixed,sale_id:'s'})).toEqual([])
    expect(packageLines({...mixed,status:'quoted'})).toEqual([])
    expect(packageLines({...mixed,updated_at:''})).toEqual([])
    expect(packageLines({...mixed,items:[...mixed.items,{...line,id:'done',item_status:'handed'}]})).toEqual([])
  })
  it('allows an already paid line and sends only both current versions and card id',()=>{
    expect(canLinkItem(paid,line)).toBe(true)
    expect(linkInput(paid,line,tyre,'other',true)).toEqual({
      expected_updated_at:'v1',product_id:'p',expected_product_updated_at:'revision',
    })
  })
  it('requires consent to return an arrived line to waiting when a card has no available units',()=>{
    const unavailable={...tyre,qty_reserved:3}
    expect(waitingRequired(line,tyre)).toBe(false)
    expect(waitingRequired(line,unavailable)).toBe(true)
    expect(()=>linkInput(paid,line,unavailable,'',false)).toThrow(/накладної/)
    expect(linkInput(paid,line,unavailable,'',true)).toMatchObject({allow_waiting:true})
    expect(()=>linkInput(paid,line,null,'',false)).toThrow(/накладної/)
    expect(linkInput(paid,line,null,'',true)).toEqual({expected_updated_at:'v1',create:true,allow_waiting:true})
  })
  it.each(['pending','ordered'] as const)('creates without changing a %s position',item_status=>{
    expect(linkInput(paid,{...line,item_status},null,' ABC ',false))
      .toEqual({expected_updated_at:'v1',create:true,sku:'ABC'})
  })
  it('refuses stale, linked, canceled, completed, cached and non-stock data',()=>{
    for(const changes of [{status:'completed'},{status:'lead'},{sale_id:'s'},{updated_at:''},{lan_sync:{state:'cached'}}])
      expect(()=>linkInput({...paid,...changes} as LinkOrder,line,tyre,'',false)).toThrow()
    for(const changes of [{source_type:'warehouse'},{item_status:'canceled'},{item_status:'handed'},{item_status:'returned'},
      {product_id:'other'},{order_id:'other'},{is_draft_note:true},{item_type:'service'}])
      expect(()=>linkInput(paid,{...line,...changes} as LinkItem,tyre,'',false)).toThrow()
    for(const changes of [{updated_at:''},{is_active:false},{is_service:true},{qty_available:NaN}])
      expect(()=>linkInput(paid,line,{...tyre,...changes},'',true)).toThrow()
  })
  it('puts exact numbers first, separates similar codes and ignores services and disabled cards',()=>{
    const near={...tyre,id:'other',sku:'A-1234X'}
    const rows=[near,{...tyre,is_active:false},tyre,{...tyre,is_service:true}]
    expect(linkCandidates(rows,'a 12-34')).toEqual([tyre,near])
    expect(exactCard(near,'A 1234')).toBe('')
    for(const code of ['100000','200001']) expect(exactCard(tyre,code)).toBe('Штрихкод')
  })
})
