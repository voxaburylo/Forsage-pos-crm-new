import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { orderCardTitle } from './orderCardTitle'
import { openOrdersShort } from './CustomerOpenOrders'
import { webOrderCarText } from './WebOrderCars'

// 11.12.2026 (перевірка вкладки «Замовлення», незручності 12–17): вигляд списку, картки й бланка.
const read = (name: string) => readFileSync(new URL(name, import.meta.url), 'utf8')

describe('orders: a denser list and card on the phone, labelled buttons', () => {
  it('the phone card of the list lives in its own file and keeps everything on fewer lines', () => {
    // 12.12.2026: таблицю списку винесено з OrdersPage.tsx в OrdersTable.tsx.
    const page = read('./OrdersPage.tsx') + read('./OrdersTable.tsx'), card = read('./OrderPhoneCard.tsx')
    expect(page).toContain('<OrderPhoneCard key={o.id} order={o} search={search}')
    expect(read('./OrdersPage.tsx').split('\n').length).toBeLessThan(1800)
    for (const part of ['formatDateTime(o.created_at)', 'const contact = orderContact(current)', 'navigator.clipboard.writeText(contact.phone)', '>{contact.phone}</button>', '<OrderCardCars info={o.vehicle_info}', 'data-order-more-items', 'Внесено {formatMoney(paid)}', 'orderBalanceLabel(o.status)', 'formatMoney(openOrder && due>0 ? due : orderPayable(o))', 'title="Оформити замовлення клієнта"', 'title="Повторити"', 'title="Видалити замовлення"']) expect(card, part).toContain(part)
    expect(card).toContain('showAll ? Infinity : 2')
    expect(card).toContain('data-order-menu')
    expect(page).not.toContain('База замовлень')
  })

  it('the number comes first in the card title', () => {
    expect(orderCardTitle('#251', '10.12.2026')).toBe('#251 · 10.12.2026')
    expect(read('./OrderDetailPage.tsx')).toContain('title={orderCardTitle(formatOrderNo(order), formatDate(order.created_at))}')
  })

  it('labels the shelf check separately from the final handover', () => {
    const card = read('./OrderDetailPage.tsx')
    expect(card).toContain('<span>Редагувати</span>')
    expect(card).toContain('<span>Звірити товар</span>')
    expect(card).not.toContain('🧺')
    expect(card).toContain('<span>Видати товар</span>')
    expect(card).toContain('<span className="sm:hidden">Оплата</span>')
    expect(read('./ViberCopyButton.tsx')).toContain('<span className="sm:hidden">Вайбер</span>')
    // 11.12.2026 («Так, усі 9»): документи — одна кнопка зі словом «Документи», пункти меню — повними назвами.
    const documents = read('./OrderDocumentButtons.tsx')
    expect(documents).toContain('Документи <ChevronDown')
    for (const name of ['Рахунок-фактура', 'Видаткова накладна', 'Бланк замовлення', 'Збірочний лист', 'Квитанція']) expect(documents).toContain(name)
  })
})

describe('order form: aligned row on the PC, a shorter top on the phone, the same car fields', () => {
  it('a saved row keeps the place of «Знижка, %»; the supplier field is as tall as the others', () => {
    const row = read('./OrderLineRow.tsx')
    expect(row).toContain('{cardPct !== undefined && !discountableLine(row, cardPct) && <span className="hidden lg:order-4 lg:block lg:w-20" aria-hidden data-line-discount-gap />}')
    expect(read('./SupplierQuickPicker.tsx')).toMatch(/min-h-11 min-w-0 flex-1 [^"]*text-base [^"]*lg:min-h-9/)
  })

  it('the open-orders notice is one line on the phone until tapped', () => {
    expect(openOrdersShort(1)).toBe('У клієнта є відкрите замовлення — дописати туди')
    expect(openOrdersShort(3)).toBe('У клієнта є відкриті замовлення (3) — дописати туди')
    const notice = read('./CustomerOpenOrders.tsx')
    expect(notice).toContain('md:hidden" data-open-orders-toggle')
    expect(notice).toContain('Дописати в {order.number}')
  })

  it('the next car of the simple phone form is typed in the same fields as the first', () => {
    expect(webOrderCarText({ make: ' VW ', model: 'Golf', year: '2008' })).toBe('VW Golf 2008')
    expect(webOrderCarText({ make: 'Skoda', model: '', year: undefined })).toBe('Skoda')
    expect(webOrderCarText({})).toBe('')
    const cars = read('./WebOrderCars.tsx')
    for (const label of ['label="Марка авто"', 'label="Модель"', 'label="Рік"', 'label="VIN"']) expect(cars, label).toContain(label)
  })
})
