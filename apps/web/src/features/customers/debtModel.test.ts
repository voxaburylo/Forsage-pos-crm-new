import { describe, expect, it } from 'vitest'
import { debtorMatches, debtorPages, debtEntry, findDebtors, maxDebt } from './debtModel'
import type { Customer } from '@/types/customer'

const debtor = { id:'test', phone:'0670000011', full_name:'Майстерня Приклад', card_barcode:'XX-21-A', debt_balance:85250, client_status:'sto' as const }
const makePage = (page:number,total:number,ids:string[]) => ({
  data:ids.map(id=>({...debtor,id} as Customer)),
  pagination:{page,per_page:2,total,total_pages:Math.ceil(total/2)},
})
describe('customer debts',()=>{
  const sto={...debtor,id:'large',phone:'0000000001',card_barcode:'2977123456787',debt_balance:145000}
  const target={...debtor,id:'target',phone:'+380670000001',card_barcode:'7712345678',debt_balance:12900}
  it('keeps the exact short card ahead of a longer card even across pages and with a smaller debt', async()=>{
    const rows = await debtorPages(async page=>({pagination:{page,total:2,total_pages:2,per_page:1},data:[(page===1?sto:target) as Customer]}))
    expect(findDebtors(rows,'77 1234 5678')).toEqual([{customer:target,match:'Картка ··5678',exact:true}])
    expect(findDebtors(rows,'2977123456787')[0].customer.id).toBe('large')
    expect(findDebtors(rows,'771234').map(row=>row.customer.id)).toEqual(['large','target'])
    expect(findDebtors(rows,'771234')[0].match).toContain('Частина')
  })
  it.each(['0670000001','+38 (067) 000-00-01','380670000001','+380670000001','067.000.00.01','00380670000001'])('prioritises the complete phone %s over a card fragment',q=>{
    const rows=[{...sto,card_barcode:'2906700000013'},target]
    expect(findDebtors(rows,q)).toEqual([{customer:target,exact:true,match:'Телефон'}])
  })
  it('keeps all exact identifiers on ambiguity and excludes accidental amount and fragment matches',()=>{
    const other={...sto,card_barcode:'0670000001'}
    expect(findDebtors([other,target,debtor],'0670000001').map(row=>row.match)).toEqual(['Картка ··0001','Телефон'])
    expect(findDebtors([debtor,{...debtor,id:'2',card_barcode:'xx-21-a'}],'XX-21-A')).toHaveLength(2)
    expect(findDebtors([target,{...sto,card_barcode:'129'}],'129').map(row=>row.customer.id)).toEqual(['large'])
  })
  it('includes the last page and keeps customers with the same name and balance separate',async()=>{
    const rows=await debtorPages(async n=>makePage(n,3,n===1?['1','2']:['3']))
    expect(rows.map(r=>r.id)).toEqual(['1','2','3'])
    expect(await debtorPages(async n=>makePage(n,0,[]))).toEqual([])
  })
  it('refuses a partial total on truncated, stale or overlapping pages',async()=>{
    for(const page of [makePage(2,3,[]),makePage(2,4,['3','4']),makePage(2,3,['2'])]){
      await expect(debtorPages(async n=>n===1?makePage(1,3,['1','2']):page)).rejects.toThrow('Оновіть')
    }
  })
  it.each(['приклад','СТО','+38 (067) 000-00-11','XX-21-a','852,50','852.5'])('finds the customer by %s',q=>{
    expect(debtorMatches(debtor,q)).toBe(true)
    expect(debtorMatches(debtor,'not found')).toBe(false)
  })
  it('distinguishes a payment amount from a replacement balance',()=>{
    expect(debtEntry('pay',85250,'500,25','').balance).toBe(35225)
    expect(debtEntry('pay',85250,'852.50','').balance).toBe(0)
    expect(debtEntry('adjust',85250,'500,25','акт').balance).toBe(50025)
    expect(debtEntry('adjust',85250,'0','акт').balance).toBe(0)
    expect(debtEntry('adjust',85250,'1000','акт').balance).toBe(100000)
  })
  it.each(['', '1e2','0','-1','852.51','2.345','9007199254740992'])('refuses invalid payment %s',q=>{
    expect(debtEntry('pay',85250,q,'').error).toBeTruthy()
  })
  it('allows only a reasoned addition from zero and adds to existing debt',()=>{
    expect(debtEntry('add',0,'300','акт').balance).toBe(30000)
    expect(debtEntry('add',30000,'300','акт').balance).toBe(60000)
    for(const [balance,value,reason] of [[0,'0','акт'],[0,'20','  '],[maxDebt,'1','акт']] as const)
      expect(debtEntry('add',balance,value,reason).error).toBeTruthy()
  })

  it('blocks unreasoned, unchanged, overflowing and stale adjustments',()=>{
    for(const [current,text,note] of [[123,'2',' '],[123,'1.23','акт'],[123,'3','X'.repeat(501)],[0,'1','акт'],[123,String(maxDebt),'акт']] as const){
      expect(debtEntry('adjust',current,text,note).error).toBeTruthy()
    }
  })
})
