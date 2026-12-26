import { useRef, useState, useCallback, useEffect } from 'react'
import { stockWarningText } from './stockWarning'
import { Minus, Trash2, User, X, Plus as PlusIcon } from 'lucide-react'
import { usePOSStore } from '@/stores/posStore'
import type { POSItem } from '@/stores/posStore'
import { memo } from 'react'
import { useAuthStore } from '@/stores/authStore'
import { formatMoney } from '@/lib/utils'
import { toast } from '@/components/ui/Toast'
import { adminApi } from '@/features/admin/adminApi'
import { posLineCost, posLineGross } from './posMoney'
import { CustomerOrdersChip } from './CustomerOrdersChip'
import { ConfirmDialog } from '@/components/ui/ConfirmDialog'

interface Props {
  onPay: () => void
  onSelectCustomer: () => void
  onEditCustomer?: () => void
  customerEditLoading?: boolean
  onClear: () => void
  onClearCustomer?: () => void
  /** Скільки чеків відкладено; кнопка з'являється, лише коли вони є (раніше про них знала тільки F8). */
  suspendedCount?: number
  onShowSuspended?: () => void
}

function canUserDiscount(): boolean {
  const session = useAuthStore.getState().session
  const role = session?.user?.app_metadata?.role as string | undefined
  return role ? ['owner', 'admin', 'manager'].includes(role) : false
}

// ================================================================
// ReceiptPanel
// ================================================================

const ReceiptItemRow = memo(function ReceiptItemRow({
  item,
  isSelected,
  userCanDiscount,
  maxDiscountPct,
}: {
  item: POSItem
  isSelected: boolean
  userCanDiscount: boolean
  maxDiscountPct: number
}) {
  const [isEditingQty, setIsEditingQty] = useState(false)
  const [qtyDraft, setQtyDraft] = useState(String(item.qty))
  // Поки касир набирає знижку, показуємо саме набраний текст. Раніше поле
  // після кожної цифри переписувалось у «5.00», і набрати «50» було неможливо.
  const [discountDraft, setDiscountDraft] = useState<string | null>(null)
  const discountBeforeEdit = useRef(item.discount)
  const qtyInputRef = useRef<HTMLInputElement>(null)
  const remove = () => usePOSStore.getState().removeItem(item.productId)
  const updateQty = (qty: number) => usePOSStore.getState().updateQty(item.productId, qty)

  useEffect(() => {
    if (!isEditingQty) {
      setQtyDraft(String(item.qty))
      return
    }
    const frame = requestAnimationFrame(() => {
      qtyInputRef.current?.focus()
      qtyInputRef.current?.select()
    })
    return () => cancelAnimationFrame(frame)
  }, [isEditingQty, item.qty])

  const commitQty = () => {
    const value = Number(qtyDraft.trim().replace(',', '.'))
    setIsEditingQty(false)
    if (!Number.isFinite(value) || value <= 0) {
      setQtyDraft(String(item.qty))
      toast.warning('Введіть кількість більше нуля')
      return
    }
    const qty = +value.toFixed(3)
    if (item.qtyOnHand < qty) {
      toast.warning(stockWarningText(item.name, item.qtyOnHand, item.unit))
    }
    updateQty(qty)
  }

  const parseDiscount = (raw: string) => {
    const value = Number(raw.trim().replace(',', '.'))
    return Number.isFinite(value) && value > 0 ? Math.round(value * 100) : 0
  }

  const finishDiscountEdit = () => {
    if (discountDraft === null) return
    const kopecks = parseDiscount(discountDraft)
    setDiscountDraft(null)
    const gross = posLineGross(item.unitPrice, item.qty)
    const pct = gross > 0 ? Math.min(kopecks, gross) / gross * 100 : 0
    // Налаштування «Максимальна знижка»: попереджаємо, рішення лишається за касиром.
    if (kopecks !== discountBeforeEdit.current && maxDiscountPct < 100 && pct > maxDiscountPct + 0.005
      && !window.confirm(`Знижка ${pct.toFixed(1)}% на «${item.name}» більша за максимальну з налаштувань (${maxDiscountPct}%).\n\nЗалишити таку знижку?`)) {
      usePOSStore.getState().setDiscount(item.productId, discountBeforeEdit.current)
      return
    }
    if (posLineCost(item) > 0 && item.discount < Math.min(kopecks, gross)) {
      toast.warning(`Знижку на «${item.name}» обмежено: товар не продається нижче закупівельної ціни`)
    }
  }

  return (
    <SwipeableItem onDelete={remove}>
      <div data-receipt-row={item.productId}
        onClick={() => usePOSStore.getState().setSelectedProductId(item.productId)}
        className={`receipt-item py-3 px-3 -mx-1 rounded-xl border-2 cursor-pointer transition-all active-press ${
          isSelected ? 'border-yellow-400 bg-yellow-400/5' : 'border-transparent hover:bg-gray-800/30'
        }`}
      >
        <div className="flex items-start justify-between gap-2 mb-1.5">
          {item.photoUrl && (
            <img
              src={item.photoUrl}
              alt=""
              className="w-9 h-9 shrink-0 rounded-lg border border-gray-700 object-cover"
              loading="lazy"
            />
          )}
          <div className="flex-1 min-w-0">
            <p className="text-white text-sm leading-tight font-medium line-clamp-2 [overflow-wrap:anywhere]" title={item.name}>
              {item.requiresCoreReturn && (
                <span className="mr-1.5 inline-block bg-yellow-950 border border-yellow-800 text-yellow-500 text-[8px] px-1 py-0.5 rounded font-bold uppercase tracking-wider">
                  ♻️ Обмін
                </span>
              )}
              {item.name}
            </p>
            <p className="mt-1 text-sm font-semibold text-amber-200">
              <span className="text-xs font-normal text-gray-400">За 1 {item.unit}: </span>
              {formatMoney(item.unitPrice)}
              {item.requiresCoreReturn && ` • Застава: +${formatMoney(item.coreDepositAmount ?? 0)}`}
            </p>
          </div>
          <button
            onClick={(e) => { e.stopPropagation(); remove() }}
            className="text-gray-400 hover:text-red-400 transition-colors shrink-0 touch-target ripple rounded-lg flex items-center justify-center"
            aria-label={`Видалити ${item.name}`}
            title="Видалити позицію"
          >
            <Trash2 size={16} />
          </button>
        </div>
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <button
              // П. 9: «−» на останній штуці прибирав позицію мовчки; для цього є смітник.
              disabled={item.qty <= 1}
              onClick={(e) => { e.stopPropagation(); updateQty(+(item.qty - 1).toFixed(3)) }}
              className="w-12 h-12 rounded-xl bg-[#2C2C2C] text-white hover:bg-gray-600 disabled:opacity-30 flex items-center justify-center active-press ripple touch-target"
              style={{ minWidth: 48, minHeight: 48 }}
              aria-label={`Зменшити кількість ${item.name}`}
            >
              <Minus size={20} />
            </button>
            {isEditingQty ? (
              <div
                className="w-20 h-12 flex items-center rounded-xl bg-[#2C2C2C] border-2 border-yellow-400 overflow-hidden"
                onClick={(e) => e.stopPropagation()}
              >
                <input
                  ref={qtyInputRef}
                  type="text"
                  inputMode="decimal"
                  value={qtyDraft}
                  data-scanner-ignore="true"
                  onChange={(e) => setQtyDraft(e.target.value)}
                  onBlur={commitQty}
                  onKeyDown={(e) => {
                    e.stopPropagation()
                    if (e.key === 'Enter') {
                      e.preventDefault()
                      commitQty()
                    } else if (e.key === 'Escape') {
                      e.preventDefault()
                      setQtyDraft(String(item.qty))
                      setIsEditingQty(false)
                    }
                  }}
                  className="min-w-0 w-full h-full bg-transparent text-white text-lg font-semibold text-center tabular-nums outline-none"
                  aria-label={`Кількість ${item.name}`}
                />
                <span className="pr-2 text-gray-500 text-xs shrink-0">{item.unit}</span>
              </div>
            ) : (
              <button
                onClick={(e) => {
                  e.stopPropagation()
                  usePOSStore.getState().setSelectedProductId(item.productId)
                  setQtyDraft(String(item.qty))
                  setIsEditingQty(true)
                }}
                className="text-white text-lg font-semibold w-20 text-center h-12 flex items-center justify-center hover:bg-[#2C2C2C] rounded-xl transition-colors touch-target"
                style={{ minHeight: 48 }}
                aria-label={`Змінити кількість ${item.name}`}
                title="Натисніть і введіть кількість"
              >
                {item.qty} <span className="text-gray-500 text-xs ml-0.5">{item.unit}</span>
              </button>
            )}
            <button
              onClick={(e) => {
                e.stopPropagation()
                const newQty = +(item.qty + 1).toFixed(3)
                if (item.qtyOnHand < newQty) {
                  toast.warning(stockWarningText(item.name, item.qtyOnHand, item.unit))
                }
                updateQty(newQty)
              }}
              className="w-12 h-12 rounded-xl bg-[#2C2C2C] text-white hover:bg-gray-600 flex items-center justify-center active-press ripple touch-target"
              style={{ minWidth: 48, minHeight: 48 }}
              aria-label={`Збільшити кількість ${item.name}`}
            >
              <PlusIcon size={20} />
            </button>
          </div>
          <span className="text-white font-bold text-base">{formatMoney(item.total)}</span>
        </div>
        {userCanDiscount && (
          <div className="mt-2 flex items-center gap-2">
            <label className="text-gray-500 text-xs">Знижка:</label>
            <input
              type="text" inputMode="decimal"
              value={discountDraft ?? (item.discount / 100).toFixed(2)}
              onClick={(e) => e.stopPropagation()}
              onFocus={(e) => {
                discountBeforeEdit.current = item.discount
                setDiscountDraft(item.discount > 0 ? (item.discount / 100).toFixed(2) : '')
                const target = e.currentTarget
                window.setTimeout(() => target.select(), 0)
              }}
              onChange={(e) => {
                setDiscountDraft(e.target.value)
                usePOSStore.getState().setDiscount(item.productId, parseDiscount(e.target.value))
              }}
              onBlur={finishDiscountEdit}
              onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur() }}
              className="w-24 bg-[#2C2C2C] text-orange-400 text-sm text-center rounded-xl px-3 py-2 border border-gray-700 focus:outline-none focus:border-orange-400"
            />
            <span className="text-gray-500 text-xs">₴</span>
          </div>
        )}
        {item.discount > 0 && posLineCost(item) > 0 && item.total <= posLineCost(item) && (
          <p className="mt-1 text-[11px] text-amber-300">Ціна по собівартості — нижче товар не продається</p>
        )}
        {isSelected && (
          <div className="mt-1.5 flex gap-3 text-gray-500 text-[10px]">
            <span>Del — видалити</span>
            <span>Натисніть кількість і введіть число</span>
          </div>
        )}
      </div>
    </SwipeableItem>
  )
})

export function ReceiptPanel({ onPay, onSelectCustomer, onEditCustomer, customerEditLoading = false, onClear, onClearCustomer, suspendedCount = 0, onShowSuspended }: Props) {
  const store = usePOSStore()
  const userCanDiscount = canUserDiscount()
  const [maxDiscountPct, setMaxDiscountPct] = useState(100)
  const tabBarRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!userCanDiscount) return
    let cancelled = false
    adminApi.getSettings()
      .then((res) => {
        const pct = Number(res.data?.max_discount_pct)
        if (!cancelled && Number.isFinite(pct) && pct >= 0) setMaxDiscountPct(pct)
      })
      .catch(() => {})
    return () => { cancelled = true }
  }, [userCanDiscount])
  const tabTouchStart = useRef(0)
  // П. 3: чек із двох і більше позицій одним натисканням не стирається. Вікно програми, а не системне:
  // після системного підтвердження в Electron курсор губиться, і наступний скан іде в нікуди.
  const [dropAsk, setDropAsk] = useState<{ items: number; total: number; run: () => void } | null>(null)
  const dropReceipt = (items: number, total: number, run: () => void) => {
    if (items < 2) run()
    else setDropAsk({ items, total, run })
  }

  // П. 18: нова або повторно відсканована позиція — у полі зору, коли чек довший за екран.
  const itemsRef = useRef<HTMLDivElement>(null)
  const shownQty = useRef<{ tab: string | null; qty: Map<string, number> }>({ tab: null, qty: new Map() })
  useEffect(() => {
    const before = shownQty.current
    shownQty.current = { tab: store.activeTabId, qty: new Map(store.items.map((item) => [item.productId, item.qty])) }
    if (before.tab !== store.activeTabId) return
    const changed = store.items.filter((item) => (before.qty.get(item.productId) ?? 0) < item.qty).pop()
    if (!changed) return
    const row = Array.from(itemsRef.current?.querySelectorAll<HTMLElement>('[data-receipt-row]') ?? [])
      .find((element) => element.dataset.receiptRow === changed.productId)
    row?.scrollIntoView({ block: 'nearest' })
  }, [store.items, store.activeTabId])

  // Swipe між вкладками
  const handleTabTouchStart = useCallback((e: React.TouchEvent) => {
    const target = e.currentTarget as HTMLElement
    const rect = target.getBoundingClientRect()
    // Тільки у верхній частині (зона вкладок)
    if (e.touches[0].clientY - rect.top < 60) {
      tabTouchStart.current = e.touches[0].clientX
    } else {
      tabTouchStart.current = 0
    }
  }, [])

  const handleTabTouchEnd = useCallback((e: React.TouchEvent) => {
    if (!tabTouchStart.current) return
    const dx = tabTouchStart.current - e.changedTouches[0].clientX
    const currentIdx = store.tabs.findIndex((t) => t.id === store.activeTabId)
    if (Math.abs(dx) > 60) {
      if (dx > 0 && currentIdx < store.tabs.length - 1) {
        store.setActiveTab(store.tabs[currentIdx + 1].id)
      } else if (dx < 0 && currentIdx > 0) {
        store.setActiveTab(store.tabs[currentIdx - 1].id)
      }
    }
    tabTouchStart.current = 0
  }, [store])

  return (
    <div className="receipt-panel flex h-full min-h-0 flex-col overflow-hidden bg-[#1A1A1A]">
      {/* ========== Панель вкладок (із свайпом) ========== */}
      <ConfirmDialog open={dropAsk !== null} onClose={() => setDropAsk(null)} title="Стерти чек?" danger
        confirmLabel="Стерти" cancelLabel="Лишити"
        message={dropAsk && `У чеку позицій: ${dropAsk.items}, на ${formatMoney(dropAsk.total)}.`}
        onConfirm={() => dropAsk?.run()} />
      <div
        ref={tabBarRef}
        onTouchStart={handleTabTouchStart}
        onTouchEnd={handleTabTouchEnd}
        className="flex items-center gap-0.5 px-2 pt-2 pb-0 overflow-x-auto shrink-0 touch-pan-x select-none"
      >
        {store.tabs.map((tab) => {
          const isActive = tab.id === store.activeTabId
          const tabLabel = tab.customer?.name ?? tab.customer?.phone ?? `Чек ${store.tabs.indexOf(tab) + 1}`
          const itemCount = tab.items.length
          return (
            <div
              key={tab.id}
              onClick={() => store.setActiveTab(tab.id)}
              className={`group flex items-center gap-1.5 px-3 py-2 rounded-t-lg text-xs cursor-pointer select-none transition-colors shrink-0 max-w-[140px] touch-target ${
                isActive
                  ? 'bg-[#2C2C2C] text-white'
                  : 'bg-[#1A1A1A] text-gray-500 hover:text-gray-300 hover:bg-[#242424]'
              }`}
            >
              <span className="min-w-0 truncate">{tabLabel}</span>
              {itemCount > 0 && (
                <span className={`text-[10px] px-1.5 rounded-full ${isActive ? 'bg-yellow-400 text-black' : 'bg-gray-700 text-gray-300'}`}>
                  {itemCount}
                </span>
              )}
              <button
                onClick={(e) => { e.stopPropagation(); dropReceipt(tab.items.length, tab.total, () => store.closeTab(tab.id)) }}
                aria-label={`Закрити ${tabLabel}`}
                className="opacity-60 hover:opacity-100 hover:text-red-400 transition-all shrink-0 flex items-center justify-center rounded-lg hover:bg-red-900/30"
                style={{ minWidth: 36, minHeight: 36 }}
              >
                <X size={18} />
              </button>
            </div>
          )
        })}
        {store.tabs.length < 5 && (
          <button
            onClick={() => store.addTab()}
            className="p-2 text-gray-500 hover:text-white hover:bg-[#242424] rounded-t-lg transition-colors shrink-0 touch-target"
            title="Новий чек"
          >
            <PlusIcon size={14} />
          </button>
        )}
        {suspendedCount > 0 && onShowSuspended && (
          <button type="button" onClick={onShowSuspended} title="Повернути відкладений чек (F8)"
            className="ml-auto min-h-9 shrink-0 rounded-lg px-2 text-xs font-semibold text-amber-200 hover:bg-[#242424]">
            Відкладені: {suspendedCount}
          </button>
        )}
      </div>

      {/* ========== Шапка чека ========== */}
      <div className="receipt-header shrink-0 px-4 py-3 border-b border-gray-800 flex items-center justify-between">
        {!store.customer && <span className="text-gray-400 text-sm font-medium">ЧЕК</span>}
        {store.customer ? (
          <div className="flex w-full min-w-0 items-center gap-2 text-xs">
            <div className="flex min-w-0 flex-1 flex-col items-start leading-tight">
              <div className="flex max-w-full items-center gap-1.5 text-sm">
                <User size={14} className="shrink-0 text-yellow-400" />
                {onEditCustomer ? (
                  <button type="button" onClick={onEditCustomer} disabled={customerEditLoading}
                    title="Редагувати вибраного клієнта" aria-label="Редагувати вибраного клієнта"
                    className="line-clamp-2 min-w-0 text-left font-semibold text-yellow-400 underline decoration-dotted underline-offset-2 hover:text-yellow-200 disabled:opacity-50">
                    {store.customer.name ?? store.customer.phone}
                  </button>
                ) : <span className="line-clamp-2 min-w-0 font-semibold text-yellow-400">{store.customer.name ?? store.customer.phone}</span>}
                {store.customer.vipLevel !== 'standard' && (
                  <span className={`shrink-0 text-[10px] font-bold px-1.5 py-0.5 rounded ${
                    store.customer.vipLevel === 'gold' ? 'bg-yellow-500 text-black' :
                    store.customer.vipLevel === 'silver' ? 'bg-gray-300 text-gray-800' :
                    'bg-orange-400 text-white'
                  }`}>
                    {store.customer.vipLevel === 'gold' ? '🥇' : store.customer.vipLevel === 'silver' ? '🥈' : '🥉'}
                    {store.customer.vipLevel.charAt(0).toUpperCase() + store.customer.vipLevel.slice(1)}
                  </span>
                )}
              </div>
              {store.customer.riskProfile === 'high' && (
                <span className="text-red-400 text-[10px] mt-0.5">⚠️ Проблемний клієнт</span>
              )}
              {(store.customer.loyaltyMode === 'cashback' || store.customer.tierDiscountPct > 0) && <span className="text-yellow-500 text-xs">
                {store.customer.loyaltyMode === 'cashback'
                  ? 'Накопичення бонусів · без знижки в чеку'
                  : store.customer.tierDiscountPct >= 100 && store.customer.tierName ? `${store.customer.tierName} (без націнки)`
                    : `${store.customer.tierName ?? 'Персональна знижка'}: ${store.customer.tierDiscountPct}%`}
              </span>}
              <CustomerOrdersChip customerId={store.customer.id} phone={store.customer.phone ?? null} debtBalance={Number(store.customer.debtBalance) || 0} />
            </div>
            <button
              onClick={onSelectCustomer}
              className="min-h-9 shrink-0 rounded-lg border border-gray-700 px-2.5 text-xs text-gray-300 hover:border-yellow-500 hover:text-yellow-300"
              title="Обрати іншого клієнта (F3)"
            >
              змінити
            </button>
            <button
              onClick={onClearCustomer}
              className="ml-1 grid size-9 shrink-0 place-items-center rounded-lg border border-gray-700 text-base font-bold text-gray-400 hover:border-red-500 hover:text-red-300"
              title="Прибрати клієнта з чека" aria-label="Прибрати клієнта з чека"
            >
              ×
            </button>
          </div>
        ) : (
          <button onClick={onSelectCustomer} title="Вибрати клієнта (F3)" className="rounded-xl border-2 border-yellow-400 bg-yellow-400 px-4 py-2 text-sm font-bold text-black shadow-sm hover:bg-yellow-300 touch-target ripple">
            + Додати клієнта
          </button>
        )}
      </div>

      {/* ========== Позиції ========== */}
      <div ref={itemsRef} className="receipt-items min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 py-2 space-y-1">
        {store.items.length === 0 ? (
          <p className="text-gray-700 text-sm text-center py-16">
            Додайте товар через пошук
          </p>
        ) : (
          store.items.map((item) => (
            <ReceiptItemRow
              key={item.productId}
              item={item}
              isSelected={store.selectedProductId === item.productId}
              userCanDiscount={userCanDiscount}
              maxDiscountPct={maxDiscountPct}
            />
          ))
        )}
      </div>

      {/* ========== Підсумок ========== */}
      <div className="receipt-summary shrink-0 border-t border-gray-800 px-4 pt-4 pb-3 space-y-3">
        {store.items.length > 0 && (
          <div className="receipt-secondary-summary space-y-1.5 text-sm">
            <div className="flex justify-between text-gray-400">
              <span>Товарів:</span>
              <span>{store.items.reduce((s, i) => s + i.qty, 0)}</span>
            </div>
            {store.totalDiscount > 0 && (
              <div className="flex justify-between text-orange-400">
                <span>Знижка:</span>
                <span>-{formatMoney(store.totalDiscount)}</span>
              </div>
            )}
            {store.totalCoreDeposit > 0 && (
              <div className="flex justify-between text-yellow-500 font-medium">
                <span>Застава за старі деталі:</span>
                <span>+{formatMoney(store.totalCoreDeposit)}</span>
              </div>
            )}
          </div>
        )}

        {store.totalCoreDeposit > 0 && (
          <div className="receipt-core-warning p-3 bg-yellow-950/25 border border-yellow-800/40 rounded-xl flex items-start gap-2.5 text-yellow-500 text-xs mt-2">
            <span className="mt-0.5 text-sm">⚠️</span>
            <div>
              <p className="font-bold">Необхідно обміняти старі деталі!</p>
              <p className="text-[10px] text-yellow-600/90 leading-tight mt-0.5">Прийміть стару деталь від клієнта або візьміть заставну вартість.</p>
            </div>
          </div>
        )}

        <div className="flex justify-between items-baseline">
          <span className="text-gray-400 text-base font-semibold">ДО ОПЛАТИ:</span>
          <span className="receipt-total text-white text-4xl font-bold tabular-nums">
            {formatMoney(store.total)}
          </span>
        </div>

        <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,2fr)] gap-4">
          <button
            onClick={() => dropReceipt(store.items.length, store.total, onClear)}
            disabled={store.items.length === 0}
            className="receipt-action touch-target px-1 py-2 rounded-xl bg-[#2C2C2C] text-gray-300 text-sm font-medium hover:bg-gray-700 disabled:opacity-30 transition-colors ripple active-press"
            style={{ minHeight: 64 }}
          >
            ✕ Скинути чек
          </button>
          <button
            id="pos-pay-btn"
            type="button"
            onClick={onPay}
            disabled={store.items.length === 0}
            className="receipt-action w-full py-5 rounded-xl bg-yellow-400 text-black text-xl font-bold hover:bg-yellow-300 disabled:opacity-30 transition-all shadow-lg shadow-yellow-400/20 ripple active-press"
            style={{ minHeight: 72 }}
          >
            💰 ОПЛАТИТИ<span className="hidden md:inline"> (F2)</span>
          </button>
        </div>
      </div>

    </div>
  )
}

// ================================================================
// SwipeableItem — обгортка зі свайпом вліво
// ================================================================

function SwipeableItem({
  children,
  onDelete,
}: {
  children: React.ReactNode
  onDelete: () => void
}) {
  const [swiped, setSwiped] = useState(false)
  const startX = useRef(0)

  const handleTouchStart = (e: React.TouchEvent) => {
    startX.current = e.touches[0].clientX
  }

  const handleTouchMove = (e: React.TouchEvent) => {
    const dx = startX.current - e.touches[0].clientX
    if (dx > 50) setSwiped(true)
    if (dx < -20) setSwiped(false)
  }

  const handleTouchEnd = () => {
    // Якщо свайпнули — тримаємо відкритим
  }

  return (
    <div className="swipe-container" onTouchStart={handleTouchStart} onTouchMove={handleTouchMove} onTouchEnd={handleTouchEnd}>
      <div className={`swipe-content ${swiped ? 'open' : ''}`}>
        {children}
      </div>
      <div className={`swipe-reveal ${swiped ? 'open' : ''}`}>
        <button
          onClick={() => { onDelete(); setSwiped(false) }}
          className="h-full bg-red-600 text-white text-xs font-bold px-4 flex items-center gap-1.5 rounded-l-xl active-press"
          style={{ minHeight: 64 }}
        >
          <Trash2 size={16} />
          Видалити
        </button>
      </div>
    </div>
  )
}
