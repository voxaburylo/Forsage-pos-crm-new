import type { orderApi, CreateOrderPayload, CustomerOrder } from './orderApi'

type OrderWriter = Pick<typeof orderApi, 'create' | 'update' | 'updateStatus'>

export async function saveOrderForm(writer: OrderWriter, payload: CreateOrderPayload, options: {
  id?: string; version?: string; activate: boolean; onPersisted: (order: CustomerOrder) => void
}): Promise<{ order: CustomerOrder; activationError: unknown | null }> {
  // 28.11.2026: чернетка товар не бронює. Новий бланк, який одразу «Оформити», створюється оформленим — інакше запис,
  // що чекає в черзі ПК менеджера (головний ПК недоступний), після доставки лишився б чернеткою без броні.
  // Сервер це поле не приймає й не зберігає — там, як і раніше, оформлює окремий крок нижче.
  const result = options.id
    ? await writer.update(options.id, { ...payload, expected_updated_at: options.version })
    : await writer.create(options.activate && !payload.initial_status ? { ...payload, initial_status: 'new' } : payload)
  const order = result.data
  if (!order?.id) throw new Error('Не отримано ідентифікатор замовлення')
  // Once persisted, never offer to create this document again after a status failure.
  options.onPersisted(order)
  // A durable local draft is not a confirmed reservation or registration on the hub.
  if (order.lan_sync && order.lan_sync.state !== 'cached') return { order, activationError: null }
  if (options.activate && ['lead', 'quoted'].includes(order.status)) {
    try { await writer.updateStatus(order.id, 'new') }
    catch (activationError) { return { order, activationError } }
  }
  return { order, activationError: null }
}
