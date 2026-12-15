import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

// 11.12.2026, скарга власника зі знімками картки №36 і списку на ПК: «много мелких деталей, сильно перегружено мелочами».
// Запропоновано 9 прибирань, відповідь — «Так, усі 9». «Борг» (п. 5) перевіряє orderListDebt.test.ts.
const read = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8')

describe('order list on the PC: fewer small details', () => {
  const list = read('./OrdersDesktopList.tsx')
  it('1–2: no «Відкрити» and no «Повторити» in the row — the row opens on a click, repeat is in the card «Дії»', () => {
    expect(list).not.toContain('>Відкрити</Button>')
    expect(list).not.toContain('title="Повторити замовлення"')
    expect(list).toContain('onClick={() => onOpen(order)} data-order-card')
    expect(read('./OrderDetailPage.tsx')).toContain('🔄 Повторити замовлення')
  })
  it('3: only «Сайт» and «Telegram» get a source badge', () => {
    expect(list).toContain("const SOURCE_BADGE: Record<string, string> = { site: 'Сайт', telegram_bot: 'Telegram' }")
    expect(list).not.toContain("'Магазин'")
    expect(list).not.toContain("'Мобільний'")
  })
  it('4: the date without the hour and the clock icon (the hour stays in the hint)', () => {
    expect(list).not.toContain('<Clock')
    expect(list).toContain('title={formatDateTime(order.created_at)}>{formatDate(order.created_at)}')
  })
  // 12.12.2026 (власник: «каталожные номера немного крупнее и чтоб копировалось по нажатию») — номер повернувся,
  // крупніший (13 px) і копіюється натиском; значків копіювання як і раніше немає.
  it('6: no copy icons; the catalogue number is larger and copies on a click, like the phone and the VIN', () => {
    expect(list).toContain("copy(item.sku ?? '', 'Номер скопійовано')")
    expect(list).toContain('font-mono text-[13px] font-semibold')
    expect(list).not.toContain('<Copy')
    expect(list).toContain('const contact = orderContact(order)')
    expect(list).toContain("copy(contact.phone, 'Телефон скопійовано')")
    expect(list).toContain("copy(vin, 'VIN скопійовано')")
  })
})

describe('order card: fewer small details', () => {
  const card = read('./OrderDetailPage.tsx')
  it('7: no second date next to the status — it is in the title', () => {
    expect(card).toContain('title={orderCardTitle(formatOrderNo(order), formatDate(order.created_at))}')
    expect(card).not.toContain('<span className="text-xs text-gray-400">{formatDate(order.created_at)}</span>')
  })
  it('8: no payments yet — one line with the till button, no notice, no «Ще не було оплат», no repeated sums', () => {
    expect(card).toContain('const noPaymentsYet = payments.length === 0 && totalPaid <= 0 && !order.lan_sync')
    const collapsed = card.slice(card.indexOf('{noPaymentsYet ?'), card.indexOf(')) : ('))
    expect(collapsed).toContain('data-order-payments-collapsed')
    expect(collapsed).toContain('Оплата / видача через касу')
    expect(collapsed).not.toContain('Гроші за замовлення приймаються')
    expect(collapsed).not.toContain('Ще не було оплат')
    expect(collapsed).not.toContain('Сплачено')
  })
  it('9: one «Документи» button instead of two in the header; the print items left «Дії»', () => {
    const header = card.slice(card.indexOf('<OrderDocumentButtons'), card.indexOf('data-order-actions-menu'))
    expect(header).not.toContain('Квитанція')
    expect(card).not.toContain('📋 Збірочний лист')
    expect(card).not.toContain('printOrderReceipt(')
  })
})
