import { useEffect, useRef, useState } from 'react'
import { useDialogEscape } from '@/hooks/useDialogEscape'
import { X } from 'lucide-react'
import { usePOSStore } from '@/stores/posStore'
import { parseMoneyInput, moneyFormatHint } from '@/lib/parseMoneyInput'
import { toast } from '@/components/ui/Toast'
import { searchProductsOffline } from '@/lib/offlineDB'
import { useAuthStore } from '@/stores/authStore'
import { requestDesktopSync } from '@/features/products/productApi'
import { desktopBridge } from '@/lib/desktopBridge'
import { moneyOnlyAtTill } from '@/lib/moneyOnlyAtTill'
import { freeSaleLineName, freeSaleName, freeSaleSku, nextFreeSaleIndex, quickChargeDiscountPct, TIRE_SERVICE_SKU, tireChargeTotal, type TireChargeMode } from './quickChargeModel'
import { posLineAmounts } from './posMoney'
import { formatMoney } from '@/lib/utils'

type Kind = 'tire_service' | 'free_sale'
type Staff = { id: string; full_name: string; role: string }

export function QuickChargeModal({
  open, kind, staff, offline = false, onClose,
}: {
  open: boolean
  kind: Kind
  staff: Staff[]
  offline?: boolean
  onClose: () => void
}) {
  const store = usePOSStore()
  const scopeKey = useAuthStore((state) => state.session?.user?.id ?? '')
  const [amount, setAmount] = useState('')
  const [description, setDescription] = useState('')
  const [workerId, setWorkerId] = useState('')
  const [tireMode, setTireMode] = useState<TireChargeMode>('add')
  const [saving, setSaving] = useState(false)
  const savingRef = useRef(false)
  const safeClose = () => { if (!savingRef.current) onClose() }
  useDialogEscape(open, safeClose, { disabled: saving })
  const isTire = kind === 'tire_service'
  // Шиномонтаж, який уже є в цьому чеку: повторне введення — явний вибір «додати» чи «замінити» (23.11.2026).
  const existingTire = isTire ? store.items.find((item) => item.sku === TIRE_SERVICE_SKU) ?? null : null
  const enteredKop = parseMoneyInput(amount) ?? 0
  const enteredValid = Number.isSafeInteger(enteredKop) && enteredKop > 0
  // Знижка клієнта, що ляже на вільну суму (видно ще до «Додати в чек»).
  const customerPct = isTire ? 0 : store.automaticDiscountPct
  const afterDiscount = customerPct > 0 && enteredValid ? posLineAmounts({ unitPrice: enteredKop, qty: 1, discount: 0, discountPct: customerPct }).total : null

  useEffect(() => {
    if (!open) return
    setAmount('')
    setDescription('')
    setTireMode('add')
    const previousWorker = staff.find((person) => person.id === store.managerId)?.id ?? ''
    setWorkerId(isTire ? (previousWorker || staff[0]?.id || '') : '')
  }, [open, kind, isTire, staff, store.managerId])

  if (!open) return null

  async function add() {
    if (savingRef.current) return
    const price = parseMoneyInput(amount)
    if (price === null) { toast.error(moneyFormatHint); return }
    if (price <= 0) {
      toast.error('Вкажіть суму більше 0')
      return
    }
    if (isTire && !workerId) {
      toast.error('Спочатку створіть працівника з роллю «Шиномонтажник» та виберіть його')
      return
    }
    // Один майстер на чек: додати суму іншого майстра до чужої не можна — його робота окремим чеком.
    if (isTire && existingTire && tireMode === 'add' && store.managerId && store.managerId !== workerId) {
      toast.error('У чеку шиномонтаж іншого майстра. Проведіть цей чек і пробийте роботу іншого майстра окремим чеком.')
      return
    }
    const finalPrice = isTire ? tireChargeTotal(existingTire?.unitPrice, price, existingTire ? tireMode : 'replace') : price
    savingRef.current = true
    setSaving(true)
    try {
      const desktop = desktopBridge()
      // На касі кожна «вільна сума» — окремий рядок (своя службова позиція POS-FREE-SALE, -2, -3 …).
      const freeIndex = !isTire && desktop ? nextFreeSaleIndex(store.items.map((item) => item.sku)) : 1
      if (freeIndex === null) throw new Error('У чеку вже 9 вільних сум. Проведіть цей чек і почніть новий.')
      const sku = isTire ? 'POS-TIRE-SERVICE' : freeSaleSku(freeIndex)
      let data: { id: string; sku: string; name: string; unit: string; retail_price: number } | null = null
      if (desktop) {
        if (!desktop.catalog.findBySku || !desktop.catalog.saveProduct) {
          throw new Error('Локальний каталог недоступний. Запустіть актуальну версію програми.')
        }
        // Службова позиція теж береться лише з SQLite, не з браузерного кешу.
        data = await desktop.catalog.findBySku(sku)
        if (!data) {
          data = await desktop.catalog.saveProduct({
            id: crypto.randomUUID(), sku,
            name: isTire ? 'Шиномонтажні послуги' : freeSaleName(freeIndex),
            unit: 'посл.', retail_price: 0, qty_on_hand: 0,
            is_service: true, is_active: true,
          }, { reuseExistingSku: true })
          requestDesktopSync()
        }
      } else {
        const cached = await searchProductsOffline(sku, 10, scopeKey).catch(() => [])
        data = cached.find((product) => product.sku === sku) ?? null
        // 24.11.2026 (план T9): службову позицію каси створює лише каса — запису на сервер більше немає.
        if (!data && !offline) moneyOnlyAtTill()
      }
      if (!data) throw new Error('Не вдалося створити службову позицію')

      // Шиномонтаж — один рядок у чеку: нова сума додається до наявної або замінює її — як вибрав касир
      // (23.11.2026; раніше мовчки замінювала). Вільна сума сюди не потрапляє: для неї окрема службова позиція.
      if (store.items.some((item) => item.productId === data.id)) {
        store.removeItem(data.id)
      }
      store.addItem({
        productId: data.id,
        sku: data.sku,
        name: isTire ? data.name : freeSaleLineName(data.name, description),
        unit: data.unit,
        qty: 1,
        unitPrice: finalPrice,
        discount: 0,
        // 30.11.2026: вільна сума — зі знижкою клієнта, як товари; шиномонтаж — без знижки (сума майстра).
        discountPct: quickChargeDiscountPct(kind),
        qtyOnHand: 999999,
        requiresCoreReturn: false,
        coreDepositAmount: 0,
      })
      if (isTire && workerId) store.setManagerId(workerId)
      if (description.trim()) {
        const prefix = isTire ? 'Шиномонтаж' : 'Вільний продаж'
        store.setNotes([store.notes, `${prefix}: ${description.trim()}`].filter(Boolean).join('\n'))
      }
      const workerName = staff.find((person) => person.id === workerId)?.full_name
      // Сума великими цифрами — щоб касир одразу побачив помилку набору (1920 замість 1900).
      toast.success(isTire
        ? `Шиномонтаж у чеку: ${formatMoney(finalPrice)}${workerName ? ' — ' + workerName : ''}${existingTire ? (tireMode === 'add' ? ' (додано ' + formatMoney(price) + ')' : ' (замінено)') : ''}`
        : `Додано в чек: ${formatMoney(afterDiscount ?? price)}${afterDiscount != null ? ` (зі знижкою клієнта ${customerPct}%)` : ''}`)
      onClose()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Не вдалося додати позицію')
    } finally {
      savingRef.current = false
      setSaving(false)
    }
  }

  return (
    <div className="fixed inset-0 z-[110] flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-black/70" onClick={safeClose} />
      <div role="dialog" aria-modal="true" aria-label={isTire ? 'Шиномонтаж' : 'Вільна сума'} className="relative w-full max-w-md rounded-2xl border border-gray-700 bg-[#1A1A1A] p-5 text-white shadow-2xl">
        <div className="mb-5 flex items-center justify-between">
          <div>
            <h2 className="text-lg font-bold">{isTire ? 'Шиномонтаж' : 'Продаж за вільною ціною'}</h2>
            <p className="mt-1 text-xs text-gray-400">
              {isTire ? 'Сума може відрізнятися від прайсу' : 'Для б·у речі або товару, якого немає в каталозі'}
            </p>
          </div>
          <button onClick={safeClose} disabled={saving} aria-label="Закрити"><X size={20} /></button>
        </div>

        <div className="space-y-4">
          <div>
            <label className="mb-1 block text-xs text-gray-400">{customerPct > 0 ? 'Ціна до знижки, ₴' : 'Сума до оплати, ₴'}</label>
            <input autoFocus inputMode="decimal"
              value={amount} onChange={(e) => setAmount(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') add() }}
              className="w-full rounded-xl border border-gray-700 bg-[#2C2C2C] px-4 py-3 text-center text-2xl font-bold outline-none focus:border-yellow-400" />
            {amount && parseMoneyInput(amount) === null && <p role="alert" className="mt-2 text-sm text-red-300">{moneyFormatHint}</p>}
            {customerPct > 0 && (
              <p className="mt-2 text-sm text-orange-300" data-free-sale-discount>
                Знижка клієнта {customerPct}%{afterDiscount != null ? ` — до оплати ${formatMoney(afterDiscount)}` : ''}
              </p>
            )}
          </div>
          {isTire && (
            <div>
              <label className="mb-1 block text-xs text-gray-400">Хто виконав роботу</label>
              <select value={workerId} onChange={(e) => setWorkerId(e.target.value)}
                className="w-full rounded-xl border border-gray-700 bg-[#2C2C2C] px-3 py-3 text-sm outline-none focus:border-yellow-400">
                <option value="" disabled>Оберіть шиномонтажника</option>
                {staff.map((person) => (
                  <option key={person.id} value={person.id}>{person.full_name || person.id.slice(0, 6)}</option>
                ))}
              </select>
              {staff.length === 0 && (
                <p className="mt-2 text-xs text-amber-300">У команді немає активного працівника з роллю «Шиномонтажник».</p>
              )}
            </div>
          )}

          <div>
            <label className="mb-1 block text-xs text-gray-400">Що зробили / що продали (необов’язково)</label>
            <input value={description} onChange={(e) => setDescription(e.target.value)}
              placeholder={isTire ? 'Напр.: ремонт проколу, балансування' : 'Напр.: б/у колесо R15'}
              className="w-full rounded-xl border border-gray-700 bg-[#2C2C2C] px-3 py-3 text-sm outline-none focus:border-yellow-400" />
          </div>

          {existingTire && (
            <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-sm" data-tire-existing>
              <p className="font-semibold text-amber-200">У чеку вже є шиномонтаж: {formatMoney(existingTire.unitPrice)}</p>
              <div className="mt-2 grid gap-2">
                <label className="flex items-center gap-2"><input type="radio" name="tire-mode" checked={tireMode === 'add'} onChange={() => setTireMode('add')} />
                  Додати до неї{enteredValid ? ` — разом ${formatMoney(existingTire.unitPrice + enteredKop)}` : ''}</label>
                <label className="flex items-center gap-2"><input type="radio" name="tire-mode" checked={tireMode === 'replace'} onChange={() => setTireMode('replace')} />
                  Замінити{enteredValid ? ` на ${formatMoney(enteredKop)}` : ''}</label>
              </div>
            </div>
          )}

          <button onClick={add} disabled={saving}
            className="w-full rounded-xl bg-yellow-400 py-3.5 font-bold text-black hover:bg-yellow-300 disabled:opacity-50">
            {saving ? 'Додаємо...' : 'Додати в чек'}
          </button>
        </div>
      </div>
    </div>
  )
}
