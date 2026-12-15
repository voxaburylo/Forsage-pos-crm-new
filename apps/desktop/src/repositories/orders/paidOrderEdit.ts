type PaidOrder = { total_amount: number; total_paid: number; prepayment: number; discount_amount: number; customer_id?: string | null }

/** Payments belong to the original customer. A guest can still be linked for the first time. */
export function assertPaidFits(order: PaidOrder, nextTotal: number, customerId?: string | null) {
  const paid = Math.max(Number(order.total_paid ?? 0), Number(order.prepayment ?? 0))
  if (paid > 0 && order.customer_id && customerId !== undefined && customerId !== order.customer_id) {
    throw new Error('За замовлення вже внесено кошти. Змінити або прибрати клієнта після оплати не можна.')
  }
  // An unpriced quote may already carry a deposit. A note-only edit must still be possible.
  if (nextTotal === Number(order.total_amount)) return
  if (paid > Math.max(0, nextTotal - Number(order.discount_amount ?? 0))) {
    throw new Error('Нова сума замовлення менша за вже внесену оплату. Звірте оплату або скасуйте замовлення із зарахуванням коштів клієнту.')
  }
}
