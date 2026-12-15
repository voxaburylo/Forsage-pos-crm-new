/** Checked inside the order payment transaction, after replaying a previously committed ID. */
export type PaymentSnapshot = {
  customer_id: string | null
  updated_at: string
  due: number
  paid: number
}

export function assertPaymentSnapshot(expected: PaymentSnapshot | undefined, order: {
  customer_id: string | null; updated_at: string; prepayment: number; total_paid: number
}, due: number) {
  if (expected === undefined) return
  if (!expected || !expected.updated_at || expected.updated_at !== order.updated_at ||
      expected.customer_id !== (order.customer_id ?? null) || expected.due !== due ||
      expected.paid !== Math.max(order.prepayment || 0, order.total_paid || 0)) {
    throw Error('Замовлення або оплата змінилися. Оновіть замовлення та звірте залишок.')
  }
}
