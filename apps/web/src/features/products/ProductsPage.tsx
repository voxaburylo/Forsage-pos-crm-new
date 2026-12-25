import { useWebDataRevision } from '@/hooks/useWebDataRevision'
import { useListViewState, useViewNavigation } from '@/hooks/useViewNavigation'
import { useState, useEffect, useCallback, useMemo, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  Plus, Package, AlertTriangle, Upload, Download,
  ChevronUp, ChevronDown, ChevronsUpDown, Search,
  Trash2, GitMerge, Copy,
} from 'lucide-react'
import { LiveCameraButton } from '@/components/LiveCameraButton'
import { ClearFieldButton } from '@/components/ClearFieldButton'
import { PriceLinkModal } from '@/features/priceLinks/PriceLinkModal'
import { ProductPhotoSearchModal } from '@/features/ai/ProductPhotoSearchModal'
import { MergeModal } from './MergeModal'
import { CrossNumberBadge } from './CrossNumberBadge'
import { AnalogsButton } from './StockAnalogs'
import { ProductFiltersToggle, activeProductFilterCount } from './ProductFiltersToggle'
import { CatalogChunk, catalogChunks, useDesktopCatalogLayout } from './CatalogChunk'
import { CategorySidebar, UNCATEGORIZED_CATEGORY_ID } from './CategorySidebar'
import { ImportModal } from './ImportModal'
import { CategoryMovesModal } from './CategoryMovesModal'
import { ProductReferenceField } from './ProductReferenceField'
import { BulkEditModal } from './BulkEditModal'
import { productApi } from './productApi'
import type { ProductFilters } from './productApi'
import { adminApi } from '@/features/admin/adminApi'
import { usePOSBarcodeScanner } from '@/features/pos/usePOSBarcodeScanner'
import type { Product, PaginatedProducts } from '@/types/product'
import { availableStock, hryvniaToKopecks, kopecksToHryvnia, stockStatus } from '@/types/product'
import { updateCatalogPages } from './catalogPageUpdate'
import { Layout } from '@/components/Layout'
import { Button, Badge, Modal, ConfirmDialog, SplitButton } from '@/components/ui'
import { MenuButton } from '@/components/ui/MenuButton'
import { toast } from '@/components/ui/Toast'
import { useAuthStore } from '@/stores/authStore'
import { getCachedBrands, getCachedCategories, listProductsOffline } from '@/lib/offlineDB'
import { desktopBridge, isDesktopRuntime } from '@/lib/desktopBridge'
import { useWritesToMainPc } from '@/lib/mainPcData'
import { canAdvanceCatalogPage, loadCatalogPage, type CatalogSource } from './catalogPaging'
import {
  printLabels,
  loadProductLabelSettings,
  confirmLabelPrices,
} from '@/features/labels/LabelDesigner'
import { areAllDisplayedProductsSelected, toggleDisplayedProductsSelection } from './productSelection'
import { canDeleteCatalog } from './catalogDeletePermissions'
import { API_BASE_URL } from '@/lib/apiBaseUrl'
import { catalogSearchScope } from './catalogSearchScope'
import { CopyValue } from '@/components/CopyValue'
import { CountInput } from '@/components/CountInput'
import { visibleSku } from './visibleSku'

// ─── Типи ────────────────────────────────────────────────────────────────────
interface Category { id: string; name: string; sort_order: number }
interface Brand    { id: string; name: string }
type SortField = 'sku' | 'name' | 'retail_price' | 'qty_on_hand' | 'brand'
type SortDir   = 'asc' | 'desc'

const STATUS_COLOR: Record<string, 'green' | 'orange' | 'red'> = { ok: 'green', low: 'orange', out: 'red' }
const STATUS_LABEL = { ok: 'Є', low: 'Мало', out: 'Нема' }

// ─── Іконка сортування ───────────────────────────────────────────────────────
function SortIcon({ field, sort }: { field: SortField; sort: { field: SortField; dir: SortDir } | null }) {
  if (sort?.field !== field) return <ChevronsUpDown size={13} className="text-gray-300 ml-1" />
  return sort.dir === 'asc'
    ? <ChevronUp size={13} className="text-yellow-500 ml-1" />
    : <ChevronDown size={13} className="text-yellow-500 ml-1" />
}

// ─── Заголовок колонки з сортуванням ─────────────────────────────────────────
function SortTh({ field, label, className, sort, onSort }: {
  field: SortField; label: string; className?: string
  sort: { field: SortField; dir: SortDir } | null
  onSort: (f: SortField) => void
}) {
  return (
    <th
      className={`px-3 py-3 text-left text-xs font-bold text-gray-500 uppercase tracking-wide cursor-pointer select-none hover:text-gray-700 ${className ?? ''}`}
      onClick={() => onSort(field)}
    >
      <span className="flex items-center gap-0.5">{label}<SortIcon field={field} sort={sort} /></span>
    </th>
  )
}

// ─── Головна сторінка ─────────────────────────────────────────────────────────
const PRODUCTS_PER_PAGE = 100

export default function ProductsPage() {
  const desktopLayout = useDesktopCatalogLayout()
  const navigate = useNavigate()
  const { open } = useViewNavigation('/products')
  const session  = useAuthStore((s) => s.session)
  const role     = (session?.user?.app_metadata?.role as string) ?? 'cashier'
  const scopeKey = session?.user?.id ?? ''
  // 23.11.2026 (план 4.1): зміни — у програмі каси або у вебі через головний ПК (MainPcWhenOnline).
  const mainPcWrites = useWritesToMainPc()
  const isAdmin  = mainPcWrites && canDeleteCatalog(role)
  const canEditCatalog = mainPcWrites && ['owner', 'admin', 'manager', 'storekeeper'].includes(role)
  // 22.12.2026 (QA Ж7): касир править ціну й комірку в картці (каса дозволяє з 03.12) — те саме в рядку списку.
  // Масові дії (перенесення категорій, «Редагувати» пачкою) лишаються за canEditCatalog.
  const canQuickEdit = mainPcWrites && ['owner', 'admin', 'manager', 'cashier', 'storekeeper'].includes(role)

  const [result, setResult]         = useState<PaginatedProducts | null>(null)
  const loadRequestRef             = useRef(0)
  const catalogSourceRef           = useRef<CatalogSource | null>(null)
  const skipNextLoadRef            = useRef(false)
  const loadedRangeRef = useRef(false)
  const [search, setSearch]         = useListViewState('products:search', '')
  const [debouncedSearch, setDebouncedSearch] = useState(search)
  const [lowStock, setLowStock]     = useListViewState('products:lowStock', false)
  // Контрольні фільтри власника: мінусові залишки / товари без ціни
  const [stockFilter, setStockFilter] = useListViewState<'' | 'negative' | 'no_price' | 'in_stock'>('products:stockFilter', '')
  const [page, setPage]             = useListViewState('products:page', 1)
  // Нескінченний скрол: накопичуємо сторінки по 100 (ключ = номер сторінки),
  // щоб при докручуванні донизу дозавантажувати наступні 100, а не гортати сторінками.
  const [pages, setPages]           = useState<Record<number, Product[]>>({})
  const loadMoreRef                 = useRef<HTMLDivElement | null>(null)
  const pageAdvanceLockedRef = useRef(false)
  const [loading, setLoading]       = useState(false)
  const [loadFailed, setLoadFailed] = useState(false)
  const [categoryFilter, setCategoryFilter] = useListViewState('products:categoryFilter', '')
  const [categories, setCategories] = useState<Category[]>([])
  const [brandFilter, setBrandFilter] = useListViewState('products:brandFilter', '')
  const [brands, setBrands]         = useState<Brand[]>([])
  const [checkedIds, setSelectedIds] = useState<Set<string>>(new Set())
  const [bulkMoveCategoryId, setBulkMoveCategoryId] = useState('')
  const [moveQuery, setMoveQuery] = useState<string | null>(null)
  const [bulkMoving, setBulkMoving] = useState(false)
  const [mobileFolders, setMobileFolders] = useState(false)
  const [metaError, setMetaError] = useState(false)
  const [offlineCopy, setOfflineCopy] = useState<string | null>(null)
  const [bulkErrors, setBulkErrors] = useState<string[]>([])
  const mutationPending = useRef(false)
  const latestMeta = useRef(0)
  function clearSelection() {
    setSelectedIds(new Set())
    setBulkMoveCategoryId('')
    setMoveQuery(null)
    setBulkErrors([])
  }
  const [bulkOpen, setBulkOpen]     = useState(false)
  const [mergeProduct, setMergeProduct] = useState<Product | null>(null)
  const [importOpen, setImportOpen] = useState(false)
  const [movesOpen, setMovesOpen] = useState(false)
  const [bulkPrintOpen, setBulkPrintOpen] = useState(false)
  const [sort, setSort]             = useListViewState<{ field: SortField; dir: SortDir } | null>('products:sort', null)
  // Інлайн-редагування ціни прямо у списку (без переходу в картку)
  const [editPriceId, setEditPriceId] = useState<string | null>(null)
  const [priceDraft, setPriceDraft]   = useState('')
  const [savingPrice, setSavingPrice] = useState(false)
  const priceSaveBusyRef = useRef(false)
  const binSaveBusyRef = useRef(false)
  const [editBinId, setEditBinId]     = useState<string | null>(null)
  const [binDraft, setBinDraft]       = useState('')
  const [savingBin, setSavingBin]     = useState(false)

  // Курсор одразу в пошуку — лише за комп'ютером: на телефоні відкривалась би клавіатура (24.12.2026).
  const searchInputRef = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (window.matchMedia('(min-width: 768px) and (pointer: fine)').matches && document.activeElement === document.body) searchInputRef.current?.focus()
  }, [])

  function copyBarcode(barcode: string) {
    navigator.clipboard.writeText(barcode)
      .then(() => toast.success('Штрихкод скопійовано'))
      .catch(() => toast.error('Не вдалося скопіювати — виділіть і натисніть Ctrl+C'))
  }

  function updateSearchScope(source: 'text' | 'scan', value: string) {
    const next = catalogSearchScope({ category: categoryFilter, brand: brandFilter, lowStock, stock: stockFilter }, source, value)
    setCategoryFilter(next.category)
    setBrandFilter(next.brand)
    setLowStock(next.lowStock)
    setStockFilter(next.stock)
  }

  function handleSearchChange(value: string) {
    if (value !== search) clearSelection()
    setSearch(value)
    setPage(1)
    setPages({})
    updateSearchScope('text', value)
  }

  // Однаково для сканера на касі й камери телефона у вебі: штрихкод одразу шукає товар.
  const applyScannedCode = (code: string) => {
    updateSearchScope('scan', code)
    clearSelection()
    setSearch(code)
    setDebouncedSearch(code)
    setPage(1)
    setPages({})
  }
  usePOSBarcodeScanner({ onScan: applyScannedCode })
  const [priceLinkOpen, setPriceLinkOpen] = useState(false)
  const [photoSearchOpen, setPhotoSearchOpen] = useState(false)

  function startEditPrice(p: Product) {
    if (!canQuickEdit) return
    setEditPriceId(p.id)
    setPriceDraft(kopecksToHryvnia(p.retail_price))
  }

  async function saveEditPrice(p: Product) {
    if (!canQuickEdit || priceSaveBusyRef.current) return
    if (!priceDraft.trim()) { toast.error('Вкажіть ціну; для безкоштовного товару введіть 0.'); return }
    let kopecks: number
    try { kopecks = hryvniaToKopecks(priceDraft) }
    catch (error) { toast.error(error instanceof Error ? error.message : 'Невірна ціна'); return }
    if (p.retail_price === kopecks) { setEditPriceId(null); return }
    if (p.purchase_price > 0 && kopecks < p.purchase_price
      && !window.confirm(`Нова ціна «${p.name}» нижча за закупівельну. Каса такий товар не продасть.\n\nЗберегти цю ціну?`)) return
    priceSaveBusyRef.current = true
    setSavingPrice(true)
    try {
      const saved = await productApi.update(p.id, { retail_price: kopecksToHryvnia(kopecks) })
      // оновлюємо локально, без перезавантаження списку
      const patch = { retail_price: saved.data.retail_price }
      setPages(prev => updateCatalogPages(prev, p.id, patch))
      setResult((prev) => prev ? { ...prev, data: prev.data.map((x) => x.id === p.id ? { ...x, ...patch } : x) } : prev)
      toast.success('Ціну оновлено')
      setEditPriceId(current => current === p.id ? null : current)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Помилка збереження')
    } finally {
      setSavingPrice(false)
      priceSaveBusyRef.current = false
    }
  }

  // Інлайн-редагування комірки (місця зберігання) прямо у списку
  async function saveEditBin(p: Product) {
    if (!canQuickEdit || binSaveBusyRef.current) return
    const val = binDraft.trim()
    if ((p.storage_bin ?? '') === val) { setEditBinId(null); return }
    binSaveBusyRef.current = true
    setSavingBin(true)
    try {
      const saved = await productApi.update(p.id, { storage_bin: val })
      const patch = { storage_bin: saved.data.storage_bin }
      setPages(prev => updateCatalogPages(prev, p.id, patch))
      setResult((prev) => prev ? { ...prev, data: prev.data.map((x) => x.id === p.id ? { ...x, ...patch } : x) } : prev)
      toast.success('Комірку оновлено')
      setEditBinId(current => current === p.id ? null : current)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Помилка збереження')
    } finally {
      setSavingBin(false)
      binSaveBusyRef.current = false
    }
  }

  // Завантаження категорій та брендів
  const loadMeta = useCallback(async () => {
    const request = ++latestMeta.current
    const desktopCatalog = desktopBridge()?.catalog
    if (!desktopCatalog && scopeKey) {
      const [cachedCategories, cachedBrands] = await Promise.all([
        getCachedCategories(scopeKey).catch(() => []),
        getCachedBrands(scopeKey).catch(() => []),
      ])
      if (request !== latestMeta.current) return
      if (cachedCategories.length) setCategories(cachedCategories)
      if (cachedBrands.length) setBrands(cachedBrands)
    }
    const [folders, labels] = await Promise.allSettled([
      desktopCatalog?.listCategories ? desktopCatalog.listCategories() : adminApi.listCategories().then(r => r.data),
      desktopCatalog?.listBrands ? desktopCatalog.listBrands() : adminApi.listBrands().then(r => r.data),
    ])
    if (request !== latestMeta.current) return
    if (folders.status === 'fulfilled') setCategories(folders.value)
    if (labels.status === 'fulfilled') setBrands(labels.value)
    setMetaError(folders.status === 'rejected' || labels.status === 'rejected')
  }, [scopeKey])

  useEffect(() => { loadMeta() }, [loadMeta])

  useEffect(() => {
    const read = desktopBridge()?.orders?.offlineStatus
    if (!read) return
    let active = true
    let disconnected = false
    const check = async () => {
      try {
        const state = await read()
        if (!active) return
        const offline = state.client && !state.connected
        if (offline !== disconnected) void loadMeta()
        disconnected = offline
        setOfflineCopy(offline ? state.catalog_at || state.copy_at || '' : null)
      } catch { /* The catalog can still be read independently. */ }
    }
    void check()
    const timer = window.setInterval(check, 15000)
    return () => { active = false; window.clearInterval(timer) }
  }, [loadMeta])

  // Debounce пошуку
  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(search), 350)
    return () => clearTimeout(t)
  }, [search])

  // Одна пагінована вибірка для пошуку й каталогу, без ліміту 500 збігів.
  const load = useCallback(async () => {
    const requestId = ++loadRequestRef.current
    pageAdvanceLockedRef.current = true
    const isCurrentRequest = () => requestId === loadRequestRef.current
    setLoading(true)
    setLoadFailed(false)
    const filters: ProductFilters = {
      search: debouncedSearch.trim() || undefined,
      low_stock: lowStock ? 'true' : undefined,
      stock_filter: stockFilter || undefined,
      category_id: categoryFilter || undefined,
      brand_id: brandFilter || undefined,
      page,
      per_page: PRODUCTS_PER_PAGE,
      sort_field: sort?.field,
      sort_dir: sort?.dir,
    }
    try {
      const refreshedPages: Record<number, Product[]> = {}
      let loaded: Awaited<ReturnType<typeof loadCatalogPage>> | undefined
      let chosenSource = catalogSourceRef.current
      for (let currentPage = loadedRangeRef.current ? page : 1; currentPage <= page; currentPage++) {
      loaded = await loadCatalogPage({ ...filters, page: currentPage }, isDesktopRuntime(), chosenSource, {
        list: productApi.list,
        cache: (f) => listProductsOffline({
          search: f.search,
          lowStock: f.low_stock === 'true',
          stockFilter: f.stock_filter,
          categoryId: f.category_id,
          brandId: f.brand_id,
          page: f.page,
          perPage: f.per_page,
          sortField: f.sort_field,
          sortDir: f.sort_dir,
          scopeKey,
        }),
      })
      if (!isCurrentRequest()) return
      chosenSource = loaded.source
      refreshedPages[currentPage] = loaded.result.data
      }
      if (!loaded) return
      loadedRangeRef.current = true
      catalogSourceRef.current = loaded.source
      setResult(loaded.result)
      setPages((prev) => page === 1 ? refreshedPages : { ...prev, ...refreshedPages })
    } catch (e) {
      if (!isCurrentRequest()) return
      setLoadFailed(true)
      toast.error(e instanceof Error ? e.message : 'Помилка завантаження товарів')
    } finally {
      if (isCurrentRequest()) { pageAdvanceLockedRef.current = false; setLoading(false) }
    }
  }, [debouncedSearch, lowStock, stockFilter, categoryFilter, brandFilter, page, sort, scopeKey])
  // Upload acknowledgements don't change local catalog contents. Reloading
  // on every background upload used to reorder the list during scrolling.
  // 23.11.2026 (план C1): каса надіслала нові дані (продаж, прихід) — залишки на першій сторінці оновлюються самі.
  // Коли користувач уже догрузив далі, список не чіпаємо: інакше скинулась би прокрутка.
  const dataRevision = useWebDataRevision()
  const productsLoadRef = useRef(load)
  useEffect(() => { productsLoadRef.current = load }, [load])
  const productsPageRef = useRef(page)
  useEffect(() => { productsPageRef.current = page }, [page])
  useEffect(() => { if (dataRevision > 0 && productsPageRef.current === 1) void productsLoadRef.current() }, [dataRevision])

  const filterKey = useMemo(() => JSON.stringify({
    debouncedSearch, lowStock, stockFilter, categoryFilter, brandFilter, sort,
  }), [debouncedSearch, lowStock, stockFilter, categoryFilter, brandFilter, sort])
  const previousFilterKeyRef = useRef(filterKey)

  // Зміна фільтрів/пошуку/сортування — починаємо накопичення заново з 1-ї сторінки.
  // Догрузка следующей страницы не должна сбрасывать список и бросать скролл вверх.
  useEffect(() => {
    if (previousFilterKeyRef.current === filterKey) return
    previousFilterKeyRef.current = filterKey
    clearSelection()
    pageAdvanceLockedRef.current = true
    loadRequestRef.current++
    catalogSourceRef.current = null
    loadedRangeRef.current = false
    document.getElementById('app-main-scroll')?.scrollTo({ top: 0 })
    if (page !== 1) skipNextLoadRef.current = true
    setPage(1)
    setPages({})
    setResult(null)
  }, [filterKey, page])

  useEffect(() => {
    if (skipNextLoadRef.current) {
      skipNextLoadRef.current = false
      return
    }
    load()
  }, [load])

  // Накопичені товари з усіх завантажених сторінок (нескінченний скрол), без дублів
  const accumulated = useMemo(() => {
    const seen = new Set<string>()
    const out: Product[] = []
    for (const key of Object.keys(pages).map(Number).sort((a, b) => a - b)) {
      for (const p of pages[key]) {
        if (!seen.has(p.id)) { seen.add(p.id); out.push(p) }
      }
    }
    return out
  }, [pages])

  const products = accumulated
  const selectedIds = useMemo(() => new Set(products.filter(p => checkedIds.has(p.id)).map(p => p.id)), [products, checkedIds])
  useEffect(() => {
    if (selectedIds.size === 0) { setMoveQuery(null); setBulkMoveCategoryId('') }
  }, [selectedIds.size])

  const totalCount = result?.pagination.total ?? 0
  const hasMore = canAdvanceCatalogPage(page, result, accumulated.length, Object.prototype.hasOwnProperty.call(pages, page))

  // Автопідвантаження наступних 100 при докручуванні донизу
  useEffect(() => {
    const node = loadMoreRef.current
    if (!node || !hasMore || loadFailed) return
    let active = true
    const observer = new IntersectionObserver((entries) => {
      if (active && entries[0]?.isIntersecting && !loading && hasMore && !pageAdvanceLockedRef.current && previousFilterKeyRef.current === filterKey) {
        pageAdvanceLockedRef.current = true
        setPage((p) => p + 1)
      }
    }, { rootMargin: '400px' })
    observer.observe(node)
    return () => { active = false; observer.disconnect() }
  }, [hasMore, loading, loadFailed, filterKey])

  function toggleSort(field: SortField) {
    setSort((prev) => {
      if (prev?.field !== field) return { field, dir: 'asc' }
      if (prev.dir === 'asc') return { field, dir: 'desc' }
      return null
    })
  }

  function toggleSelect(id: string) {
    if (mutationPending.current) return
    setSelectedIds((prev) => {
      const n = new Set(prev)
      if (n.has(id)) {
        n.delete(id)
      } else {
        n.add(id)
      }
      return n
    })
  }

  function toggleSelectAll() {
    if (mutationPending.current) return
    setSelectedIds((previous) => toggleDisplayedProductsSelection(products, previous))
  }

  const selectedProducts = useMemo(() => {
    return products.filter((p) => selectedIds.has(p.id))
  }, [products, selectedIds])

  const [bulkQtys, setBulkQtys] = useState<Record<string, number>>({})

  useEffect(() => {
    if (bulkPrintOpen) {
      const initial: Record<string, number> = {}
      selectedProducts.forEach((p) => {
        initial[p.id] = 1
      })
      setBulkQtys(initial)
    }
  }, [bulkPrintOpen, selectedProducts])

  async function collectExportProducts(): Promise<Product[]> {
    const rows: Product[] = []
    for (let pageNo = 1; pageNo <= 1000; pageNo += 1) {
      const result = await productApi.list({ page: pageNo, per_page: 500 })
      rows.push(...result.data)
      if (pageNo >= result.pagination.total_pages) break
    }
    return rows
  }

  function exportFile(blob: Blob, fileName: string) {
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = fileName
    a.click()
    URL.revokeObjectURL(url)
  }

  function productExportRows(rows: Product[]) {
    return rows.map((product) => ({
      Артикул: product.sku,
      Назва: product.name,
      Штрихкод: product.barcode ?? '',
      Категорія: product.category?.name ?? '',
      Бренд: product.brand?.name ?? '',
      'Закупка, грн': product.purchase_price / 100,
      'Продаж, грн': product.retail_price / 100,
      Залишок: product.qty_on_hand,
      Комірка: product.storage_bin ?? '',
    }))
  }

  async function handleExportCsv() {
    try {
      let blob: Blob
      if (isDesktopRuntime()) {
        const rows = await collectExportProducts()
        const csvCell = (value: unknown) => `"${String(value ?? '').replace(/"/g, '""')}"`
        const header = ['Артикул', 'Назва', 'Штрихкод', 'Категорія', 'Бренд', 'Закупка, грн', 'Продаж, грн', 'Залишок', 'Комірка']
        const lines = [header, ...rows.map((product) => [product.sku, product.name, product.barcode ?? '', product.category?.name ?? '', product.brand?.name ?? '', product.purchase_price / 100, product.retail_price / 100, product.qty_on_hand, product.storage_bin ?? ''])]
        blob = new Blob(['\uFEFF' + lines.map((line) => line.map(csvCell).join(';')).join('\r\n')], { type: 'text/csv;charset=utf-8' })
      } else {
        const { supabase } = await import('@/lib/supabase')
        const token = (await supabase.auth.getSession()).data.session?.access_token ?? ''
        const res = await fetch(`${API_BASE_URL}/api/v1/products/export`, { headers: { Authorization: `Bearer ${token}` } })
        if (!res.ok) throw new Error('Не вдалося експортувати товари')
        blob = await res.blob()
      }
      exportFile(blob, 'products.csv')
      toast.success('Товари експортовано в CSV')
    } catch (error) { toast.error(error instanceof Error ? error.message : 'Помилка експорту') }
  }

  async function handleExportExcel() {
    try {
      const rows = await collectExportProducts()
      const XLSX = await import('xlsx')
      const sheet = XLSX.utils.json_to_sheet(productExportRows(rows))
      const workbook = XLSX.utils.book_new()
      XLSX.utils.book_append_sheet(workbook, sheet, 'Товари')
      const bytes = XLSX.write(workbook, { bookType: 'xlsx', type: 'array' })
      exportFile(new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), 'products.xlsx')
      toast.success('Товари експортовано в Excel')
    } catch (error) { toast.error(error instanceof Error ? error.message : 'Помилка експорту Excel') }
  }
  // Підтвердження видалення (одиничного або масового)
  const [confirmState, setConfirmState] = useState<
    | null
    | { title: string; message: React.ReactNode; onConfirm: () => Promise<void>; confirmLabel?: string; danger?: boolean }
  >(null)

  function askDelete(product: Product) {
    setConfirmState({
      title: 'Видалити товар',
      confirmLabel: 'Видалити',
      danger: true,
      message: <>Видалити товар <strong>{product.name}</strong>?</>,
      onConfirm: async () => {
        try { await productApi.delete(product.id); toast.success('Видалено'); load() }
        catch (e) { toast.error(e instanceof Error ? e.message : 'Помилка') }
      },
    })
  }

  async function runBulk(action: 'move' | 'delete') {
    if (mutationPending.current || !selectedProducts.length) return
    mutationPending.current = true
    setBulkMoving(true)
    const failed = new Set<string>()
    const reasons: string[] = []
    try {
      for (const product of selectedProducts) {
        try {
          if (action === 'delete') await productApi.delete(product.id)
          else await productApi.update(product.id, { category_id: bulkMoveCategoryId === UNCATEGORIZED_CATEGORY_ID ? '' : bulkMoveCategoryId }, { silent: true })
        } catch (error) {
          failed.add(product.id)
          reasons.push((product.sku || product.name) + ' — ' + (error instanceof Error ? error.message : 'помилка запису'))
        }
      }
      const done = selectedProducts.length - failed.size
      if (done) toast.success((action === 'delete' ? 'Видалено товарів — ' : 'Переміщено товарів — ') + done)
      if (failed.size) toast.error('Не вдалося обробити товарів — ' + failed.size)
      if (previousFilterKeyRef.current === filterKey) {
        setSelectedIds(failed)
        setBulkErrors(reasons)
        if (!failed.size) setBulkMoveCategoryId('')
        loadedRangeRef.current = false
        await load()
      }
      await loadMeta()
    } finally {
      mutationPending.current = false
      setBulkMoving(false)
    }
  }

  function askBulkDelete() {
    setConfirmState({
      title: 'Видалити ' + selectedProducts.length + ' товарів',
      confirmLabel: 'Видалити',
      danger: true,
      message: 'Цю дію не можна скасувати.',
      onConfirm: () => runBulk('delete'),
    })
  }

  function askBulkMoveCategory() {
    if (moveQuery !== null || !canEditCatalog) return
    const targetName = bulkMoveCategoryId === UNCATEGORIZED_CATEGORY_ID
      ? 'Без категорії'
      : categories.find(category => category.id === bulkMoveCategoryId)?.name
    if (!targetName) {
      toast.warning('Виберіть актуальну категорію для переміщення')
      void loadMeta()
      return
    }
    setConfirmState({
      title: 'Перемістити товари',
      confirmLabel: 'Перемістити',
      danger: false,
      message: <>Перемістити в категорію <strong>{targetName}</strong>? Кількість товарів — <strong>{selectedProducts.length}</strong>.</>,
      onConfirm: () => runBulk('move'),
    })
  }
  const allSelected = areAllDisplayedProductsSelected(products, selectedIds)
  const bulkMenu = [
    ...(isDesktopRuntime() && ['owner', 'admin', 'manager'].includes(role)
      ? [{ label: 'Прайс для клієнта', onClick: () => setPriceLinkOpen(true) }] : []),
    ...(['owner', 'admin'].includes(role) && canEditCatalog
      ? [{ label: 'Знайти фото (ШІ)', onClick: () => setPhotoSearchOpen(true) }] : []),
    ...(isAdmin ? [{ label: 'Видалити', icon: <Trash2 size={15} className="text-red-600" />, onClick: askBulkDelete }] : []),
  ]
  const total       = result?.pagination.total ?? 0

  const activeFilters = activeProductFilterCount({ brandFilter, lowStock, stockFilter }) + Number(Boolean(categoryFilter))
  const emptyResult = (
    <>
      <p className="text-sm text-gray-500">Товарів не знайдено</p>
      {activeFilters > 0
        ? <p className="mt-1 text-sm font-medium text-amber-700">Увімкнено відборів: {activeFilters} — товар може бути прихований ними (категорія, бренд, залишок).</p>
        : search && <p className="mt-1 text-xs text-gray-500">Спробуйте інший запит</p>}
    </>
  )

  return (
    <Layout
      title={`Товари${total ? ` (${total})` : ''}`}
      actions={
        <div className="flex gap-1.5">
          {/* 29.11.2026 (огляд кнопок): імпорт і два експорти — рідкі дії, одна кнопка-меню замість трьох у шапці. */}
          <span className="hidden md:inline-flex">
            <MenuButton label="Файли" icon={<Upload size={13} />} data-products-files items={[
              { label: 'Імпорт', icon: <Upload size={14} />, onClick: () => setImportOpen(true) },
              // 03.12.2026: лише категорія з таблиці (розкладка Claude), без залишків і цін — CategoryMovesModal.tsx.
              ...(canEditCatalog && ['owner', 'admin'].includes(role) ? [{ label: 'Категорії з файлу', icon: <Upload size={14} />, onClick: () => setMovesOpen(true) }] : []),
              { label: 'Експорт усіх товарів (Excel)', icon: <Download size={14} />, onClick: handleExportExcel },
              { label: 'Експорт усіх товарів (CSV)', icon: <Download size={14} />, onClick: handleExportCsv },
            ]} />
          </span>
          {/* 09.12.2026 (слово власника «сверху убери кнопки довідник прихід фото ші, це непотрібно»): у шапці лише «Файли» й «Товар».
              «Довідники» — у «Налаштуваннях», прихід — «Поступлення товарів», «Фото ШІ» — «Сайт → Товари → Фото». */}
          <Button size="sm" icon={<Plus size={15} />} onClick={() => navigate('/products/new')} title="Створити одну картку товару">
            Товар
          </Button>
        </div>
      }
    >
      {(metaError || offlineCopy !== null) && <div role="status" className="mb-2 rounded-lg bg-amber-50 p-3 text-sm">
        {offlineCopy !== null && <>Немає зв’язку з касою. Локальна копія каталогу {offlineCopy ? new Date(offlineCopy).toLocaleString('uk-UA') : 'без дати'}. </>}
        {metaError && <>Не всі категорії та бренди завантажено. </>}
        <button type="button" className="underline" onClick={() => void loadMeta()}>Оновити довідники</button>
      </div>}
      {/* 17.12.2026: на телефоні кнопка категорій — першим чіпом у стрічці, а не окремим рядком над пошуком. */}
      {categories.length === 0 && <button type="button" className="mb-2 rounded-lg border px-3 py-2 text-sm md:hidden" aria-expanded={mobileFolders}
        onClick={() => setMobileFolders(open => !open)}>{mobileFolders ? 'Закрити категорії' : 'Керувати категоріями'}</button>}
      {/* Мобільні фільтр-чіпи (категорії) — тільки на телефоні */}
      {categories.length > 0 && (
        <div className="flex md:hidden gap-1.5 mb-3 overflow-x-auto pb-1">
          <button type="button" aria-expanded={mobileFolders} onClick={() => setMobileFolders(open => !open)}
            className="shrink-0 rounded-full border border-gray-300 bg-white px-3 py-1.5 text-xs font-medium text-gray-700">
            {mobileFolders ? 'Закрити категорії' : 'Керувати категоріями'}
          </button>
          <button
            onClick={() => { setCategoryFilter(''); setPage(1) }}
            className={`shrink-0 px-3 py-1.5 rounded-full text-xs font-medium transition-colors ${
              !categoryFilter ? 'bg-yellow-400 text-black' : 'bg-gray-100 text-gray-600'
            }`}
          >
            Всі
          </button>
          <button
            onClick={() => { setCategoryFilter(UNCATEGORIZED_CATEGORY_ID); setPage(1) }}
            className={`shrink-0 px-3 py-1.5 rounded-full text-xs font-medium transition-colors ${
              categoryFilter === UNCATEGORIZED_CATEGORY_ID ? 'bg-yellow-400 text-black' : 'bg-gray-100 text-gray-600'
            }`}
          >
            Без категорії
          </button>
          {categories.map((cat) => (
            <button key={cat.id}
              onClick={() => { setCategoryFilter(cat.id); setPage(1) }}
              className={`shrink-0 px-3 py-1.5 rounded-full text-xs font-medium transition-colors ${
                categoryFilter === cat.id ? 'bg-yellow-400 text-black' : 'bg-gray-100 text-gray-600'
              }`}
            >
              {cat.name}
            </button>
          ))}
        </div>
      )}

      <div className="flex flex-col md:flex-row gap-5 min-h-0">

        <div className={`${mobileFolders ? 'block' : 'hidden'} w-full md:w-auto md:block md:sticky md:top-16 self-start`}>
          <CategorySidebar
            categories={categories}
            activeCategory={categoryFilter}
            onCategory={(id) => { setCategoryFilter(id); setPage(1); setMobileFolders(false) }}
            onReload={() => { loadedRangeRef.current = false; void loadMeta(); void load() }}
            canEdit={canEditCatalog}
            canDelete={isAdmin}
          />
        </div>

        {/* ── Права частина: пошук + таблиця ── */}
        <div className="flex-1 min-w-0 flex flex-col gap-3">

          {/* Панель пошуку */}
          {/* 29.11.2026: на телефоні чотири відбори — два в рядку, а не кожен на всю ширину (займали пів екрана). */}
          {/* 24.12.2026: пошук — окремим рядком на всю ширину, відбори під ним: поруч із ними поле стискалось до кількох слів. */}
          <div className="grid grid-cols-2 gap-2 md:flex md:flex-wrap md:items-center [&_button]:whitespace-nowrap" data-products-filters>
            <div className="relative col-span-2 min-w-0 md:w-full">
              <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
              <input
                ref={searchInputRef} value={search} onChange={(e) => handleSearchChange(e.target.value)} data-scan-field
                onFocus={(e) => e.currentTarget.select()}
                aria-label="Пошук товару" title="oem: на початку — лише за номером OEM"
                placeholder="Назва, артикул, штрихкод або крос-номер"
                className="w-full pl-9 pr-20 py-2.5 border border-gray-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-yellow-400 focus:border-transparent bg-white"
              />
              <ClearFieldButton visible={search !== ''} onClear={() => handleSearchChange('')} size={16}
                className="absolute right-11 top-1/2 h-8 w-8 -translate-y-1/2 text-gray-500 hover:bg-gray-100 hover:text-gray-800" />
              <LiveCameraButton size={18} label="Сканувати штрихкод камерою"
                className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded-lg p-2 text-gray-500 hover:bg-gray-100 hover:text-gray-800" />
            </div>
            <PriceLinkModal open={priceLinkOpen} productIds={Array.from(selectedIds)} onClose={() => setPriceLinkOpen(false)} />
            {photoSearchOpen && (
              <ProductPhotoSearchModal open={photoSearchOpen}
                products={selectedProducts.map(product => ({ id: product.id, sku: product.sku, name: product.name, brand: product.brand?.name ?? null, photo_url: product.photo_url }))}
                onClose={() => setPhotoSearchOpen(false)}
                onSaved={() => { setPhotoSearchOpen(false); load() }} />
            )}
            {/* 09.12.2026 («Так, спрощуй»): на телефоні бренд і чотири відбори — під однією кнопкою «Відбори». */}
            <ProductFiltersToggle active={activeProductFilterCount({ brandFilter, lowStock, stockFilter })}>
            <select
              value={brandFilter}
              onChange={(e) => { setBrandFilter(e.target.value); setPage(1) }}
              aria-label="Фільтр за брендом"
              className="col-span-2 w-full md:w-auto px-3 py-2.5 border border-gray-200 rounded-xl text-sm bg-white focus:outline-none focus:ring-2 focus:ring-yellow-400 text-gray-700 cursor-pointer"
            >
              <option value="">Всі бренди</option>
              {brands.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
            <button onClick={() => { setLowStock(!lowStock); setPage(1) }}
              className={`w-full md:w-auto justify-center flex items-center gap-1.5 px-3 py-2.5 rounded-xl text-sm font-medium border transition-colors ${
                lowStock ? 'bg-orange-100 border-orange-300 text-orange-700' : 'bg-white border-gray-200 text-gray-600 hover:border-gray-300'
              }`}>
              <AlertTriangle size={14} /> Мало на складі
            </button>
            {/* 26.11.2026 (власник): «у товарах — які в наявності, теж такий відбір». */}
            <button onClick={() => { setStockFilter(stockFilter === 'in_stock' ? '' : 'in_stock'); setPage(1) }} data-stock-filter="in_stock"
              title="Лише товари, що є на складі (залишок більше нуля)"
              className={`w-full md:w-auto justify-center flex items-center gap-1.5 px-3 py-2.5 rounded-xl text-sm font-medium border transition-colors ${
                stockFilter === 'in_stock' ? 'bg-emerald-100 border-emerald-300 text-emerald-700' : 'bg-white border-gray-200 text-gray-600 hover:border-gray-300'
              }`}>
              ✓ В наявності
            </button>
            <button onClick={() => { setStockFilter(stockFilter === 'negative' ? '' : 'negative'); setPage(1) }}
              title="Товари, що пішли в мінус через продаж при нульовому залишку — вирівняйте ревізією"
              className={`w-full md:w-auto justify-center flex items-center gap-1.5 px-3 py-2.5 rounded-xl text-sm font-medium border transition-colors ${
                stockFilter === 'negative' ? 'bg-red-100 border-red-300 text-red-700' : 'bg-white border-gray-200 text-gray-600 hover:border-gray-300'
              }`}>
              − Мінуси
            </button>
            <button onClick={() => { setStockFilter(stockFilter === 'no_price' ? '' : 'no_price'); setPage(1) }}
              title="Товари з ціною продажу 0 грн (ціну не розпізнано при імпорті) — впишіть ціну"
              className={`w-full md:w-auto justify-center flex items-center gap-1.5 px-3 py-2.5 rounded-xl text-sm font-medium border transition-colors ${
                stockFilter === 'no_price' ? 'bg-amber-100 border-amber-300 text-amber-700' : 'bg-white border-gray-200 text-gray-600 hover:border-gray-300'
              }`}>
              ₴0 Без ціни
            </button>
            </ProductFiltersToggle>
          </div>

          {/* Bulk toolbar */}
          {bulkErrors.length > 0 && <div role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-900">
            <strong>Не оброблено — {bulkErrors.length}. Перевірте позначені картки й повторіть дію.</strong>
            <ul className="max-h-32 overflow-auto">{bulkErrors.map((reason, i) => <li key={i}>{reason}</li>)}</ul>
            <button type="button" className="underline" onClick={() => setBulkErrors([])}>Закрити</button>
          </div>}
          {/* Список */}
          <div className="bg-white rounded-xl border border-gray-200 overflow-hidden shadow-sm">
            {!desktopLayout && <div className="divide-y divide-gray-100">
              {loading && products.length === 0 ? (
                Array.from({ length: 6 }).map((_, i) => (
                  <div key={i} className="p-3 animate-pulse">
                    <div className="h-4 bg-gray-100 rounded w-3/4 mb-3" />
                    <div className="h-3 bg-gray-100 rounded w-1/2 mb-2" />
                    <div className="h-10 bg-gray-100 rounded" />
                  </div>
                ))
              ) : products.length === 0 ? (
                <div className="text-center py-12">
                  <Package size={36} className="mx-auto text-gray-200 mb-3" />
                  {emptyResult}
                </div>
              ) : catalogChunks(products).map((chunk) => <CatalogChunk key={chunk[0].id}>{() => chunk.map((p) => {
                const stock = stockStatus(p)
                const barcodes = [...new Set([
                  p.barcode,
                  ...(Array.isArray(p.additional_barcodes) ? p.additional_barcodes : []),
                ].filter((value): value is string => Boolean(value)))]
                return (
                  <div key={p.id} className={`p-3 ${selectedIds.has(p.id) ? 'bg-yellow-50/60' : 'bg-white'} ${p.is_active === false ? 'opacity-60' : ''}`}>
                    <div className="flex items-start gap-3">
                      <input type="checkbox" checked={selectedIds.has(p.id)} onChange={() => toggleSelect(p.id)}
                        aria-label={`Обрати товар ${p.name}`}
                        className="mt-1 accent-yellow-500 shrink-0" />
                      {p.photo_url ? (
                        <img src={p.photo_url} alt="" className="w-12 h-12 object-cover rounded-lg border border-gray-200 shrink-0" />
                      ) : (
                        <div className="w-12 h-12 bg-gray-100 rounded-lg shrink-0 flex items-center justify-center text-gray-300">
                          <Package size={18} />
                        </div>
                      )}
                      <div className="min-w-0 flex-1">
                        <button onClick={() => open(`/products/${p.id}`)}
                          className="block w-full text-left text-[15px] font-semibold leading-snug text-gray-900 break-words hover:text-yellow-700">
                          {p.name}
                        </button>
                        <div className="mt-1 flex flex-wrap items-center gap-1.5">
                          {visibleSku(p.sku) && <CopyValue value={visibleSku(p.sku)} label="Артикул" className="bg-gray-100 font-mono text-xs text-gray-700" />}
                          {/* 09.12.2026 («Так, спрощуй»): на телефоні число кросів — лише коли вони є (червоне «0» на кожній картці заважало). */}
                          {(p.cross_numbers_count ?? 0) > 0 && <CrossNumberBadge count={p.cross_numbers_count} onEdit={() => open(`/products/${p.id}`)} />}
                          <AnalogsButton productId={p.id} name={p.name} sku={p.sku} />
                          {p.category && <span className="text-[11px] text-gray-400">{p.category.name}</span>}
                          {p.brand?.name && <span className="text-[11px] text-gray-400">{p.brand.name}</span>}
                        </div>
                      </div>
                    </div>

                    <div className="mt-3 grid grid-cols-2 gap-2 text-sm">
                      <div className="rounded-lg bg-gray-50 border border-gray-100 px-2.5 py-2">
                        <p className="text-[10px] uppercase font-semibold text-gray-400 mb-0.5">Ціна</p>
                        <p className="font-bold text-gray-900 nums-tabular">{kopecksToHryvnia(p.retail_price)} ₴</p>
                      </div>
                      <div className="rounded-lg bg-gray-50 border border-gray-100 px-2.5 py-2 text-right">
                        <p className="text-[10px] uppercase font-semibold text-gray-400 mb-0.5">Залишок</p>
                        <p className={stock === 'out' ? 'text-red-500 font-bold nums-tabular' : stock === 'low' ? 'text-orange-600 font-bold nums-tabular' : 'text-gray-900 font-bold nums-tabular'}>
                          {availableStock(p)} {p.unit}
                        </p>
                        {p.qty_reserved !== undefined && p.qty_reserved > 0 && (
                          <p className="text-[10px] text-gray-400 mt-0.5">резерв: {p.qty_reserved}</p>
                        )}
                      </div>
                    </div>

                    <div className="mt-2 flex flex-wrap items-center gap-1.5">
                      {barcodes.length > 0 ? barcodes.slice(0, 2).map((barcode) => (
                        <button key={barcode} type="button" onClick={() => copyBarcode(barcode)}
                          className="min-w-0 inline-flex max-w-full items-center gap-1 rounded-md border border-gray-200 bg-white px-2 py-1 font-mono text-[11px] font-semibold text-gray-600">
                          <span className="truncate">{barcode}</span>
                          <Copy size={10} className="shrink-0 opacity-40" />
                        </button>
                      )) : <span className="text-xs text-gray-300">Штрихкоду немає</span>}
                      {p.storage_bin && <span className="text-[11px] text-gray-500 bg-gray-50 border border-gray-100 rounded-md px-2 py-1">{p.storage_bin}</span>}
                      {/* 09.12.2026 («Так, спрощуй»): «Є» повторював залишок — лишились тільки «Мало» й «Нема». */}
                      {stock !== 'ok' && <Badge color={STATUS_COLOR[stock]}>{STATUS_LABEL[stock]}</Badge>}
                    </div>
                    {/* 09.12.2026 («Так, спрощуй»): без жовтої «Картка товару» й кошика — картку відкриває натиск на назву,
                        видалення є в самій картці (ProductDetailPage). */}
                  </div>
                )
              })}</CatalogChunk>)}
            </div>}

            {desktopLayout && <div className="overflow-x-auto">
              <table className="w-full">
                <thead className="sticky top-0 z-20 bg-gray-50 border-b border-gray-200">
                  <tr>
                    <th className="px-3 py-3 w-10">
                      <input type="checkbox" checked={allSelected} onChange={toggleSelectAll}
                        aria-label="Обрати всі товари"
                        className="accent-yellow-500 cursor-pointer" />
                    </th>
                    <SortTh field="sku"          label="Артикул"  className="hidden w-32 xl:table-cell"         sort={sort} onSort={toggleSort} />
                    <th className="hidden w-40 px-3 py-3 text-left text-xs font-bold uppercase tracking-wide text-gray-500 2xl:table-cell">Штрихкод</th>
                    <SortTh field="name"         label="Назва"                             sort={sort} onSort={toggleSort} />
                    {/* 17.12.2026: ціна й залишок одразу після назви — на екрані 1366–1440 px їх видно без прокрутки вбік. */}
                    <SortTh field="retail_price" label="Ціна"    className="w-28 text-right max-xl:w-20 max-xl:px-1.5" sort={sort} onSort={toggleSort} />
                    <SortTh field="qty_on_hand"  label="Залишок" className="w-28 text-right max-xl:w-20 max-xl:px-1.5" sort={sort} onSort={toggleSort} />
                    <th className="w-16 px-1 py-3 text-center text-[10px] font-semibold text-gray-500" title="Заповнення аналогів: кількість записаних крос-номерів">Кроси</th>
                    <SortTh field="brand"        label="Бренд"    className="hidden w-32 2xl:table-cell"         sort={sort} onSort={toggleSort} />
                    <th className="px-1.5 py-3 text-left text-xs font-bold text-gray-500 uppercase tracking-wide w-24">Комірка</th>
                    <th className="hidden px-3 py-3 w-20 text-center text-xs font-bold text-gray-500 uppercase tracking-wide 2xl:table-cell">Статус</th>
                    {/* 17.12.2026: «Ред.» закріплена праворуч лише на широких екранах — на 1366–1440 px вона закривала залишок. */}
                    <th className="px-1.5 py-3 w-24 bg-gray-50 2xl:sticky 2xl:right-0 2xl:z-20" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-50">
                  {loading && products.length === 0 ? (
                    Array.from({ length: 8 }).map((_, i) => (
                      <tr key={i} className="animate-pulse">
                        <td colSpan={11} className="px-3 py-3">
                          <div className="h-4 bg-gray-100 rounded w-full" />
                        </td>
                      </tr>
                    ))
                  ) : products.length === 0 ? (
                    <tr>
                      <td colSpan={11} className="text-center py-16">
                        <Package size={40} className="mx-auto text-gray-200 mb-3" />
                        {emptyResult}
                      </td>
                    </tr>
                  ) : null}
                </tbody>
                {catalogChunks(products).map((chunk) => <CatalogChunk table key={chunk[0].id}>{() => chunk.map((p) => {
                    const stock = stockStatus(p)
                    const barcodes = [...new Set([
                      p.barcode,
                      ...(Array.isArray(p.additional_barcodes) ? p.additional_barcodes : []),
                    ].filter((value): value is string => Boolean(value)))]
                    return (
                      <tr key={p.id}
                        className={`group hover:bg-gray-50 transition-colors ${selectedIds.has(p.id) ? 'bg-yellow-50/60' : ''} ${p.is_active === false ? 'opacity-50' : ''}`}>
                        <td className="px-3 py-3 text-center">
                          <input type="checkbox" checked={selectedIds.has(p.id)} onChange={() => toggleSelect(p.id)}
                            aria-label={`Обрати товар ${p.name}`}
                            className="accent-yellow-500 cursor-pointer" />
                        </td>
                        <td className="hidden px-3 py-3 xl:table-cell">
                          {visibleSku(p.sku)
                            ? <CopyValue value={visibleSku(p.sku)} label="Артикул" className="!min-h-7 max-w-40 bg-gray-100 font-mono text-xs text-gray-600"><span className="min-w-0 [overflow-wrap:anywhere]">{visibleSku(p.sku)}</span></CopyValue>
                            : <span className="text-xs text-gray-300">—</span>}
                        </td>
                        <td className="hidden px-3 py-3 2xl:table-cell">
                          {barcodes.length > 0 ? (
                            <div className="flex max-w-44 flex-wrap gap-1">
                              {barcodes.slice(0, 2).map((barcode) => (
                                <button
                                  key={barcode}
                                  type="button"
                                  onClick={() => copyBarcode(barcode)}
                                  title="Клік — копіювати штрихкод"
                                  className="inline-flex max-w-40 items-center gap-1.5 rounded-lg border border-gray-200 bg-gray-50 px-2 py-1 font-mono text-xs font-semibold text-gray-700 hover:border-yellow-300 hover:bg-yellow-50"
                                >
                                  <span className="truncate">{barcode}</span>
                                  <Copy size={11} className="shrink-0 opacity-40" />
                                </button>
                              ))}
                              {barcodes.length > 2 && (
                                <span className="px-1 text-[10px] text-gray-400">+{barcodes.length - 2}</span>
                              )}
                            </div>
                          ) : (
                            <span className="text-xs text-gray-300">—</span>
                          )}
                        </td>
                        <td className="px-3 py-3 max-xl:px-1.5">
                          <div className="flex min-w-36 items-center gap-2">
                            {p.photo_url ? (
                              <img src={p.photo_url} alt=""
                                className="w-9 h-9 object-cover rounded-lg border border-gray-200 shrink-0" />
                            ) : (
                              <div className="w-9 h-9 bg-gray-100 rounded-lg shrink-0 flex items-center justify-center text-gray-300">
                                <Package size={16} />
                              </div>
                            )}
                            <div>
                              <button onClick={() => open(`/products/${p.id}`)}
                                className="font-medium text-gray-900 hover:text-yellow-700 text-left transition-colors text-sm leading-snug">
                                {p.name}
                              </button>
                              <p className="mt-0.5 text-xs text-gray-500">{p.category?.name}<span className="2xl:hidden">{p.category && p.brand ? ' · ' : ''}{p.brand?.name}</span></p>
                              {visibleSku(p.sku) && <CopyValue value={visibleSku(p.sku)} label="Артикул" className="!min-h-6 font-mono text-xs text-gray-600 xl:hidden">{visibleSku(p.sku)}</CopyValue>}
                              {/* До 1536 px окремих колонок «Штрихкод», «Бренд» і «Статус» немає — ціна, залишок і комірка мають вміститись. */}
                              {barcodes[0] && <button type="button" onClick={() => copyBarcode(barcodes[0])} title="Клік — копіювати штрихкод"
                                className="inline-flex items-center gap-1 rounded font-mono text-xs text-gray-500 hover:bg-yellow-50 2xl:hidden">{barcodes[0]}<Copy size={10} className="shrink-0 opacity-40" /></button>}
                            </div>
                          </div>
                        </td>
                        <td className="whitespace-nowrap px-3 py-3 max-xl:px-1.5 text-right font-bold text-sm text-gray-800 nums-tabular">
                          {editPriceId === p.id ? (
                            <input
                              type="text" inputMode="decimal" autoFocus
                              aria-label={`Ціна: ${p.name}`}
                              value={priceDraft}
                              disabled={savingPrice}
                              onChange={(e) => setPriceDraft(e.target.value)}
                              onBlur={() => saveEditPrice(p)}
                              onKeyDown={(e) => { if (e.key === 'Enter') saveEditPrice(p); if (e.key === 'Escape') setEditPriceId(null) }}
                              className="w-24 border border-yellow-400 rounded px-1.5 py-0.5 text-right text-sm focus:outline-none focus:ring-2 focus:ring-yellow-400"
                            />
                          ) : (
                            <button disabled={!canQuickEdit} onClick={() => startEditPrice(p)} title={canQuickEdit ? 'Клік — змінити ціну' : 'Ціна'}
                              className="hover:bg-yellow-50 rounded px-1.5 py-0.5 transition-colors cursor-text">
                              {kopecksToHryvnia(p.retail_price)} ₴
                            </button>
                          )}
                        </td>
                        <td className="px-3 py-3 max-xl:px-1.5 text-right text-sm nums-tabular">
                          <div className="flex flex-col items-end">
                            <div className="flex items-center gap-1">
                              {stock === 'low' && <AlertTriangle size={12} className="text-orange-500 shrink-0" />}
                              <span className={stock === 'out' ? 'text-red-500 font-semibold' : stock === 'low' ? 'text-orange-600 font-semibold' : 'text-gray-700 font-medium'}>
                                {availableStock(p)} {p.unit}
                              </span>
                            </div>
                            {p.qty_reserved !== undefined && p.qty_reserved > 0 && (
                              <span className="text-xs text-gray-600 font-normal mt-0.5" title={`Фізично на складі: ${p.qty_on_hand} ${p.unit}`}>
                                Резерв {p.qty_reserved} · на полиці {p.qty_on_hand}
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="px-1 py-3 text-center">{(p.cross_numbers_count ?? 0) > 0 && <CrossNumberBadge count={p.cross_numbers_count} onEdit={() => open(`/products/${p.id}`)} />}<AnalogsButton productId={p.id} name={p.name} sku={p.sku} /></td>
                        <td className="hidden px-3 py-3 text-sm text-gray-500 2xl:table-cell">{p.brand?.name ?? '—'}</td>
                        <td className="px-1.5 py-3">
                          {editBinId === p.id ? (
                            <input
                              type="text" autoFocus
                              aria-label={`Комірка: ${p.name}`}
                              value={binDraft}
                              disabled={savingBin}
                              onChange={(e) => setBinDraft(e.target.value)}
                              onBlur={() => saveEditBin(p)}
                              onKeyDown={(e) => { if (e.key === 'Enter') saveEditBin(p); if (e.key === 'Escape') setEditBinId(null) }}
                              placeholder="A-12"
                              className="w-20 border border-yellow-400 rounded px-1.5 py-0.5 text-xs font-mono focus:outline-none focus:ring-2 focus:ring-yellow-400"
                            />
                          ) : (
                            <button disabled={!canQuickEdit} onClick={() => { setEditBinId(p.id); setBinDraft(p.storage_bin ?? '') }} title={canQuickEdit ? 'Клік — змінити комірку' : 'Комірка'}
                              className="hover:bg-yellow-50 rounded transition-colors cursor-text">
                              {p.storage_bin
                                ? <span className="inline-block max-w-28 truncate align-middle text-sm text-gray-700 font-mono bg-gray-50 px-1.5 py-0.5 rounded border border-gray-200" title={p.storage_bin}>{p.storage_bin}</span>
                                : <span className="whitespace-nowrap text-gray-300 text-xs px-1 py-0.5">+ комірка</span>}
                            </button>
                          )}
                        </td>
                        <td className="hidden px-3 py-3 text-center 2xl:table-cell">
                          <Badge color={STATUS_COLOR[stock]}>{STATUS_LABEL[stock]}</Badge>
                        </td>
                        <td className="px-1.5 py-3 bg-white group-hover:bg-gray-50 border-l border-gray-100 2xl:sticky 2xl:right-0 2xl:z-10">
                          <div className="flex items-center justify-end whitespace-nowrap">
                            {isAdmin ? (
                              <SplitButton
                                size="sm"
                                primaryLabel="Ред."
                                onPrimary={() => open(`/products/${p.id}`)}
                                actions={[

                                  { label: 'Дублювати', icon: <Copy size={14} />, onClick: () => navigate(`/products/new?clone=${p.id}`) },
                                  { label: 'Злити дублі', icon: <GitMerge size={14} />, onClick: () => setMergeProduct(p) },
                                  { label: 'Видалити', icon: <Trash2 size={14} />, danger: true, onClick: () => askDelete(p) },
                                ]}
                              />
                            ) : (
                              <button onClick={() => open(`/products/${p.id}`)}
                                className="text-xs px-2 py-1 rounded-lg bg-blue-50 text-blue-600 hover:bg-blue-100 transition-colors font-medium">Картка</button>
                            )}
                          </div>
                        </td>
                      </tr>
                    )
                  })}</CatalogChunk>)}
              </table>
            </div>}

            {/* Нескінченний скрол: сентинел + лічильник */}
            <div ref={loadMoreRef} />
            {loadFailed && (
              <div className="px-4 py-3 text-center">
                <Button variant="secondary" onClick={() => void load()}>Повторити завантаження</Button>
              </div>
            )}
            {totalCount > 0 && (
              <div className="border-t border-gray-100 px-4 py-3 text-center text-sm text-gray-500 bg-gray-50">
                {hasMore
                  ? (loading ? 'Завантаження...' : `Показано ${accumulated.length} з ${totalCount} — прокрутіть, щоб більше`)
                  : `Показано всі ${totalCount}`}
              </div>
            )}
          </div>

          {/* 24.12.2026: панель вибраних — знизу екрана. Над списком вона зсувала рядки, і друга галочка потрапляла не в той товар. */}
          {selectedIds.size > 0 && (
            <div data-products-selected className="sticky bottom-0 z-30 flex flex-col gap-2 rounded-xl border border-yellow-200 bg-yellow-50 px-4 py-2 shadow-lg lg:flex-row lg:items-center lg:justify-between">
              <span className="shrink-0 text-sm font-medium text-yellow-800">Вибрано · {selectedIds.size}</span>
              <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:justify-end">
                {canEditCatalog && <div className="flex min-w-0 items-center gap-1.5 rounded-lg border border-yellow-200 bg-white px-2 py-1">
                  <div className="relative z-30 min-w-0 flex-1 sm:w-60">
                    <ProductReferenceField label="Категорія призначення" emptyLabel="Без категорії"
                      options={categories} value={bulkMoveCategoryId} onChange={setBulkMoveCategoryId}
                      draft={moveQuery} onDraft={setMoveQuery} disabled={bulkMoving || !canEditCatalog}
                      moveEmptyId={UNCATEGORIZED_CATEGORY_ID} />
                  </div>
                  <button
                    type="button"
                    disabled={!bulkMoveCategoryId || moveQuery !== null || bulkMoving || !canEditCatalog}
                    onClick={askBulkMoveCategory}
                    className="rounded-lg bg-yellow-400 px-3 py-2 text-sm font-bold text-black hover:bg-yellow-300 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {bulkMoving ? 'Обробка…' : 'Перемістити ' + selectedIds.size}
                  </button>
                </div>}
                <div className="flex flex-wrap items-center gap-2">
                  {canEditCatalog && <Button size="sm" disabled={bulkMoving} onClick={() => setBulkOpen(true)}>Редагувати</Button>}
                  <Button size="sm" variant="secondary" className="hidden sm:inline-flex" disabled={bulkMoving} onClick={() => setBulkPrintOpen(true)}>Друк етикеток</Button>
                  {!bulkMoving && bulkMenu.length > 0 && <MenuButton label="Ще" className="!text-sm" items={bulkMenu} />}
                  <Button size="sm" variant="secondary" disabled={bulkMoving} onClick={clearSelection}>Зняти вибір</Button>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Модалки */}
      {mergeProduct && (
        <MergeModal product={mergeProduct} onClose={() => setMergeProduct(null)}
          onMerged={() => { setMergeProduct(null); load() }} />
      )}
      {movesOpen && <CategoryMovesModal onClose={() => setMovesOpen(false)} onDone={() => { setMovesOpen(false); load() }} />}
      {importOpen && (
        <ImportModal onClose={() => setImportOpen(false)} onImported={() => { setImportOpen(false); load() }} />
      )}
      {bulkOpen && (
        <BulkEditModal open={bulkOpen} productIds={Array.from(selectedIds)}
          onClose={() => setBulkOpen(false)}
          onUpdated={() => { setBulkOpen(false); setSelectedIds(new Set()); load() }} />
      )}
      {bulkPrintOpen && (
        <Modal
          open={bulkPrintOpen}
          onClose={() => setBulkPrintOpen(false)}
          title="Друк етикеток для вибраних товарів"
          size="md"
        >
          <div className="space-y-4">
            <p className="text-sm text-gray-500">
              Вкажіть кількість копій етикеток для кожного обраного товару. Якщо вказати 0, етикетка для цього товару не друкуватиметься.
            </p>
            <div className="border border-gray-200 rounded-xl overflow-x-auto max-h-96 overflow-y-auto">
              <table className="w-full text-sm">
                <thead className="bg-gray-50 border-b border-gray-200">
                  <tr>
                    <th className="px-4 py-2 text-left text-xs text-gray-500 font-medium">Товар</th>
                    <th className="px-3 py-2 text-center text-xs text-gray-500 font-medium w-24">Кількість</th>
                    <th className="px-4 py-2 text-right text-xs text-gray-500 font-medium w-28">Ціна</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {selectedProducts.map((p) => (
                    <tr key={p.id}>
                      <td className="px-4 py-2">
                        <p className="font-medium text-gray-900 text-sm">{p.name}</p>
                        <p className="text-xs text-gray-400">{visibleSku(p.sku)}</p>
                      </td>
                      <td className="px-3 py-2">
                        <CountInput label={'Копій: ' + p.name} value={bulkQtys[p.id] ?? 0}
                          onChange={(val) => setBulkQtys((prev) => ({ ...prev, [p.id]: val }))}
                          className="w-full text-center border border-gray-300 rounded-lg px-2 py-1 text-sm focus:outline-none focus:ring-2 focus:ring-yellow-300"
                        />
                      </td>
                      <td className="px-4 py-2 text-right font-medium text-gray-700">
                        {kopecksToHryvnia(p.retail_price)} ₴
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="flex flex-col sm:flex-row gap-2 sm:gap-3 sm:justify-end pt-2 border-t border-gray-100">
              <Button variant="secondary" onClick={() => setBulkPrintOpen(false)} className="w-full sm:w-auto">Скасувати</Button>
              <Button
                className="w-full sm:w-auto"
                disabled={Object.values(bulkQtys).reduce((sum, q) => sum + q, 0) === 0}
                onClick={async () => {
                  try {
                    const settings = await loadProductLabelSettings()
                    const items = selectedProducts.flatMap((p) => {
                      const qty = bulkQtys[p.id] ?? 0
                      return Array(qty).fill(p)
                    })
                    if (!confirmLabelPrices(settings, items)) return
                    await printLabels(settings as any, items, false)
                    setBulkPrintOpen(false)
                    setSelectedIds(new Set())
                  } catch (error) {
                    toast.error(error instanceof Error ? error.message : 'Не вдалося надрукувати етикетки')
                  }
                }}
              >
                Друкувати ({Object.values(bulkQtys).reduce((sum, q) => sum + q, 0)} шт)
              </Button>
            </div>
          </div>
        </Modal>
      )}

      <ConfirmDialog
        open={confirmState !== null}
        onClose={() => setConfirmState(null)}
        onConfirm={() => confirmState?.onConfirm() ?? Promise.resolve()}
        title={confirmState?.title ?? ''}
        message={confirmState?.message}
        confirmLabel={confirmState?.confirmLabel ?? 'Підтвердити'}
        danger={confirmState?.danger === true}
      />

    </Layout>
  )
}

