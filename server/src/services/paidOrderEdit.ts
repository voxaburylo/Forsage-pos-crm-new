import { AppError } from '../middleware/errorHandler.js'

/** A customer-linked payment cannot silently be applied to another customer at edit or sync. */
export function assertPaidOrderCustomer(order: { customer_id?: string | null; total_paid?: number; prepayment?: number }, customerId?: unknown) {
  if (order.customer_id && customerId !== undefined && customerId !== order.customer_id &&
      Math.max(Number(order.total_paid ?? 0), Number(order.prepayment ?? 0)) > 0) {
    throw new AppError('PAID_ORDER_CUSTOMER_LOCKED', 'За замовлення вже внесено кошти. Змінити або прибрати клієнта після оплати не можна.', 409)
  }
}
