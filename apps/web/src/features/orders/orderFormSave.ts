import type { orderApi, CreateOrderPayload, CustomerOrder } from './orderApi'

type OrderWriter = Pick<typeof orderApi, 'create' | 'update' | 'updateStatus'>

/**
 * Відмови старої каси (до 28.11.2026), яка ще не знає початкового стану 'new' (orders/orderInitialStatus.ts):
 * або «некоректний стан», або — раніше за нього — перевірка «та сама сторінка блокнота вдруге», яку стара каса
 * робила для будь-якого початкового стану (нова — лише для станів блокнота).
 */
const OLD_TILL_REFUSALS = ['Некоректний початковий стан замовлення', 'Дубль не створено']

export async function saveOrderForm(writer: OrderWriter, payload: CreateOrderPayload, options: {
  id?: string; version?: string; activate: boolean; onPersisted: (order: CustomerOrder) => void
}): Promise<{ order: CustomerOrder; activationError: unknown | null }> {
  // 28.11.2026: чернетка товар не бронює. Новий бланк, який одразу «Оформити», створюється оформленим — інакше запис,
  // що чекає в черзі ПК менеджера (головний ПК недоступний), після доставки лишився б чернеткою без броні.
  // Сервер це поле не приймає й не зберігає — там, як і раніше, оформлює окремий крок нижче.
  const registerAtOnce = !options.id && options.activate && !payload.initial_status
  let result
  if (options.id) {
    const edit = { ...payload, expected_updated_at: options.version }
    result = options.activate
      ? await writer.update(options.id, edit, { registerOnDelivery: true })
      : await writer.update(options.id, edit)
  }
  else if (!registerAtOnce) result = await writer.create(payload)
  else {
    try { result = await writer.create({ ...payload, initial_status: 'new' }) }
    catch (error) {
      // 29.11.2026 (самоперевірка): веб оновлюється одразу, а каса — пізніше. Стара каса відмовляє на новий стан ще до
      // запису — тоді створюємо, як раніше (чернеткою), і оформлюємо окремим кроком нижче. Інші помилки — як є.
      if (!(error instanceof Error) || !OLD_TILL_REFUSALS.some(text => error.message.includes(text))) throw error
      result = await writer.create(payload)
    }
  }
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
