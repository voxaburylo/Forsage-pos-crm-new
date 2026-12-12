import { useEffect, useRef, useState } from 'react'
import { PickingScanPanel } from './PickingScanPanel'
import { PickingWarehouseItems, usePickingPhotos } from './PickingWarehouseItems'
import { countAfterScan, findPickLine } from './pickingCount'
import { exactScanProducts } from './pickingScan'
import { lookupFactoryBarcode, rememberFactoryCode } from './factoryBarcode'
import { productApi } from '@/features/products/productApi'
import { LiveCameraButton } from '@/components/LiveCameraButton'
import { ConfirmDialog } from '@/components/ui/ConfirmDialog'
import { useSearchParams } from 'react-router-dom'
import { Printer, CheckCircle, Clock, CheckSquare, Barcode, Search } from 'lucide-react'
import { Layout } from '@/components/Layout'
import { Button, Card, Badge, Modal, Input } from '@/components/ui'
import { toast } from '@/components/ui/Toast'
import { formatDate } from '@/lib/utils'
import { pickingApi, type EnrichedCustomerOrder, type EnrichedOrderItem } from './pickingApi'
import { isPickLine } from './pickLine'
import { printPickingList } from '@/features/orders/PickingListPrint'
import { DEFAULT_BIN_LABEL, loadProductLabelSettings, printLabels } from '@/features/labels/LabelDesigner'
import { playSuccessBeep, playWarning, playErrorTone } from '@/lib/audioService'
import { formatOrderNo } from '@/features/orders/orderActions'
import { PickingIntro } from './PickingIntro'
import { needsPickupCellOnly, pickingButtonText } from './pickingRowState'

function PickingSteps({ active }: { active: 1 | 2 | 3 }) {
  const steps = [
    ['1', 'Оберіть замовлення', 'Відкрийте замовлення, яке можна збирати'],
    ['2', 'Зберіть товари', 'Йдіть за комірками та підтверджуйте позиції'],
    ['3', 'Покладіть у комірку видачі', 'Вкажіть, де касир знайде готове замовлення'],
  ] as const

  return (
    <div className="grid gap-2 md:grid-cols-3">
      {steps.map(([number, title, description], index) => {
        const step = (index + 1) as 1 | 2 | 3
        const done = step < active
        const current = step === active
        return (
          <div key={number} className={`rounded-xl border px-3 py-3 ${
            current ? 'border-yellow-300 bg-yellow-50' : done ? 'border-green-200 bg-green-50' : 'border-gray-200 bg-white'
          }`}>
            <div className="flex items-start gap-2.5">
              <span className={`flex size-6 shrink-0 items-center justify-center rounded-full text-xs font-bold ${
                current ? 'bg-yellow-400 text-gray-900' : done ? 'bg-green-500 text-white' : 'bg-gray-200 text-gray-600'
              }`}>{done ? '✓' : number}</span>
              <div>
                <p className="text-sm font-semibold text-gray-800">{title}</p>
                <p className="mt-0.5 text-[11px] leading-snug text-gray-500">{description}</p>
              </div>
            </div>
          </div>
        )
      })}
    </div>
  )
}

export default function WarehousePicking() {
  const [searchParams, setSearchParams] = useSearchParams()
  const orderId = searchParams.get('orderId')

  const [orders, setOrders] = useState<EnrichedCustomerOrder[]>([])
  const [loadingOrders, setLoadingOrders] = useState(false)

  const [currentOrder, setCurrentOrderState] = useState<EnrichedCustomerOrder | null>(null)
  // 30.11.2026: сканер шле коди швидше, ніж екран перемальовується — обробники читають замовлення й рахунок з «живих» посилань,
  // а не зі знімка минулого кадру (інакше другий скан затирав би результат першого).
  const orderRef = useRef<EnrichedCustomerOrder | null>(null)
  function setCurrentOrder(order: EnrichedCustomerOrder | null) { orderRef.current = order; setCurrentOrderState(order) }
  const [loadingDetail, setLoadingDetail] = useState(false)

  // Поля для завершення збірки (введення ячейки)
  const [cellModalOpen, setCellModalOpen] = useState(false)
  const [pickupCell, setPickupCell] = useState('')
  const [savingCell, setSavingCell] = useState(false)

  // Пошук, фільтрація та сканування штрих-кодів
  const [filterTab, setFilterTab] = useState<'all' | 'ready' | 'pending_supplier'>('all')
  const [searchQuery, setSearchQuery] = useState('')
  const [barcodeInput, setBarcodeInput] = useState('')
  // 30.11.2026: скільки штук кожної позиції вже відскановано (лише на цьому екрані; у базу йде «зібрано» цілою позицією),
  // фото карток для рядків і вікно підтвердження «зібрати все».
  const [counted, setCountedState] = useState<Record<string, number>>({})
  const countedRef = useRef<Record<string, number>>({})
  const detailRequest = useRef(0)
  function setCounted(update: (current: Record<string, number>) => Record<string, number>) {
    const next = update(countedRef.current)
    countedRef.current = next
    setCountedState(next)
    const order = orderRef.current
    if (!order) return
    try {
      const partial = order.items.filter(i => isPickLine(i) && i.item_status === 'pending' && next[i.id] > 0 && next[i.id] < i.qty)
        .map(i => [i.id, i.product_id, i.sku, i.qty, next[i.id]])
      const key = 'forsage:pick-count:' + order.id
      if (partial.length) sessionStorage.setItem(key, JSON.stringify(partial))
      else sessionStorage.removeItem(key)
    } catch { /* При недоступному сховищі лічильник працює до перезавантаження. */ }
  }
  function restoreCount(order: EnrichedCustomerOrder) {
    const next: Record<string, number> = {}
    try {
      const partial = JSON.parse(sessionStorage.getItem('forsage:pick-count:' + order.id) ?? '[]')
      if (Array.isArray(partial)) for (const row of partial) {
        if (!Array.isArray(row)) continue
        const [id, product, sku, qty, count] = row
        const item = order.items.find(i => i.id === id && i.product_id === product && i.sku === sku && i.qty === qty)
        if (item && isPickLine(item) && item.item_status === 'pending' && Number.isSafeInteger(count) && count > 0 && count < qty) next[item.id] = count
      }
    } catch { /* Пошкоджений лічильник не підтверджує жодної позиції. */ }
    setCounted(() => next)
  }
  const [pickAllOpen, setPickAllOpen] = useState(false)
  const photos = usePickingPhotos(currentOrder?.items ?? [])

  // Не рендеримо весь список одразу — лише перші N, решту за «показати всі».
  const [showAllPickOrders, setShowAllPickOrders] = useState(false)
  const PICK_RENDER_CAP = 80

  // Завантажити список замовлень на збірку
  async function loadOrders() {
    setLoadingOrders(true)
    try {
      const res = await pickingApi.listOrders()
      setOrders(res.data ?? [])
    } catch {
      toast.error('Помилка завантаження списку збірки')
    } finally {
      setLoadingOrders(false)
    }
  }

  // Завантажити деталі вибраного замовлення
  async function loadOrderDetail(id: string) {
    const request = ++detailRequest.current
    setLoadingDetail(true)
    try {
      const res = await pickingApi.getOrderDetails(id)
      if (detailRequest.current !== request) return
      setCurrentOrder(res.data)
      restoreCount(res.data)
      setPickupCell(res.data.pickup_cell || '')
    } catch {
      if (detailRequest.current !== request) return
      toast.error('Помилка завантаження деталей замовлення')
      setSearchParams({})
    } finally {
      if (detailRequest.current === request) setLoadingDetail(false)
    }
  }

  useEffect(() => {
    setCurrentOrder(null)
    if (orderId) {
      loadOrderDetail(orderId)
    } else {
      setCurrentOrder(null)
      loadOrders()
    }
    return () => { detailRequest.current++ }
  }, [orderId])

  // Позначити позицію як зібрану / не зібрану
  async function handlePickItem(item: EnrichedOrderItem, isPicked: boolean) {
    if (!currentOrder) return
    const newStatus: EnrichedOrderItem['item_status'] = isPicked ? 'arrived' : 'pending'
    try {
      await pickingApi.pickItem(item.id, newStatus, currentOrder.id)
      if (orderRef.current?.id !== currentOrder.id) return
      if (isPicked) {
        setCounted(current => { const next = { ...current }; delete next[item.id]; return next })
        playSuccessBeep()
        toast.success('Товар зібрано')
      } else {
        playWarning()
        toast.success('Статус товару скинуто')
        // Скасували «зібрано» — рахунок штук починається заново.
        setCounted(current => { const next = { ...current }; delete next[item.id]; return next })
      }
      
      // Локально оновлюємо статус, щоб користувач бачив миттєвий результат
      const updatedItems = (orderRef.current ?? currentOrder).items.map(i => 
        i.id === item.id ? { ...i, item_status: newStatus } : i
      )
      
      // Завершувати збірку можна лише коли зібрано склад і вже надійшли
      // всі позиції постачальників.
      const allWarehousePicked = updatedItems
        .filter(isPickLine)
        .every(i => i.item_status === 'arrived' || i.item_status === 'handed')
      const allSupplierItemsReady = updatedItems
        .filter(i => i.source_type === 'supplier')
        .every(i => i.item_status === 'arrived' || i.item_status === 'handed' || i.item_status === 'canceled')

      setCurrentOrder({ ...(orderRef.current ?? currentOrder), items: updatedItems })

      if (allWarehousePicked && isPicked) {
        if (allSupplierItemsReady) {
          setCellModalOpen(true)
        } else {
          playWarning()
          toast.warning('Складські товари зібрані. Завершити замовлення можна після надходження позицій постачальника.')
        }
      }
    } catch (err: any) {
      playErrorTone()
      toast.error(err?.message || 'Помилка оновлення статусу збірки')
    }
  }

  // Позначити позицію постачальника («під замовлення») як таку, що надійшла / ні.
  // Раніше ці позиції були лише для перегляду — комплектацію не можна було завершити.
  async function handleSupplierArrival(item: EnrichedOrderItem, arrived: boolean) {
    if (!currentOrder) return
    const newStatus: EnrichedOrderItem['item_status'] = arrived ? 'arrived' : 'pending'
    try {
      await pickingApi.pickItem(item.id, newStatus, currentOrder.id)
      if (arrived) { playSuccessBeep(); toast.success('Позицію позначено як «Надійшло»') }
      else { playWarning(); toast.success('Статус позиції скинуто') }

      const updatedItems = (orderRef.current ?? currentOrder).items.map((i) => i.id === item.id ? { ...i, item_status: newStatus } : i)
      setCurrentOrder({ ...(orderRef.current ?? currentOrder), items: updatedItems })

      const allWarehousePicked = updatedItems
        .filter(isPickLine)
        .every((i) => i.item_status === 'arrived' || i.item_status === 'handed')
      const allSupplierReady = updatedItems
        .filter((i) => i.source_type === 'supplier')
        .every((i) => i.item_status === 'arrived' || i.item_status === 'handed' || i.item_status === 'canceled')
      if (arrived && allWarehousePicked && allSupplierReady) setCellModalOpen(true)
    } catch (err: any) {
      playErrorTone()
      toast.error(err?.message || 'Помилка оновлення статусу позиції')
    }
  }

  // Зібрати всі товари складу в один клік
  async function handlePickAll() {
    if (!currentOrder) return
    const pendingItems = currentOrder.items.filter(i => isPickLine(i) && i.item_status === 'pending')
    if (pendingItems.length === 0) return
    // 30.11.2026: підтвердження — вікном програми (ConfirmDialog нижче), а не системним вікном браузера.
    setLoadingDetail(true)
    try {
      for (const item of pendingItems) {
        await pickingApi.pickItem(item.id, 'arrived', currentOrder.id)
      }
      playSuccessBeep()
      setCounted(() => ({}))
      toast.success('Усі складські позиції позначено як зібрані')
      
      await loadOrderDetail(currentOrder.id)
      const supplierReady = currentOrder.items
        .filter(i => i.source_type === 'supplier')
        .every(i => i.item_status === 'arrived' || i.item_status === 'handed' || i.item_status === 'canceled')
      if (supplierReady) {
        setCellModalOpen(true)
      } else {
        playWarning()
        toast.warning('Очікуємо позиції постачальника. Комірку видачі можна буде вказати після їх надходження.')
      }
    } catch (err: any) {
      playErrorTone()
      toast.error(err?.message || 'Не вдалося зібрати всі позиції')
      await loadOrderDetail(currentOrder.id)
    } finally {
      setLoadingDetail(false)
    }
  }

  // Сканування в збірці (30.11.2026): код звіряється зі штрихкодами картки й з артикулом; кожен скан — одна штука;
  // позиція «зібрана», коли нараховано всю кількість (pickingCount.ts). Раніше — лише артикул і вся позиція за раз.
  // Сканер шле коди один за одним, не чекаючи відповіді: поле звільняється одразу, а коди стають у чергу й обробляються
  // по одному — жоден скан не губиться і не «злипається» з наступним.
  const scanQueue = useRef<Promise<void>>(Promise.resolve())
  function handleBarcodeScan(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key !== 'Enter') return
    e.preventDefault()
    const scanned = e.currentTarget.value.trim()
    setBarcodeInput('')
    if (!scanned) return
    scanQueue.current = scanQueue.current.then(() => processScan(scanned)).catch(() => undefined)
  }
  async function processScan(scanned: string) {
    if (!orderRef.current) return
    const found = await productApi.search(scanned, 10).then(answer => answer.data as Array<{ id: string; sku?: string | null; barcode?: string | null; additional_barcodes?: unknown }>, () => [])
    // Замовлення читаємо ПІСЛЯ пошуку: попередній скан із черги міг уже відмітити позицію.
    const order = orderRef.current
    if (!order) return
    const ids = exactScanProducts(scanned, found)
    let result = findPickLine(order.items, scanned, ids)
    if (result.kind === 'unknown') {
      // 04.12.2026: заводський код з коробки → номер товару постачальника з тим самим кодом (factoryBarcode.ts).
      const factory = await lookupFactoryBarcode(scanned)
      if (factory && orderRef.current) {
        result = findPickLine(orderRef.current.items, scanned, [...ids, ...factory.productIds], factory.articleCodes)
        // Картка позиції з внутрішнім кодом чи артикулом отримує заводський код і артикул виробника.
        if (result.kind === 'line') void rememberFactoryCode(result.item, factory)
      }
    }
    if (result.kind === 'unknown') {
      playErrorTone()
      toast.error(`«${scanned}»: такого товару немає серед складських позицій цього замовлення`)
      return
    }
    if (result.kind === 'already') {
      playWarning()
      toast.warning(`Уже зібрано: ${result.item.name}`)
      return
    }
    const progress = countAfterScan(result.item, countedRef.current)
    setCounted(current => ({ ...current, [result.item.id]: progress.count }))
    if (progress.complete) await handlePickItem(result.item, true)
    else { playSuccessBeep(); toast.success(`${result.item.name}: ${progress.count} з ${progress.need}`) }
  }

  // Розрахунок статусу готовності деталей постачальника
  function getOrderReadyStatus(order: EnrichedCustomerOrder) {
    const supplierItems = order.items.filter(i => i.source_type === 'supplier')
    if (supplierItems.length === 0) return 'ready'
    const allArrived = supplierItems.every(i =>
      i.item_status === 'arrived' || i.item_status === 'handed' || i.item_status === 'canceled'
    )
    return allArrived ? 'ready' : 'pending_supplier'
  }

  function getItemStatusLabel(status: EnrichedOrderItem['item_status']) {
    return {
      pending: 'Очікує',
      ordered: 'Замовлено',
      arrived: 'Надійшло',
      handed: 'Видано',
      canceled: 'Скасовано',
    }[status]
  }

  // Зберегти ячейку видачі
  async function printPickupCellLabel(cell: string) {
    const cleanCell = cell.trim()
    if (!cleanCell) return
    try {
      const settings = await loadProductLabelSettings()
      const binSettings = settings.bin_settings || DEFAULT_BIN_LABEL
      await printLabels(binSettings as any, [{ label: cleanCell }], true)
      toast.success('Етикетку комірки відправлено на друк')
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Не вдалося надрукувати етикетку комірки')
    }
  }
  async function handleSaveCell(e: React.FormEvent, printAfterSave = false) {
    e.preventDefault()
    if (!currentOrder || !pickupCell.trim()) {
      toast.error('Вкажіть комірку видачі')
      return
    }
    const allReady = currentOrder.items.every(i =>
      i.item_status === 'arrived' || i.item_status === 'handed' || i.item_status === 'canceled'
    )
    if (!allReady) {
      toast.error('Не всі позиції готові. Спочатку зберіть складські товари та дочекайтеся постачальника.')
      return
    }
    setSavingCell(true)
    try {
      const cell = pickupCell.trim()
      await pickingApi.updatePickupCell(currentOrder.id, cell)
      setCounted(() => ({}))
      if (printAfterSave) await printPickupCellLabel(cell)
      toast.success('Комірку видачі збережено, замовлення готове до видачі!')
      setCellModalOpen(false)
      // Повертаємось до списку збірки
      setSearchParams({})
    } catch (err: any) {
      toast.error(err?.message || 'Не вдалося зберегти комірку')
    } finally {
      setSavingCell(false)
    }
  }

  // Друк сліпу збірки
  function handlePrintSlip() {
    if (currentOrder) {
      printPickingList(currentOrder)
    }
  }

  if (orderId) {
    // ЕКРАН ЗБІРКИ КОНКРЕТНОГО ЗАМОВЛЕННЯ
    if (loadingDetail) {
      return (
        <Layout title="Збірка замовлення">
          <div className="text-center py-20 text-gray-400">Завантаження деталей замовлення...</div>
        </Layout>
      )
    }

    if (!currentOrder) {
      return (
        <Layout title="Збірка замовлення">
          <div className="text-center py-20 text-gray-400">Замовлення не знайдено</div>
        </Layout>
      )
    }

    const warehouseItems = currentOrder.items
      .filter(isPickLine)
      .sort((a, b) => {
        if (!a.storage_bin && !b.storage_bin) return 0
        if (!a.storage_bin) return 1
        if (!b.storage_bin) return -1
        return a.storage_bin.localeCompare(b.storage_bin, undefined, { numeric: true, sensitivity: 'base' })
      })
    const supplierItems = currentOrder.items.filter(i => i.source_type === 'supplier')
    
    const pickedCount = warehouseItems.filter(i => i.item_status === 'arrived' || i.item_status === 'handed').length
    const totalCount = warehouseItems.length
    // Замовлення може складатися лише з позицій «під замовлення» (без складу) —
    // тоді складська частина вважається готовою автоматично.
    const warehouseFinished = totalCount === 0 ? true : pickedCount === totalCount
    const suppliersReady = supplierItems.every(i =>
      i.item_status === 'arrived' || i.item_status === 'handed' || i.item_status === 'canceled'
    )
    const isFinished = warehouseFinished && suppliersReady

    return (
      <Layout 
        title={`Комплектація ${formatOrderNo(currentOrder)}`}
        onBack={() => setSearchParams({})}
        actions={
          <div className="flex gap-2">
            <Button variant="secondary" icon={<Printer size={15} />} onClick={handlePrintSlip}>
              Друк листа
            </Button>
            {currentOrder.pickup_cell && (
              <Button variant="secondary" icon={<Printer size={15} />} onClick={() => printPickupCellLabel(currentOrder.pickup_cell!)}>
                Друк комірки
              </Button>
            )}
            {isFinished && (
              <Button onClick={() => setCellModalOpen(true)} className="bg-green-600 hover:bg-green-700 text-white font-medium">
                Вказати комірку
              </Button>
            )}
          </div>
        }
      >
        <div className="max-w-4xl space-y-3 sm:space-y-6">
          {/* 05.12.2026: на телефоні кроки не показуємо — одразу замовлення й сканер. */}
          <div className="max-sm:hidden"><PickingSteps active={isFinished ? 3 : 2} /></div>

          {/* Картка замовлення */}
          <Card>
            <div className="flex justify-between items-start gap-2 sm:gap-4">
              <div className="min-w-0 break-words">
                <h3 className="font-bold text-lg text-gray-900">
                  {formatOrderNo(currentOrder)}
                  {currentOrder.kp_number && <span className="text-gray-400 font-normal ml-2">({currentOrder.kp_number})</span>}
                </h3>
                <p className="hidden text-sm text-gray-500 mt-1 sm:block">
                  Створено: {formatDate(currentOrder.created_at)}
                </p>
                {currentOrder.customer && (
                  <p className="text-sm text-gray-700 mt-2 font-medium">
                    Клієнт: {currentOrder.customer.full_name || 'Невідомо'} ({currentOrder.customer.phone})
                  </p>
                )}
                {currentOrder.pickup_cell && (
                  <div className="mt-3">
                    <Badge color="green">Комірка: {currentOrder.pickup_cell}</Badge>
                  </div>
                )}
              </div>
              <div className="text-right shrink-0">
                <span className="text-[13px] text-gray-600 block mb-1">Зібрано позицій</span>
                <div className="text-2xl font-bold text-gray-900">
                  {pickedCount} / {totalCount}
                </div>
                <div className="w-24 sm:w-32 bg-gray-200 h-2 rounded-full overflow-hidden mt-2 ml-auto">
                  <div 
                    className="bg-green-500 h-full transition-all duration-300"
                    style={{ width: `${totalCount > 0 ? (pickedCount / totalCount) * 100 : 0}%` }}
                  />
                </div>
              </div>
            </div>
            {Number(currentOrder.discount_amount) > 0 && (
              <p className="mt-2 text-sm text-amber-800">Знижка на все замовлення. Видача лише всіх позицій разом.</p>
            )}
            {currentOrder.comment && (
              <div className="mt-4 italic text-sm text-gray-500 border-t border-gray-100 pt-3">
                Коментар: {currentOrder.comment}
              </div>
            )}
          </Card>

          {/* Панель сканування: штрихкод з упаковки або артикул; кожен скан — одна штука. У вебі й на телефоні — значок камери. */}
          <Card className="shadow-sm border border-gray-200 p-4 flex flex-col sm:flex-row gap-3 items-center">
            <div className="flex items-center gap-2 text-yellow-600 shrink-0">
              <Barcode size={22} />
              <span className="text-xs font-bold text-gray-700 uppercase tracking-wider">Штрихкод / Артикул:</span>
            </div>
            <div className="relative flex-1 w-full">
              <input
                type="text"
                data-scan-field
                data-picking-scan
                placeholder="Штрихкод або артикул · Enter" aria-label="Штрихкод або артикул для збірки"
                value={barcodeInput}
                onChange={(e) => setBarcodeInput(e.target.value)}
                onKeyDown={handleBarcodeScan}
                className="w-full bg-white border-2 border-gray-300 focus:border-yellow-500 focus:outline-none focus:ring-2 focus:ring-yellow-300 text-gray-900 rounded-lg pl-3 pr-12 py-3 text-base font-semibold tracking-wider placeholder:text-gray-400 placeholder:text-sm placeholder:font-normal placeholder:tracking-normal"
                autoFocus
              />
              <LiveCameraButton size={22} label="Сканувати штрихкод камерою"
                className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded-lg p-2 text-gray-500 hover:bg-gray-100 hover:text-gray-800" />
            </div>
            {barcodeInput && (
              <Button size="sm" variant="secondary" onClick={() => setBarcodeInput('')} className="shrink-0">
                Очистити
              </Button>
            )}
          </Card>

          <PickingWarehouseItems items={warehouseItems} counted={counted} photos={photos}
            onPick={(item, isPicked) => { void handlePickItem(item, isPicked) }} onPickAll={() => setPickAllOpen(true)} />
          <ConfirmDialog open={pickAllOpen} onClose={() => setPickAllOpen(false)} onConfirm={handlePickAll}
            title="Позначити всі як зібрані?" confirmLabel="Так, усе зібрано"
            message={`Усі складські позиції цього замовлення (${warehouseItems.filter(i => i.item_status === 'pending').length}) стануть «зібрано» без сканування.`} />

          {/* Товари під замовлення (Supplier) */}
          {supplierItems.length > 0 && (
            <div className="space-y-3">
              <h4 className="font-semibold text-gray-500 text-sm uppercase tracking-wider flex items-center gap-2">
                <Clock size={16} /> Позиції під замовлення від постачальників
              </h4>
              <div className="space-y-2">
                {supplierItems.map(item => {
                  const arrived = item.item_status === 'arrived' || item.item_status === 'handed'
                  const canceled = item.item_status === 'canceled'
                  return (
                    <div key={item.id} className={`flex items-center justify-between border rounded-xl p-4 text-sm transition-all ${arrived ? 'bg-green-50/50 border-green-200' : 'bg-gray-50 border-gray-200'}`}>
                      <div className="min-w-0 pr-4">
                        <div className="font-medium text-gray-800">{item.name}</div>
                        <div className="flex gap-4 mt-1.5 text-xs text-gray-400 flex-wrap">
                          {item.sku && <span>Арт: <strong className="font-mono">{item.sku}</strong></span>}
                          <span>Кількість: <strong>{item.qty} шт</strong></span>
                          {item.expected_date && <span>Очікуємо: <strong>{formatDate(item.expected_date)}</strong></span>}
                          <span>Статус: <Badge color={arrived ? 'green' : canceled ? 'gray' : 'yellow'}>{getItemStatusLabel(item.item_status)}</Badge></span>
                        </div>
                      </div>
                      {!canceled && (
                        <div className="shrink-0">
                          {arrived ? (
                            <Button
                              variant="secondary"
                              className="bg-green-100 hover:bg-green-200 text-green-800 border-none flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold"
                              onClick={() => handleSupplierArrival(item, false)}
                            >
                              <CheckCircle size={14} /> Надійшло · скасувати
                            </Button>
                          ) : (
                            <Button
                              onClick={() => handleSupplierArrival(item, true)}
                              className="bg-yellow-500 hover:bg-yellow-600 text-black font-semibold px-4 py-2 text-xs flex items-center gap-1"
                            >
                              <CheckSquare size={14} /> Надійшло
                            </Button>
                          )}
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            </div>
          )}
        </div>

        {/* Модалка для введення ячейки видачі */}
        <Modal 
          open={cellModalOpen} 
          onClose={() => setCellModalOpen(false)} 
          title="Вкажіть комірку тимчасового зберігання"
          size="sm"
        >
          <form onSubmit={handleSaveCell} className="space-y-4">
            <p className="text-sm text-gray-600">
              Усі позиції готові. Покладіть замовлення в окрему комірку або на полицю видачі та вкажіть її номер — касир побачить це місце під час видачі.
            </p>
            <Input 
              label="Комірка видачі *" 
              value={pickupCell} 
              onChange={(e) => setPickupCell(e.target.value)} 
              placeholder="Наприклад: А-5, Полиця 2, Стіл"
              required 
              autoFocus 
            />
            <div className="flex flex-col gap-2 sm:flex-row">
              <Button type="submit" loading={savingCell} className="flex-1 bg-green-600 hover:bg-green-700">
                Зберегти
              </Button>
              <Button type="button" loading={savingCell} variant="secondary" onClick={(event) => handleSaveCell(event, true)} icon={<Printer size={15} />}>
                Зберегти і друк
              </Button>
              <Button type="button" variant="secondary" onClick={() => setCellModalOpen(false)}>
                Закрити
              </Button>
            </div>
          </form>
        </Modal>
      </Layout>
    )
  }

  // Фільтрація та пошук замовлень
  const filteredOrders = orders.filter(order => {
    const q = searchQuery.toLowerCase().trim()
    if (q) {
      // 30.11.2026 (пакет А): у черзі й заголовку — номер замовлення («№ 7»), а не шматок внутрішнього коду; шукається теж він.
      const orderIdMatch = order.id.toLowerCase().includes(q) || String(order.order_number ?? '').includes(q.replace('#', '').replace('№', '').trim() || q)
      const custNameMatch = order.customer?.full_name?.toLowerCase().includes(q)
      const custPhoneMatch = order.customer?.phone?.includes(q)
      const commentMatch = order.comment?.toLowerCase().includes(q)
      if (!orderIdMatch && !custNameMatch && !custPhoneMatch && !commentMatch) {
        return false
      }
    }

    const status = getOrderReadyStatus(order)
    if (filterTab === 'ready') return status === 'ready'
    if (filterTab === 'pending_supplier') return status === 'pending_supplier'
    return true
  })

  // ЕКРАН СПИСКУ ЗАМОВЛЕНЬ НА ЗБІРКУ
  return (
    <Layout title="Збірка замовлень">
      <div className="max-w-5xl space-y-4">
        {/* 05.12.2026: на телефоні пояснення згорнуті (PickingIntro.tsx). */}
        <PickingIntro>
          <p className="text-sm text-gray-500">
            Черга для комірника: взяти товари зі складу, скласти одне замовлення разом і передати його в зону видачі.
          </p>
          <PickingSteps active={1} />
          <div className="rounded-xl border border-blue-100 bg-blue-50/70 px-4 py-3 text-xs leading-relaxed text-blue-900">
            <strong>Важливо:</strong> товари постачальника тут не потрібно шукати на складі.
            Якщо замовлення «очікує постачальника», складську частину можна підготувати, але завершити комплектацію —
            лише після надходження всіх позицій.
          </div>
        </PickingIntro>

        {/* 24.11.2026: розкласти прибулий товар сканером — за бажанням, панель згорнута. */}
        <PickingScanPanel orders={orders} onChanged={loadOrders} />

        <Card className="shadow-sm border border-gray-100 bg-white">
          <div className="flex flex-col md:flex-row gap-4 items-center justify-between">
            {/* Пошук по замовленнях */}
            <div className="w-full md:w-1/2 relative">
              <input
                type="text"
                placeholder="Пошук за № замовлення, коментарем або ім'ям/телефоном клієнта..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full border border-gray-200 focus:border-yellow-400 focus:outline-none focus:ring-1 focus:ring-yellow-400 rounded-lg pl-9 pr-3 py-2 text-sm bg-gray-50 focus:bg-white transition"
              />
              <Search className="absolute left-3 top-2.5 text-gray-400" size={16} />
            </div>

            {/* Вкладки фільтрів */}
            <div className="flex bg-gray-100 p-1 rounded-lg w-full md:w-auto self-stretch md:self-auto gap-1">
              <button
                type="button"
                onClick={() => setFilterTab('all')}
                className={`flex-1 md:flex-initial px-3.5 py-1.5 text-xs font-semibold rounded-md transition-all ${
                  filterTab === 'all'
                    ? 'bg-white text-gray-900 shadow-sm'
                    : 'text-gray-500 hover:text-gray-700'
                }`}
              >
                Всі ({orders.length})
              </button>
              <button
                type="button"
                onClick={() => setFilterTab('ready')}
                className={`flex-1 md:flex-initial px-3.5 py-1.5 text-xs font-semibold rounded-md transition-all ${
                  filterTab === 'ready'
                    ? 'bg-white text-gray-900 shadow-sm'
                    : 'text-gray-500 hover:text-gray-700'
                }`}
              >
                Можна збирати ({orders.filter(o => getOrderReadyStatus(o) === 'ready').length})
              </button>
              <button
                type="button"
                onClick={() => setFilterTab('pending_supplier')}
                className={`flex-1 md:flex-initial px-3.5 py-1.5 text-xs font-semibold rounded-md transition-all ${
                  filterTab === 'pending_supplier'
                    ? 'bg-white text-gray-900 shadow-sm'
                    : 'text-gray-500 hover:text-gray-700'
                }`}
              >
                Очікують постачальника ({orders.filter(o => getOrderReadyStatus(o) === 'pending_supplier').length})
              </button>
            </div>
          </div>
        </Card>

        <Card padding="none">
          {loadingOrders ? (
            <div className="text-center py-20 text-gray-400 text-sm">Завантаження списку...</div>
          ) : filteredOrders.length === 0 ? (
            <div className="text-center py-20 text-gray-400 text-sm">
              <CheckCircle size={32} className="mx-auto text-green-500 mb-2 opacity-50" />
              Нічого не знайдено за поточними критеріями
            </div>
          ) : (
            <div className="divide-y divide-gray-100">
              {(showAllPickOrders ? filteredOrders : filteredOrders.slice(0, PICK_RENDER_CAP)).map(order => {
                const warehouseItems = order.items.filter(isPickLine)
                const pickedCount = warehouseItems.filter(i =>
                  i.item_status === 'arrived' || i.item_status === 'handed'
                ).length
                const isReady = getOrderReadyStatus(order) === 'ready'

                return (
                  <div key={order.id} className="p-4 flex items-center justify-between hover:bg-gray-50/50 transition-colors flex-wrap gap-3">
                    {/* 07.12.2026: min-w-0 — на телефоні довге ім'я клієнта й коментар розпирали рядок за край екрана. */}
                    <div className="min-w-0 w-full space-y-1 sm:w-auto sm:flex-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <button 
                          onClick={() => setSearchParams({ orderId: order.id })}
                          className="font-bold text-gray-950 hover:text-yellow-600 text-sm md:text-base text-left"
                        >
                          Замовлення {formatOrderNo(order)}
                        </button>
                        <Badge color={order.status === 'ordered' ? 'yellow' : 'gray'}>
                          {order.status === 'ordered' ? 'Замовлено' : 'Нове'}
                        </Badge>
                        {needsPickupCellOnly(order) ? (
                          <Badge color="blue">
                            Зібрано — вкажіть комірку
                          </Badge>
                        ) : isReady ? (
                          <Badge color="green">
                            Можна збирати
                          </Badge>
                        ) : (
                          <Badge color="yellow">
                            Очікує постачальника
                          </Badge>
                        )}
                      </div>
                      <div className="text-xs text-gray-400 flex gap-3 flex-wrap">
                        <span>Створено: {formatDate(order.created_at)}</span>
                        {order.customer && (
                          <span className="min-w-0 break-words text-gray-600 font-medium">
                            Клієнт: {order.customer.full_name || 'Невідомо'} ({order.customer.phone})
                          </span>
                        )}
                      </div>
                      {order.comment && (
                        <p className="text-xs italic text-gray-400 max-w-md line-clamp-2 break-words">Коментар: {order.comment}</p>
                      )}
                    </div>
                    <div className="flex items-center gap-4">
                      <div className="text-right shrink-0">
                        <span className="text-[11px] text-gray-400 block">Товари складу</span>
                        <span className="font-semibold text-sm text-gray-800">
                          Зібрано {pickedCount} з {warehouseItems.length}
                        </span>
                      </div>
                      <Button 
                        size="sm" 
                        onClick={() => setSearchParams({ orderId: order.id })}
                        className="bg-yellow-500 hover:bg-yellow-600 text-black font-semibold text-xs"
                      >
                        {pickingButtonText(order, pickedCount)}
                      </Button>
                    </div>
                  </div>
                )
              })}
              {!showAllPickOrders && filteredOrders.length > PICK_RENDER_CAP && (
                <button
                  type="button"
                  onClick={() => setShowAllPickOrders(true)}
                  className="w-full py-3 text-center text-sm font-semibold text-gray-500 hover:bg-gray-50"
                >
                  Показати всі ({filteredOrders.length}) — зараз видно перші {PICK_RENDER_CAP}
                </button>
              )}
            </div>
          )}
        </Card>
      </div>
    </Layout>
  )
}
