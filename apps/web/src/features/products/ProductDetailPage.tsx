import { CopyValue } from '@/components/CopyValue'
import { CountInput } from '@/components/CountInput'
import { visibleSku } from './visibleSku'
import { useEffect, useState, useCallback } from 'react'
import { useStaffRights } from '@/lib/staffRights'
import { useLatestRequest } from '@/hooks/useLatestRequest'
import { useScopedAction } from '@/hooks/useScopedAction'
import { useWritesToMainPc } from '@/lib/mainPcData'
import { parseWriteoffQuantity } from '@/features/inventory/writeoffQuantity'
import { useNavigate, useParams } from 'react-router-dom'
import { Trash2, Clock, Printer, Camera } from 'lucide-react'
import { productApi, type ProductCrossNumber } from './productApi'
import { StockAnalogsCard } from './StockAnalogs'
import { SupplierProductDetails } from './SupplierProductDetails'
import { parseCrossPaste } from './crossNumberBrands'
import type { Product } from '@/types/product'
import { kopecksToHryvnia } from '@/types/product'
import { getSpecTemplate } from './productSpecs'
import { ProductEditor } from './ProductFormPage'
import { ProductSummary, stockParts } from './ProductSummary'
import { ProductCrossNumbersCard } from './ProductCrossNumbersCard'
import { useViewNavigation } from '@/hooks/useViewNavigation'
import { Layout } from '@/components/Layout'
import { Button, Card, Modal, ConfirmDialog } from '@/components/ui'
import { toast } from '@/components/ui/Toast'
import {
  printLabels,
  loadProductLabelSettings,
  confirmLabelPrices,
  DEFAULT_BIN_LABEL,
} from '@/features/labels/LabelDesigner'
import { warehouseApi } from '@/features/inventory/warehouseApi'
import { useWarehouseRecovery, WarehouseRecoveryNotice } from '@/features/inventory/WarehouseRecovery'
import { canDeleteCatalog } from './catalogDeletePermissions'
import { TillEditModal, useTillOnline } from '@/features/tillCommands/TillEditModal'

import { useAuthStore } from '@/stores/authStore'

function settleOptional<T, F>(
  operation: Promise<T>,
  fallback: F,
  timeoutMs = 8_000,
): Promise<T | F> {
  return new Promise((resolve) => {
    let settled = false
    let timer = 0
    const finish = (value: T | F) => {
      if (settled) return
      settled = true
      if (timer) window.clearTimeout(timer)
      resolve(value)
    }
    timer = window.setTimeout(() => finish(fallback), timeoutMs)
    operation.then(finish).catch(() => finish(fallback))
  })
}

export default function ProductDetailPage() {
  const { id } = useParams<{ id: string }>()
  return <ProductDetail key={id} />
}

function ProductDetail() {
  const navigate = useNavigate()
  const { open, back } = useViewNavigation('/products')
  const { id } = useParams<{ id: string }>()
  // Закупівля/маржа — тільки власник/адмін/кладівник (сервер їх і не віддає іншим)
  const role = useAuthStore((s) => (s.session?.user?.app_metadata?.role as string) ?? 'cashier')
  const offlineMode = useAuthStore((s) => s.offlineMode)
  const writes = useScopedAction(JSON.stringify([id, role, offlineMode]))
  const linksRequests = useLatestRequest([id, offlineMode])
  // 23.11.2026 (план 4.1): зміни — у програмі каси або у вебі через головний ПК (MainPcWhenOnline).
  const mainPcWrites = useWritesToMainPc()
  const canWrite = mainPcWrites && ['owner', 'admin', 'manager', 'cashier', 'storekeeper'].includes(role)
  const canReserve = canWrite && role !== 'cashier'
  const reserveRecovery = useWarehouseRecovery('reserve', canReserve)
  const reserveRefresh = useLatestRequest([id, role, offlineMode])
  // 24.11.2026: закупівельну ціну бачить роль або той, кому власник увімкнув «Бачить закупівельні ціни».
  const canSeeMargin = useStaffRights().purchase_prices
  const canDeleteProduct = canWrite && canDeleteCatalog(role)
  // Веб лише переглядає; правку картки виконує каса в мережі (рішення власника 17.11.2026).
  // Без головного ПК на зв'язку — правка командою на касу (як і раніше); з ПК — звичайна правка вище.
  const canEditViaTill = !mainPcWrites && !offlineMode && ['owner', 'admin', 'manager'].includes(role)
  const tillStatus = useTillOnline(canEditViaTill)
  const [tillEditOpen, setTillEditOpen] = useState(false)
  const [product, setProduct] = useState<Product | null>(null)
  const [history, setHistory] = useState<Array<{
    type: 'price_change' | 'sale' | 'return' | 'writeoff'
    date: string
    details: Record<string, unknown>
  }>>([])
  const [loading, setLoading] = useState(true)
  const [crossNumbers, setCrossNumbers] = useState<ProductCrossNumber[]>([])
  // 09.12.2026: після зміни номерів «Аналоги на складі» перечитуються (раніше — прибраний дубль «Пов’язані товари»).
  const [analogsVersion, setAnalogsVersion] = useState(0)
  const [linksLoading, setLinksLoading] = useState(true)
  const [linksError, setLinksError] = useState('')
  const [fitment, setFitment] = useState<{ grouped: Record<string, any[]> } | null>(null)
  const [cobuy, setCobuy] = useState<any[]>([])
  const [editorBusy, setEditorBusy] = useState(false)
  const [revision, setRevision] = useState(0)
  const [printModalOpen, setPrintModalOpen] = useState(false)
  const [printCopies, setPrintCopies] = useState(1)

  
  // 09.12.2026: блок номерів читає лише номери; аналоги показує «Аналоги на складі» (analogs — перечитати й їх).
  const refreshLinks = useCallback(async (options?: { analogs?: boolean }) => {
    if (!id) return
    const isCurrent = linksRequests.begin()
    setLinksLoading(true)
    setLinksError('')
    try {
      const numbers = await settleOptional(productApi.getCrossNumbers(id), null)
      if (!isCurrent()) return
      if (!numbers) throw new Error('Не вдалося завантажити крос-номери')
      setCrossNumbers(numbers.data)
      if (options?.analogs) setAnalogsVersion(value => value + 1)
    } catch {
      if (isCurrent()) setLinksError('Не вдалося оновити крос-номери. Повторіть завантаження.')
    } finally {
      if (isCurrent()) setLinksLoading(false)
    }
  }, [id, linksRequests])

  useEffect(() => { void refreshLinks() }, [refreshLinks, offlineMode])

  /** true — номери записано (поле очищається); false — нічого не записано, введене лишається. */
  const handleAddCrossNumbers = async (text: string, source: string): Promise<boolean> => {
    if (!id || !canWrite || linksLoading || linksError || editorBusy) return false
    // «Hyundai: a, b» — номери з брендом; рядок без бренду — просто номери (crossNumberBrands.ts).
    const numbers = parseCrossPaste(text).map(entry => entry.brand ? entry : entry.number)
    if (!numbers.length) { toast.error('Вставте хоча б один номер'); return false }
    const attempt = writes.begin()
    if (!attempt) return false
    try {
      const { data } = await productApi.addCrossNumbers(id, numbers, source.trim() || 'Внесено менеджером')
      if (!attempt.isCurrent()) return false
      setCrossNumbers(data)
      toast.success('Крос-номери збережено')
      await refreshLinks({ analogs: true })
      return true
    } catch (error) {
      if (attempt.isCurrent()) toast.error(error instanceof Error ? error.message : 'Не вдалося зберегти номери')
      return false
    } finally { attempt.finish() }
  }

  const handleRemoveCrossNumber = async (crossNumber: ProductCrossNumber) => {
    if (!id || !canWrite || linksLoading || linksError || editorBusy || writes.isBusy()) return
    if (!confirm('Видалити номер ' + crossNumber.number + '?')) return
    const attempt = writes.begin()
    if (!attempt) return
    try {
      const { data } = await productApi.removeCrossNumber(id, crossNumber.id)
      if (!attempt.isCurrent()) return
      setCrossNumbers(data)
      toast.success('Номер видалено')
      await refreshLinks({ analogs: true })
    } catch (error) {
      if (attempt.isCurrent()) toast.error(error instanceof Error ? error.message : 'Не вдалося видалити номер')
    } finally { attempt.finish() }
  }

  const copyCrossNumber = async (number: string) => {
    try {
      await navigator.clipboard.writeText(number)
      toast.success('Номер скопійовано')
    } catch {
      toast.error('Не вдалося скопіювати номер')
    }
  }

  function handleSendToPrintQueue() {
    if (!product) return
    const queueItems = [{ id: product.id, copies: 1 }]

    const current = localStorage.getItem('forsage_labels_import')
    let queue: Array<{ id: string; copies: number }> = []
    if (current) {
      try {
        queue = JSON.parse(current)
        if (!Array.isArray(queue)) queue = []
      } catch {
        queue = []
      }
    }

    queueItems.forEach(item => {
      const existing = queue.find(q => q.id === item.id)
      if (existing) {
        existing.copies += item.copies
      } else {
        queue.push(item)
      }
    })

    localStorage.setItem('forsage_labels_import', JSON.stringify(queue))
    toast.success('Товар додано до черги друку. Перенаправлення...')
    setTimeout(() => {
      navigate('/labels')
    }, 800)
  }

  async function handlePrintBinLabel() {
    if (!product || !product.storage_bin) return
    try {
      const settings = await loadProductLabelSettings()
      const binSettings = settings.bin_settings || DEFAULT_BIN_LABEL
      await printLabels(binSettings as any, [{ label: product.storage_bin }], true)
      toast.success('Етикетку комірки відправлено на друк')
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Не вдалося надрукувати етикетку')
    }
  }

  useEffect(() => {
    if (!id) return
    let active = true
    if (!revision) setLoading(true)
    productApi.get(id).then(({ data }) => {
      if (!active) return
      setProduct(data)
      setLoading(false)
      return Promise.all([
        settleOptional(productApi.getHistory(id), { data: [] }),

        settleOptional(productApi.getFitment(id), null),
        settleOptional(productApi.getCobuy(id), []),
      ]).then(([{ data: hist }, fitmentData, cobuyData]) => {
        if (!active) return
        setHistory(hist as typeof history)

        setFitment(fitmentData)
        setCobuy(cobuyData)
      })
    }).catch(() => { if (active) navigate('/products') }).finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [id, navigate, offlineMode, revision])

  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false)
  const [reserveOpen, setReserveOpen] = useState(false)
  const [reserveQty, setReserveQty] = useState('1')
  async function handleReserve() {
    if (!product || !canReserve || editorBusy || reserveRecovery.blocked || reserveRecovery.busy) return
    const qty = parseWriteoffQuantity(reserveQty)
    if (qty === null) { toast.error('Вкажіть коректну кількість, не більше трьох знаків після коми'); return }
    const attempt = writes.begin()
    if (!attempt) return
    try {
      await warehouseApi.createReserve({
        product_id: product.id, qty, customer_id: null, order_id: null, duration_days: 3,
      })
      if (!attempt.isCurrent()) return
      toast.success('Товар зарезервовано на 3 дні')
      setReserveOpen(false)
      setReserveQty('1')
      try {
        const data = await settleOptional(productApi.get(product.id), null)
        if (!attempt.isCurrent()) return
        if (data) setProduct(data.data)
        else toast.warning('Резерв збережено. Відкрийте картку повторно для оновлення залишку.')
      } catch {
        if (attempt.isCurrent()) toast.warning('Резерв збережено. Відкрийте картку повторно для оновлення залишку.')
      }
    } catch (e) {
      if (attempt.isCurrent()) { reserveRecovery.refresh(); toast.error(e instanceof Error ? e.message : 'Не вдалося зарезервувати') }
    } finally { attempt.finish() }
  }

  const reserveRecoveryNotice = <WarehouseRecoveryNotice recovery={reserveRecovery} disabled={writes.busy} onResolved={result => {
    if (result.committed) { setReserveOpen(false); setReserveQty('1') }
    if (!id) return
    const current = reserveRefresh.begin()
    void settleOptional(productApi.get(id), null).then(data => {
      if (!current()) return
      if (data) setProduct(data.data)
      else toast.warning('Відкрийте картку повторно для оновлення залишку.')
    })
  }} />

  async function handleDelete() {
    if (!product || !canDeleteProduct || editorBusy) return false
    const attempt = writes.begin()
    if (!attempt) return false
    try {
      await productApi.delete(product.id)
      if (!attempt.isCurrent()) return false
      toast.success('Товар видалено')
      navigate('/products')
    } catch (e) {
      if (attempt.isCurrent()) toast.error(e instanceof Error ? e.message : 'Помилка')
      return false
    } finally { attempt.finish() }
  }

  if (loading || !product) return (
    <Layout>
      <div className="flex items-center justify-center h-64 text-gray-400 text-sm">Завантаження...</div>
    </Layout>
  )

  // 09.12.2026 (власник: «навести порядок у картці»): друк і резерв — у головному блоці під назвою (раніше резерв
  // був у шапці, друк — під формою, а в картці для перегляду — біля штрихкоду й комірки).
  const hasSummaryActions = !!product.barcode || !!product.storage_bin || canReserve
  const summaryActions = hasSummaryActions ? <>
    {product.barcode && <>
      <Button variant="secondary" size="sm" disabled={editorBusy || writes.busy} onClick={() => { setPrintCopies(1); setPrintModalOpen(true) }} icon={<Printer size={14} />}>Друк етикетки</Button>
      <Button variant="secondary" size="sm" disabled={editorBusy || writes.busy} onClick={handleSendToPrintQueue}>В чергу друку</Button>
    </>}
    {product.storage_bin && <Button variant="secondary" size="sm" disabled={editorBusy || writes.busy} onClick={handlePrintBinLabel}>Друк комірки</Button>}
    {canReserve && <Button variant="secondary" size="sm" disabled={writes.busy || editorBusy} onClick={() => setReserveOpen(true)}>📌 Резерв</Button>}
  </> : undefined

  return (
    <Layout
      title={product.name}
      onBack={back}
      actions={canEditViaTill ? (
        <div className="flex gap-2 items-center">
          <Button variant="secondary" size="sm" disabled={!tillStatus?.online}
            title={tillStatus?.online ? 'Зміну виконає програма на касі' : 'Каса не в мережі: змінити можна лише коли програма на касі увімкнена'}
            onClick={() => setTillEditOpen(true)}>
            {tillStatus?.online ? 'Змінити через касу' : 'Каса не в мережі'}
          </Button>
        </div>
      ) : undefined}
    >
      <div className="max-w-3xl space-y-4 lg:max-w-5xl">
        {!reserveOpen && canReserve && reserveRecoveryNotice}

        {/* 09.12.2026: головне — одразу під назвою, одним блоком (ProductSummary.tsx). */}
        <ProductSummary product={product} canSeeMargin={canSeeMargin} actions={summaryActions}
          note={editorBusy ? <p className="text-xs text-gray-500">Спершу збережіть або скасуйте зміни картки.</p> : undefined} />

        {canWrite && <ProductEditor embedded wide crossesInCard disabled={writes.busy} onBusyChange={setEditorBusy} onSaved={(updated) => {
          setProduct(updated)
          setRevision(value => value + 1)
        }} />}

        {/* Read-only roles see the same card without mutation controls. */}
        {!canWrite && <Card>
          <div className="flex items-start gap-5 mb-4">
            {/* Фото — клікабельне, з можливістю завантажити/змінити */}
            <div className="relative shrink-0 group">
              {product.photo_url ? (
                <img
                  src={product.photo_url}
                  alt={product.name}
                  className="w-28 h-28 object-cover rounded-xl border border-gray-200"
                />
              ) : (
                <div className="w-28 h-28 rounded-xl border-2 border-dashed border-gray-200 bg-gray-50 flex items-center justify-center text-gray-400">
                  <Camera size={28} />
                </div>
              )}
            </div>
            <div className="flex-1">
              <p className="text-xs text-gray-400 mb-1">Артикул</p>
              {visibleSku(product.sku) ? <CopyValue value={product.sku} label="Артикул" className="-ml-1 font-mono font-semibold text-gray-800" /> : <p className="text-sm text-gray-400">—</p>}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-6">
            <div>
              <p className="text-xs text-gray-400 mb-0.5">Категорія</p>
              <p className="text-sm text-gray-800">{product.category?.name ?? '—'}</p>
            </div>
            <div>
              <p className="text-xs text-gray-400 mb-0.5">Бренд</p>
              <p className="text-sm text-gray-800">{product.brand?.name ?? '—'}</p>
            </div>
            {/* 09.12.2026: друк етикетки, черга й друк комірки — кнопками в головному блоці вгорі. */}
            <div>
              <p className="text-xs text-gray-400 mb-0.5">Штрихкод</p>
              {product.barcode
                ? <CopyValue value={product.barcode} label="Штрихкод" className="-ml-1 font-mono font-semibold tracking-wider text-gray-900" />
                : <p className="text-gray-400 text-sm italic">Не вказано</p>}
            </div>
            <div>
              <p className="text-xs text-gray-400 mb-0.5">Одиниця</p>
              <p className="text-sm text-gray-800">{product.unit}</p>
            </div>
            <div>
              <p className="text-xs text-gray-400 mb-0.5">Комірка</p>
              <p className="text-sm font-mono text-gray-800">{product.storage_bin ?? '—'}</p>
            </div>
          </div>

          {product.notes && (
            <div className="mt-4 pt-4 border-t border-gray-100">
              <p className="text-xs text-gray-400 mb-0.5">Примітки</p>
              <p className="text-sm text-gray-700">{product.notes}</p>
            </div>
          )}
        </Card>}

        {/* Технічні характеристики */}
        {!canWrite && (() => {
          const tpl = getSpecTemplate(product.category?.name ?? '')
          const specs = product.specs
          if (!tpl || !specs || Object.keys(specs).length === 0) return null
          const filled = tpl.fields.filter((f) => specs[f.key])
          if (filled.length === 0) return null
          return (
            <Card>
              <p className="text-xs font-bold text-gray-500 uppercase tracking-wider mb-3">{tpl.label}</p>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-6 gap-y-2">
                {filled.map((f) => (
                  <div key={f.key}>
                    <p className="text-xs text-gray-400">{f.label}{f.unit ? ` (${f.unit})` : ''}</p>
                    <p className="text-sm font-semibold text-gray-900">{specs[f.key]}</p>
                  </div>
                ))}
              </div>
            </Card>
          )
        })()}

        {/* 23.11.2026 (план B1b): аналоги зі складу — вище списку номерів, із залишком, ціною та «у чек / у замовлення».
            09.12.2026: перечитуються після зміни номерів у блоці нижче (і при зміні режиму без інтернету, як раніше). */}
        <StockAnalogsCard productId={product.id} sku={product.sku} reloadKey={analogsVersion + (offlineMode ? ':offline' : '')} />
        <SupplierProductDetails sku={product.sku} />

        {/* 09.12.2026 (власник): крос-номери — в одному місці (ProductCrossNumbersCard.tsx); у формі вище їх більше немає. */}
        <ProductCrossNumbersCard crossNumbers={crossNumbers} canWrite={canWrite} loading={linksLoading} error={linksError}
          disabled={writes.busy || editorBusy || linksLoading || !!linksError} saving={writes.busy}
          onRetry={() => void refreshLinks({ analogs: true })} onAdd={handleAddCrossNumbers}
          onRemove={crossNumber => void handleRemoveCrossNumber(crossNumber)} onCopy={number => void copyCrossNumber(number)} />

        {/* Fitment — сумісність з авто */}
        {fitment && Object.keys(fitment.grouped).length > 0 && (
          <Card>
            <h3 className="font-semibold text-gray-800 mb-3">🚗 Сумісність з авто</h3>
            <div className="space-y-3">
              {Object.entries(fitment.grouped).map(([make, items]) => (
                <div key={make}>
                  <p className="text-sm font-bold text-gray-700 mb-1">{make}</p>
                  <div className="space-y-0.5">
                    {(items as any[]).map((f: any) => (
                      <div key={f.id} className="text-xs text-gray-600 px-2 py-1 bg-gray-50 rounded">
                        {f.model}
                        {f.year_from && ' (' + f.year_from + (f.year_to ? '-' + f.year_to : '') + ')'}
                        {f.engine_code && ' • Двигун: ' + f.engine_code}
                        {f.body_code && ' • Кузов: ' + f.body_code}
                        {f.source && <span className="text-gray-400 ml-1">[' + f.source + ']</span>}
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </Card>
        )}

        {/* Co-buy — супутні товари */}
        {cobuy.length > 0 && (
          <Card>
            <h3 className="font-semibold text-gray-800 mb-3">🛒 Часто купують разом</h3>
            <div className="flex gap-2 overflow-x-auto pb-2">
              {cobuy.map((item: any) => (
                <button key={item.id} onClick={() => open('/products/' + item.id)}
                  className="flex flex-col items-center min-w-[120px] p-3 bg-gray-50 rounded-xl hover:bg-gray-100 text-center">
                  <span className="text-sm font-medium text-gray-800">{item.name}</span>
                  <span className="text-xs text-gray-400">{item.sku}</span>
                  <span className="text-sm font-bold text-yellow-600 mt-1">{kopecksToHryvnia(item.retail_price)} ₴</span>
                </button>
              ))}
            </div>
          </Card>
        )}

        {/* Історія товару */}
        {history.length > 0 && (
          <Card padding="none">
            <div className="px-6 py-4 border-b border-gray-100 flex items-center gap-2">
              <Clock size={16} className="text-gray-400" />
              <h3 className="font-semibold text-gray-800 text-sm">Історія товару</h3>
            </div>
            <div className="divide-y divide-gray-50 max-h-96 overflow-y-auto">
              {history.map((h, i) => (
                <div key={i} className="px-6 py-2.5 flex items-center justify-between text-sm">
                  <div className="flex items-center gap-2">
                    {h.type === 'price_change' && <span className="text-blue-500">💰</span>}
                    {h.type === 'sale' && <span className="text-green-500">🛒</span>}
                    {h.type === 'return' && <span className="text-red-500">↩️</span>}
                    {h.type === 'writeoff' && <span className="text-orange-500">🗑️</span>}
                    <div>
                      {h.type === 'price_change' && (
                        <span>Ціна: {kopecksToHryvnia(Number(h.details.old_price))} → {kopecksToHryvnia(Number(h.details.new_price))} ₴</span>
                      )}
                      {h.type === 'sale' && (
                        <span>Продаж: {String(h.details.qty)} шт × {kopecksToHryvnia(Number(h.details.unit_price))} ₴</span>
                      )}
                      {h.type === 'return' && (
                        <span>Повернення: {String(h.details.qty)} шт на {kopecksToHryvnia(Number(h.details.total))} ₴</span>
                      )}
                      {h.type === 'writeoff' && (
                        <span>Списання: {String(h.details.qty)} шт</span>
                      )}
                      {(h.details as any).reason && <span className="text-gray-400 ml-1">({(h.details as any).reason})</span>}
                    </div>
                  </div>
                  <span className="text-gray-400 text-xs whitespace-nowrap ml-2">
                    {new Date(h.date).toLocaleDateString('uk-UA') + ' ' + new Date(h.date).toLocaleTimeString('uk-UA', { hour: '2-digit', minute: '2-digit' })}
                  </span>
                </div>
              ))}
            </div>
          </Card>
        )}

        {/* 09.12.2026 (власник): «Видалити товар» — унизу картки, а не в шапці поруч із щоденними кнопками; підтвердження те саме. */}
        {canDeleteProduct && (
          <div className="flex justify-end border-t border-gray-100 pt-4">
            <Button variant="danger-outline" size="sm" disabled={writes.busy || editorBusy} icon={<Trash2 size={14} />} onClick={() => setConfirmDeleteOpen(true)}>
              Видалити товар
            </Button>
          </div>
        )}
      </div>

      {/* Модалка друку етикеток */}
      <Modal
        open={printModalOpen}
        onClose={() => setPrintModalOpen(false)}
        title="Друк етикетки"
        size="sm"
      >
        <div className="space-y-4">
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">
              Кількість копій
            </label>
            <CountInput label="Кількість копій" min={1} value={printCopies} onChange={setPrintCopies} autoFocus
              className="w-full border border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-accent"
            />
          </div>
          <div className="flex justify-end gap-2 pt-3 border-t border-gray-100">
            <Button variant="secondary" onClick={() => setPrintModalOpen(false)}>
              Скасувати
            </Button>
            <Button
              onClick={async () => {
                try {
                  const settings = await loadProductLabelSettings()
                  const items = Array(printCopies).fill(product)
                  if (!confirmLabelPrices(settings, [product])) return
                  await printLabels(settings as any, items, false)
                  setPrintModalOpen(false)
                } catch (error) {
                  toast.error(error instanceof Error ? error.message : 'Не вдалося надрукувати етикетки')
                }
              }}
            >
              Друкувати
            </Button>
          </div>
        </div>
      </Modal>

      {canDeleteProduct && (
        <ConfirmDialog
          open={confirmDeleteOpen}
          onClose={() => setConfirmDeleteOpen(false)}
          onConfirm={handleDelete}
          title="Видалити товар"
          message={<>Видалити товар <strong>{product.name}</strong>?</>}
          confirmLabel="Видалити"
          danger
        />
      )}

      <Modal open={reserveOpen && canReserve} onClose={() => { if (!writes.isBusy()) setReserveOpen(false) }} title="Зарезервувати товар" size="sm">
        {reserveRecoveryNotice}
        <div className="space-y-4">
          <p className="text-sm text-gray-600">
            Резерв «{product.name}» на 3 дні. Клієнта можна додати пізніше в розділі «Склад → Резерви».
          </p>
          <p className="text-sm font-medium text-gray-900">{stockParts(product).join(' · ')}</p>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Кількість</label>
            <input aria-label="Кількість резерву" type="text" inputMode="decimal" disabled={writes.busy || reserveRecovery.blocked || reserveRecovery.busy} value={reserveQty} onChange={(e) => setReserveQty(e.target.value)}
              className="w-full border border-gray-200 rounded-lg px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-accent" autoFocus />
          </div>
          <div className="flex gap-3">
            <Button className="flex-1" loading={writes.busy} disabled={reserveRecovery.blocked || reserveRecovery.busy} onClick={handleReserve}>Зарезервувати</Button>
            <Button variant="secondary" disabled={writes.busy} onClick={() => { if (!writes.isBusy()) setReserveOpen(false) }}>Скасувати</Button>
          </div>
        </div>
      </Modal>
      {canEditViaTill && <TillEditModal product={product} open={tillEditOpen} onClose={() => setTillEditOpen(false)}
        // Сервер побачить зміну після обміну з касою; на екрані показуємо її одразу.
        onSaved={changes => setProduct(current => current ? { ...current, ...changes } : current)} />}
    </Layout>
  )
}

