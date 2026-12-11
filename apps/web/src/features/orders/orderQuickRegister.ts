import { formatOrderNo } from './orderActions'
import { missingPurchaseError } from './orderPriceView'

/**
 * Кнопка «Оформити» на чернетці у списку замовлень (11.12.2026, перевірка вкладки замовлень; слово власника
 * «Виправляй»; винесено з OrdersPage.tsx — правило великих файлів).
 *
 * Було: кнопка одразу переводила чернетку в замовлення. Бланк при «Оформити замовлення» вимагає закупку в позиціях
 * «під замовлення» (пакет 170), а ця кнопка те саме правило обходила — замовлення виходило із «закупка не вказана».
 * Тепер правило одне (missingPurchaseError): немає закупки — чернетка лишається чернеткою, а працівник бачить, у якій
 * позиції її вписати. Хто закупку не бачить, того не зупиняємо — як і в бланку.
 */
interface QuickOrderItem { name?: string | null; buy_price?: number | null; source_type?: string; item_type?: string; item_status?: string; is_draft_note?: boolean }
interface QuickOrder { id: string; order_number?: number | null; kp_number?: string | null; items?: ReadonlyArray<QuickOrderItem> | null }

/** Чому чернетку не можна оформити зі списку; null — можна. */
export function quickRegisterRefusal(order: QuickOrder, canSeePurchase: boolean): string | null {
  const rows = (order.items ?? []).filter(item => !item.is_draft_note).map(item => ({
    name: item.name ?? '', buy_price: String(item.buy_price ?? 0), source_type: item.source_type, item_type: item.item_type, item_status: item.item_status,
  }))
  const at = rows.findIndex(row => missingPurchaseError([row], canSeePurchase) !== null)
  if (at < 0) return null
  return `${formatOrderNo(order)} не оформлено. Рядок ${at + 1} «${rows[at].name.trim()}»: не вказано закупку. Відкрийте чернетку, впишіть закупку й натисніть «Оформити замовлення».`
}

/** Оформлює чернетку зі списку. Повертає причину відмови або null, коли оформлено. */
export async function quickRegisterOrder(order: QuickOrder, canSeePurchase: boolean, register: (id: string) => Promise<unknown>): Promise<string | null> {
  const refusal = quickRegisterRefusal(order, canSeePurchase)
  if (refusal) return refusal
  await register(order.id)
  return null
}
