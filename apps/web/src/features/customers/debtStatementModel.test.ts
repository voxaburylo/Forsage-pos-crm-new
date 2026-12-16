import { describe, expect, it } from 'vitest'
import { debtStatement } from './debtStatementModel'

const sale = { kind:'receipt', sale_id:'private-id', sale_number:'T-1', order_number:'105',
  issued_at:'2026-12-09T22:40:00.000Z', amount:120000, reason:'Internal staff note', phone:'private phone' }
const ordinary = { ...sale, sale_id:'direct', sale_number:'s-2', order_number:null, amount:230000 }
const manual = { kind:'manual', amount:99999 }
const opening = { kind:'unallocated', amount:1 }
const snapshot = {customer_id:'client', balance:450000, data:[sale,ordinary,manual,opening], has_more:false}

describe('debt statement for a customer', () => {
  it('lists only the remaining amounts, shows the Kyiv date and omits internal data', () => {
    const {text, rows}=debtStatement(snapshot,'client',450000)
    expect(rows.map(r=>r.amount)).toEqual([120000,230000,99999,1])
    expect(text.replace(/[\u00a0\u202f]/g,' ')).toBe([
      'Форсаж — звірка заборгованості',
      'Замовлення №105 від 10.12.2026 — 1 200,00 ₴',
      'Чек №s-2 від 10.12.2026 — 2 300,00 ₴',
      'Додано вручну — 999,99 ₴',
      'Без розподілу за чеками — 0,01 ₴',
      'Загальний борг — 4 500,00 ₴',
    ].join('\n'))
    expect(text).not.toMatch(/private|Internal|T-1/)
  })
  it('rejects stale, incomplete, duplicate and mismatched data rather than copying a partial statement', () => {
    for(const patch of [
      {customer_id:'other'},{balance:450001},{has_more:true},{data:[]},
      {data:[sale,{...ordinary,sale_id:sale.sale_id},manual,opening]},
      {data:[sale,ordinary,manual]}, {data:[{kind:'unknown',amount:450000}]},
      {data:[{...sale,amount:120000.5},ordinary,manual,opening]},
    ]) expect(()=>debtStatement({...snapshot,...patch},'client',450000)).toThrow()
  })
})
