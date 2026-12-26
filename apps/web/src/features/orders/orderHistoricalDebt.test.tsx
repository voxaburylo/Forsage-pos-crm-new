import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { OrderPhoneCard } from './OrderPhoneCard'
import { OrdersDesktopList, type ListOrder } from './OrdersDesktopList'
import type { CustomerOrder } from './ordersPageModel'
import { DebtPaymentMethods } from '../customers/DebtPaymentMethods'

// The floating status menu measures the browser viewport. The monetary labels live outside it.
vi.mock('./OrderStageMenu', () => ({ OrderStageMenu: () => null }))
const noop = () => {}
describe('debt at handover and current debt', () => {
  it.each(['completed', 'archived'])('keeps the historic amount neutral for a %s order after repayment', status => {
    const order: ListOrder = {
      id:'one', order_number:11, kp_number:null, status, sale_id:'sale', source:'walk_in',
      created_at:'2026-11-16T12:00:00Z', comment:null, vehicle_info:null, items:[],
      customer:{id:'c',full_name:'Клієнт',phone:'0000000000'},
      total_amount:150000, discount_amount:5000, prepayment:20000, total_paid:20000,
    }
    const desktop = renderToStaticMarkup(<OrdersDesktopList orders={[order]} loading={false} search="" picked={new Set()}
      onPick={noop} onPickAll={noop} onQuickOrder={noop} onOpen={noop} onDelete={noop}
      stageOf={()=>({label:'Видано',color:'green'})} canDelete={false}/>)
    const phone = renderToStaticMarkup(<OrderPhoneCard order={order as CustomerOrder} picked={false} search=""
      onPick={noop} grouped={false} selecting={false} onQuickOrder={noop} onOpen={noop}
      onRepeat={noop} onDelete={noop} canDelete={false}/>)
    for (const html of [desktop,phone]) {
      expect(html).toMatch(/Видано в борг[^₴]*1\s?250,00/)
      expect(html).not.toMatch(/text-red-\d+[^<>]*>Видано в борг|text-red-\d+[^<>]*>1\s?250,00/)
      expect(html).not.toContain('Борг клієнта зараз')
    }
  })

  it.each([false,true])('provides the same methods in either theme (dark=%s)', dark => {
    const html=renderToStaticMarkup(<DebtPaymentMethods method="transfer" dark={dark} onChange={noop}/>)
    expect(html).toMatch(/Готівка.*Термінал.*aria-pressed="true"[^>]*>Переказ/)
    expect(html.match(/aria-pressed="true"/g)).toHaveLength(1)
  })
})
