import { useEffect, useRef } from 'react'
import { customerApi } from '@/features/customers/customerApi'
import type { Customer } from '@/types/customer'
import { looksLikeProductBarcode } from './orderFormKeys'

/**
 * Скан дисконтної картки клієнта в пошук ТОВАРУ бланка замовлення (05.12.2026, власник: «щоб можна було знайти клієнта
 * по штрихкоду картки, тих, що ми створюємо на касі»).
 *
 * У полі пошуку клієнта картка знаходилась і раніше. Але курсор часто стоїть у пошуку товару (після вибору клієнта,
 * у редагуванні, на телефоні бланк відкривається одразу на «Запчастинах») — тоді картка шукалась як товар і не
 * знаходилась. Тепер: 13–14 цифр, товару з таким кодом немає, а клієнт із такою карткою є — віддаємо його бланку.
 * Пошук — тим самим шляхом, що й список клієнтів (каса — своя база, веб — сервер), збіг лише точний.
 */
export function customerByCard(customers: readonly Customer[], code: string): Customer | null {
  const want = code.trim()
  return customers.find(customer => (customer.card_barcode ?? '').trim() === want) ?? null
}

export function shouldLookUpCard(state: { query: string; settledQuery: string; loading: boolean; productCount: number }): boolean {
  const q = state.query.trim()
  return looksLikeProductBarcode(q) && !state.loading && state.settledQuery.trim() === q && state.productCount === 0
}

export function useCustomerCardScan(options: { query: string; settledQuery: string; loading: boolean; productCount: number; onCustomer: (customer: Customer) => void }) {
  const { query, settledQuery, loading, productCount } = options
  const onCustomer = useRef(options.onCustomer)
  useEffect(() => { onCustomer.current = options.onCustomer })
  const asked = useRef('')
  useEffect(() => {
    if (!shouldLookUpCard({ query, settledQuery, loading, productCount })) return
    const code = query.trim()
    if (asked.current === code) return
    asked.current = code
    let active = true
    void customerApi.list({ search: code, per_page: 5 })
      .then(answer => { const found = customerByCard(answer.data ?? [], code); if (active && found) onCustomer.current(found) })
      .catch(() => { /* немає звʼязку — лишається звичайне «не знайдено» */ })
    return () => { active = false }
  }, [query, settledQuery, loading, productCount])
}
