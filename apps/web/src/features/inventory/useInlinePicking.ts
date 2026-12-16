import { useEffect, useRef, useState, type ReactNode } from 'react'
import { productApi } from '@/features/products/productApi'
import { invoiceActionError } from '@/features/suppliers/invoiceActions'
import { playErrorTone, playSuccessBeep } from '@/lib/audioService'
import { pickingApi, type EnrichedCustomerOrder as Order, type EnrichedOrderItem as Item } from './pickingApi'
import { lookupFactoryBarcode, rememberFactoryCode } from './factoryBarcode'
import { InventoryWriteQueue } from './inventoryWriteQueue'
import { countAfterScan, restoreCounts, saveCounts, type PickCounts } from './pickingCount'
import { inlineScan, pickingOpen, pickingSummary, samePickItem } from './inlinePickingModel'
import { exactScanProducts } from './pickingScan'

export type InlinePickingProps = {
  order: Order
  issueNotes?: Record<string,string>
  issueHeading?: ReactNode
  issueLine?: (item:Item)=>ReactNode
  onRefresh: () => Promise<void>
  onBusy: (busy: boolean) => void
  disabled: boolean
}

export async function lookupStockLine(items: Item[], scanned: string) {
  const { data } = await productApi.search(scanned, 10, { silent: true })
  const ids = exactScanProducts(scanned, data)
  let match = inlineScan(items, scanned, ids)
  let factory = null
  if (!ids.length && match.kind === 'unknown') {
    factory = await lookupFactoryBarcode(scanned)
    if (factory) match = inlineScan(items, scanned, factory.productIds, factory.articleCodes)
  }
  if (match.kind === 'ambiguous') throw Error('Код підходить кільком товарам. Звірте артикул і виберіть позицію вручну.')
  if (match.kind === 'unknown') throw Error('«' + scanned + '» не знайдено серед складських товарів цього замовлення.')
  if (match.kind === 'already') throw Error('Уже зібрано: ' + match.item.name)
  return { item: match.item, factory }
}

/** Компонент монтується з ключем замовлення. Обробники черги беруть останню підтверджену версію
 * без очікування перемальовування списку. Наступний скан не може випередити попередній запис. */
export function useInlinePicking(props: InlinePickingProps) {
  const { order, disabled, onBusy, onRefresh } = props
  const [counts, setCounts] = useState(() => restoreCounts(order))
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ error: boolean; text: string; itemId?: string }>({ error: false, text: '' })
  const [queue] = useState(() => new InventoryWriteQueue())
  const session = useRef({ order, counts, pending: 0, active: true, problem: '', disabled, needsRead: false })
  const input = useRef<HTMLInputElement>(null)

  function updateCounts(next: PickCounts) {
    const state = session.current
    state.counts = next
    saveCounts(state.order, next)
    if (state.active) setCounts(next)
  }
  useEffect(() => {
    const state = session.current
    state.active = true
    return () => {
      state.active = false
      if (state.pending) onBusy(false)
    }
  }, [])
  useEffect(() => { session.current.disabled = disabled }, [disabled])
  function acceptOrder(nextOrder: Order) {
    const state = session.current
    const previous = state.order
    state.order = nextOrder
    state.needsRead = false
    const next: PickCounts = {}
    for (const item of nextOrder.items) {
      if (item.item_status === 'pending' && state.counts[item.id] && previous.items.some(old => samePickItem(old, item)))
        next[item.id] = state.counts[item.id]
    }
    updateCounts(next)
  }
  useEffect(() => { acceptOrder(order) }, [order])

  async function commit(write: () => Promise<Order>, itemId?: string) {
    const state = session.current
    try {
      state.order = await write()
    } catch (error) {
      // Відповідь могла загубитися після запису. Не повторюємо дію автоматично.
      state.needsRead = true
      if (state.active) await onRefresh().catch(() => undefined)
      throw error
    }
    if (itemId) {
      const next = { ...state.counts }
      delete next[itemId]
      updateCounts(next)
    }
    if (!state.active) return
    try { await onRefresh() }
    catch {
      state.needsRead = true
      throw Error('Каса зберегла зміни. Не вдалося оновити список. Відкрийте замовлення знову.')
    }
  }

  function run(work: (current: Order) => Promise<string>, scan = false, itemId?: string) {
    const state = session.current
    if (state.disabled || !pickingOpen(state.order) || (state.pending && !scan)) return
    if (state.pending++ === 0) {
      state.problem = ''
      setMessage({ error: false, text: '' })
      setBusy(true)
      onBusy(true)
    }
    void queue.run(async () => {
      try {
        if (!state.active) return
        // Після збою наступний код може дійти до черги раніше, ніж React покаже свіжу версію.
        // Відновлюємо її до пошуку, щоб не втратити першу штуку наступного товару.
        if (state.needsRead) {
          const latest = (await pickingApi.getOrderDetails(order.id)).data
          if (!state.active) return
          if (!latest || latest.id !== order.id || !pickingOpen(latest)) throw Error('Звірте замовлення з касою.')
          acceptOrder(latest)
        }
        if (state.disabled || !pickingOpen(state.order)) throw Error('Замовлення змінилося. Звірте позиції.')
        const text = await work(state.order)
        if (state.active) {
          if (!state.problem) setMessage({ error: false, text })
          playSuccessBeep()
        }
      } catch (error) {
        if (!state.active) return
        state.problem = invoiceActionError(error, 'Не вдалося підтвердити збірку. Звірте позиції.')
        setMessage({ error: true, text: state.problem, itemId })
        playErrorTone()
      } finally {
        if (--state.pending === 0 && state.active) {
          setBusy(false)
          onBusy(false)
          if (scan && document.activeElement === document.body) input.current?.focus({ preventScroll: true })
        }
      }
    })
  }

  function scan(scanned: string) {
    if (!scanned) return
    run(async current => {
      const { item, factory } = await lookupStockLine(current.items, scanned)
      const state = session.current
      if (!state.active || state.disabled || !pickingOpen(state.order) || current.updated_at !== state.order.updated_at ||
        !state.order.items.some(row => samePickItem(row, item))) throw Error('Замовлення змінилося. Відскануйте ще раз.')
      const progress = countAfterScan(item, state.counts)
      if (progress.complete) await commit(() => pickingApi.pickVersioned(current, item.id, 'arrived'), item.id)
      else updateCounts({ ...state.counts, [item.id]: progress.count })
      if (factory && state.active) void rememberFactoryCode(item, factory)
      return progress.complete ? 'Зібрано · ' + item.name : ''
    }, true)
  }

  function toggle(item: Item, status: 'arrived' | 'pending' | 'ordered') {
    // Не чекаємо відповіді каси. Наступний скан вже може надходити в чергу.
    if (window.matchMedia('(pointer:fine)').matches &&
      (document.activeElement === document.body || document.activeElement?.matches('[data-picking-toggle], [data-picking-arrival]'))) {
      input.current?.focus({preventScroll:true})
    }
    run(async current => {
      if (!current.items.some(row => samePickItem(row, item))) throw Error('Стан позиції змінився. Звірте замовлення.')
      await commit(() => pickingApi.pickVersioned(current, item.id, status), item.id)
      return ''
    }, false, item.id)
  }

  function saveCell(cell: string) {
    run(async current => {
      if (!pickingSummary(current).canStore || current.updated_at !== order.updated_at) throw Error('Звірте збірку перед збереженням комірки.')
      await commit(() => pickingApi.setVersionedCell(current, cell))
      return 'Комірку збережено'
    })
  }

  return { busy, counts, message, input, scan, toggle, saveCell }
}
