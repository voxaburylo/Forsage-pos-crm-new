import { useState, useEffect } from 'react'
import { useUnsavedChanges } from '@/hooks/useUnsavedChanges'
import { Save, Store, MapPin, Percent, RotateCcw, CreditCard, Ban, Plus, Trash2, ArrowUp, ArrowDown, Pencil, X, Zap, Users, Printer, Sparkles, Database, Bell, Package } from 'lucide-react'
import { adminApi } from '@/features/admin/adminApi'
import type { ShopSettings, QuickItemConfig, QuickChildItem } from '@/features/admin/adminApi'
import { aiApi, AI_MODEL_LABELS } from '@/features/ai/aiApi'
import type { AiStatus, AiModel } from '@/features/ai/aiApi'
import { AiRulesCard } from '@/features/ai/AiRulesCard'
import { AiProviderSettings } from '@/features/ai/AiProviderSettings'
import { retailFromLocalGrid } from '@/features/suppliers/invoiceFormModel'
import { QuickCategoryPicker } from './QuickCategoryPicker'
import { DEFAULT_QUICK_ITEMS } from '@/features/pos/FavoritesPanel'
import { Layout } from '@/components/Layout'
import { Button, Card, Input, Modal } from '@/components/ui'
import { toast } from '@/components/ui/Toast'
import { formatMoney } from '@/lib/utils'
import { desktopBridge, isDesktopRuntime, type DesktopRuntimeInfo } from '@/lib/desktopBridge'
import { useAuthStore } from '@/stores/authStore'
import { BackupSettingsCard } from './BackupSettingsCard'
import { CloudRestoreCard } from './CloudRestoreCard'
import { ExternalBackupCard } from './ExternalBackupCard'
import { BuildInfoSummary } from './BuildInfoSummary'
import { ProblemLogCard } from './ProblemLogCard'
import { ServerCopyStatusCard } from './ServerCopyStatusCard'
import { FiscalSettingsCard } from './FiscalSettingsCard'
import { LanSettingsCard } from './LanSettingsCard'
import { LiteModeCard } from './LiteModeCard'
import { OutboxJournalCard } from './OutboxJournalCard'
import { LabelPrinterCard } from './LabelPrinterCard'
import { SettingsLinksCard } from './SettingsLinksCard'
import { CatalogDictionaries } from '@/features/admin/AdminPage'
import { SettingsFormOnly, SettingsRareToggle, SettingsSection, SettingsTabsProvider, visibleSettingsTabs } from './SettingsTabs'
import { SettingsBody, SettingsNav } from './SettingsNav'
import { SupplierApiCard } from './SupplierApiCard'
import { MainPcSupplierAccess } from './MainPcSupplierAccess'
import { PhotoAiSettingsCard } from '@/features/photoAi/PhotoAiSettingsCard'
import { SiteSettingsTab } from '@/features/site/SiteSimpleTabs'
import { SiteAccessTab } from '@/features/site/siteAccess'
import { liteModeKeptManually } from '@/lib/liteMode'
import { OwnerBotConnect } from './OwnerBotConnect'
import { LanUpdateStatus } from './LanUpdateStatus'

import { loadReceiptPrinterSettings, saveReceiptPrinterSettings } from '@/features/pos/receiptPrinterSettings'
import { loadSellerRequisites, type SellerRequisites } from '@/features/orders/orderDocuments'
import { refreshSellerRequisites, saveSharedSellerRequisites } from '@/features/orders/sellerRequisitesShared'

// ─── Color picker ────────────────────────────────────────────────
const COLOR_OPTIONS = [
  '#2C2C2C','#7C2D12','#065F46','#075985','#6B21A8',
  '#9F1239','#854D0E','#1E3A5F','#312E81','#064E3B',
]

export default function SettingsPage() {
  const currentRole = useAuthStore((state) => String(state.session?.user?.app_metadata?.role ?? ''))
  const offlineMode = useAuthStore((state) => state.offlineMode)
  const [form, setForm]     = useState<Partial<ShopSettings>>({})
  const [settingsSnapshot, setSettingsSnapshot] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [settingsError, setSettingsError] = useState('')
  const [settingsRevision, setSettingsRevision] = useState(0)
  const [saving, setSaving]   = useState(false)
  const [desktopRuntime, setDesktopRuntime] = useState<DesktopRuntimeInfo | null>(null)

  // Принтер чеків цієї станції (desktop): список системних принтерів + вибір.
  const [desktopPrinters, setDesktopPrinters] = useState<Array<{ name: string; displayName: string }>>([])
  const [receiptPrinter, setReceiptPrinter] = useState(() => loadReceiptPrinterSettings().printerName)

  useEffect(() => {
    const desktopPrint = desktopBridge()?.print
    if (typeof desktopPrint?.listPrinters !== 'function') return
    desktopPrint.listPrinters().then(setDesktopPrinters).catch(() => setDesktopPrinters([]))
  }, [])

  // Реквізити продавця для документів (рахунок-фактура / видаткова накладна).
  // 28.11.2026: на касі — у базі головного ПК (бачать усі ПК), у вебі — на цьому пристрої (sellerRequisitesShared.ts).
  const [seller, setSeller] = useState<SellerRequisites>(() => loadSellerRequisites())
  const [sellerSnapshot, setSellerSnapshot] = useState(() => JSON.stringify(seller))
  const [sellerSaving, setSellerSaving] = useState(false)
  function setSellerField<K extends keyof SellerRequisites>(key: K, value: string) {
    setSeller((prev) => ({ ...prev, [key]: value }))
  }
  useEffect(() => {
    let alive = true
    const initial = JSON.stringify(loadSellerRequisites())
    void refreshSellerRequisites().then(shared => {
      if (!alive) return
      // Не перетираємо те, що людина вже почала вводити.
      setSeller(current => JSON.stringify(current) === initial ? shared : current)
      setSellerSnapshot(previous => previous === initial ? JSON.stringify(shared) : previous)
    })
    return () => { alive = false }
  }, [])
  async function handleSaveSeller() {
    setSellerSaving(true)
    try {
      const { shared } = await saveSharedSellerRequisites(seller)
      setSellerSnapshot(JSON.stringify(seller))
      toast.success(shared ? 'Реквізити продавця збережено для всіх ПК каси' : 'Реквізити продавця збережено на цьому пристрої')
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Не вдалося зберегти реквізити')
    } finally {
      setSellerSaving(false)
    }
  }

  // Local state for new markup rule
  const [newMin, setNewMin] = useState('')
  const [newMax, setNewMax] = useState('')
  const [newPct, setNewPct] = useState('')
  const [isInfinity, setIsInfinity] = useState(false)
  const [previewBuy, setPreviewBuy] = useState('')
  const [settingsConflict, setSettingsConflict] = useState(false)
  const previewPrice = retailFromLocalGrid(Math.round(Number(previewBuy.replace(',', '.')) * 100), form)

  // Quick item edit modal
  
  // ─── Помічник АІ (Claude) ──────────────────────────────────────
  const [aiStatus, setAiStatus] = useState<AiStatus | null>(null)
  const [aiKey, setAiKey]       = useState('')          // порожньо = не змінювати
  const [aiModel, setAiModel]   = useState<AiModel>('claude-sonnet-5-5')
  const [aiEnabled, setAiEnabled] = useState(false)
  const [aiSaving, setAiSaving]   = useState(false)
  const [aiTesting, setAiTesting] = useState(false)

  useEffect(() => {
    if (offlineMode) { setAiStatus(null); return }
    aiApi.status()
      .then(({ data }) => { setAiStatus(data); setAiModel(data.model); setAiEnabled(data.enabled) })
      .catch(() => {})
  }, [offlineMode])

  useEffect(() => {
    const desktop = desktopBridge()
    if (!desktop) return
    desktop.getRuntimeInfo().then(setDesktopRuntime).catch(() => {})
  }, [])

  async function saveAiConfig() {
    setAiSaving(true)
    try {
      const { data } = await aiApi.saveConfig({
        model: aiModel,
        enabled: aiEnabled,
        ...(aiKey.trim() ? { api_key: aiKey.trim() } : {}),
      })
      setAiStatus((s) => s ? { ...s, ...data } : { ...data, usage: { month: '', requests: 0, total_tokens: 0, cost_usd: 0 } })
      setAiKey('')
      toast.success('Налаштування AI збережено')
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Помилка')
    } finally {
      setAiSaving(false)
    }
  }

  async function testAiKey() {
    setAiTesting(true)
    try {
      // якщо ключ ще не збережено, але введено — перевіримо введений
      await aiApi.test(aiKey.trim() ? { api_key: aiKey.trim(), model: aiModel } : { model: aiModel })
      toast.success('Звʼязок з Claude працює ✓')
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Ключ не працює')
    } finally {
      setAiTesting(false)
    }
  }

  const [editIdx, setEditIdx]             = useState<number | null>(null)
  const [galleryPreview, setGalleryPreview] = useState<Array<{ name: string; sku: string; retail_price: number }> | null>(null)
  const [previewLoading, setPreviewLoading] = useState(false)
  const [galleryQuery, setGalleryQuery] = useState('')
  const [editItem, setEditItem]           = useState<QuickItemConfig | null>(null)
  const [addChildOpen, setAddChildOpen]   = useState(false)
  const [childLabel, setChildLabel]       = useState('')
  const [childSku, setChildSku]           = useState('')
  useUnsavedChanges(Boolean((settingsSnapshot !== null && JSON.stringify(form) !== settingsSnapshot)
    || JSON.stringify(seller) !== sellerSnapshot || aiKey || aiModel !== (aiStatus?.model ?? 'claude-sonnet-5-5')
    || aiEnabled !== (aiStatus?.enabled ?? false) || newMin || newMax || newPct
    || childLabel || childSku
    || (editItem && JSON.stringify(editItem) !== JSON.stringify((form.pos_quick_items ?? DEFAULT_QUICK_ITEMS)[editIdx ?? -1]))),
  saving || sellerSaving || aiSaving)

  useEffect(() => {
    let active = true
    setLoading(true)
    setSettingsError('')
    setGalleryPreview(null)
    adminApi.getSettings()
      .then(({ data }) => {
        if (!active) return
        setForm(data)
        setSettingsSnapshot(JSON.stringify(data))
        localStorage.setItem('forsage_receipt_width_mm', String(data.receipt_width_mm ?? 58))
      })
      .catch(() => { if (active) setSettingsError('Налаштування не завантажено. Збереження вимкнене, щоб не замінити їх початковими значеннями.') })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [settingsRevision])

  function set<K extends keyof ShopSettings>(key: K, value: ShopSettings[K]) {
    setForm((f) => ({ ...f, [key]: value }))
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (loading || saving || settingsError) return
    setSaving(true)
    try {
      const fields = {
        shop_name:          form.shop_name,
        shop_address:       form.shop_address,
        phone:              form.phone,
        max_discount_pct:   form.max_discount_pct,
        allow_negative_qty: form.allow_negative_qty,
        return_days:        form.return_days,
        default_debt_limit_kopecks: form.default_debt_limit_kopecks,
        markup_rules:       form.markup_rules,
        price_rounding_enabled: form.price_rounding_enabled ?? false,
        price_rounding_step:    form.price_rounding_step ?? 100,
        price_rounding_dir:     form.price_rounding_dir ?? 'nearest',
        quick_percents:     form.quick_percents,
        pos_quick_items:    form.pos_quick_items,
        employee_discount_pct: form.employee_discount_pct,
        vin_decoder_url:     form.vin_decoder_url,
        vin_decoder_api_key: form.vin_decoder_api_key,
        auto_print_receipt: form.auto_print_receipt,
        receipt_width_mm: form.receipt_width_mm ?? 58,
        owner_telegram_chat_id: form.owner_telegram_chat_id ? Number(form.owner_telegram_chat_id) : null,
      }
      const before = JSON.parse(settingsSnapshot ?? '{}')
      const changes = Object.entries(fields).filter(([key]) => JSON.stringify(before[key]) !== JSON.stringify(form[key as keyof ShopSettings]))
      if (!changes.length) { toast.warning('Немає змін у налаштуваннях магазину. Реквізити зберігаються окремо.'); return }
      const expected = Object.fromEntries(changes.map(([key]) => [key, before[key] ?? null]))
      const saved = await adminApi.updateSettings(Object.fromEntries(changes), { expected })
      setSettingsConflict(false)
      const next = { ...form, ...saved?.data }
      localStorage.setItem('forsage_receipt_width_mm', String(next.receipt_width_mm ?? 58))
      setForm(current => {
        if (current === form) return next
        const editedWhileSaving = Object.entries(current).filter(([key, value]) => JSON.stringify(value) !== JSON.stringify(form[key as keyof ShopSettings]))
        return { ...next, ...Object.fromEntries(editedWhileSaving) }
      })
      setSettingsSnapshot(JSON.stringify(next))
      toast.success('Налаштування збережено')
    } catch (e) {
      if (e instanceof Error && e.message.includes('іншому ПК')) setSettingsConflict(true)
      toast.error(e instanceof Error ? e.message : 'Помилка')
    } finally {
      setSaving(false)
    }
  }

  function addRule() {
    const minVal = parseFloat(newMin)
    const maxVal = isInfinity ? 99999999 : parseFloat(newMax)
    const pctVal = Number(newPct)

    if (isNaN(minVal) || minVal < 0) { toast.error('Введіть коректну ціну "Від"'); return }
    if (!isInfinity && (isNaN(maxVal) || maxVal <= minVal)) { toast.error('Ціна "До" має бути більшою за "Від"'); return }
    if (!newPct.trim() || !Number.isSafeInteger(pctVal) || pctVal < 0) { toast.error('Націнка має бути цілим невід’ємним відсотком'); return }

    const minCents = Math.round(minVal * 100)
    const maxCents = isInfinity ? 9999999900 : Math.round(maxVal * 100)

    const currentRules = form.markup_rules ?? []
    if (Math.abs(minCents - minVal * 100) > 0.00001 || Math.abs(maxCents - maxVal * 100) > 0.00001) {
      toast.error('Вкажіть ціну з точністю до копійки'); return
    }
    if (minCents >= maxCents || !Number.isSafeInteger(minCents) || !Number.isSafeInteger(maxCents)) {
      toast.error('Перевірте межі цін у гривнях і копійках'); return
    }
    if (currentRules.some(rule => minCents < rule.maxPrice && rule.minPrice < maxCents)) {
      toast.error('Діапазон перетинається з наявним правилом. Перевірте межі цін.'); return
    }
    const updated = [...currentRules, { minPrice: minCents, maxPrice: maxCents, markupPct: pctVal }]
      .sort((a, b) => a.minPrice - b.minPrice)

    set('markup_rules', updated)
    setNewMin('')
    setNewMax('')
    setNewPct('')
    setIsInfinity(false)
  }

  function removeRule(index: number) {
    const currentRules = form.markup_rules ?? []
    const updated = currentRules.filter((_, i) => i !== index)
    set('markup_rules', updated)
  }

  // ─── Швидкі відсотки (quick_percents) ──────────────────────────
  // Перенесено зі сторінки «Ціноутворення» (/pricing). Кнопки швидкої націнки
  // читає форма прихідної накладної (InvoiceFormPage).
  function addQuickPercent() {
    const current = form.quick_percents ?? []
    if (current.length >= 10) { toast.warning('Максимум 10 швидких відсотків'); return }
    set('quick_percents', [...current, 0])
  }

  function updateQuickPercent(index: number, value: string) {
    const current = [...(form.quick_percents ?? [])]
    current[index] = parseFloat(value) || 0
    set('quick_percents', current)
  }

  function removeQuickPercent(index: number) {
    set('quick_percents', (form.quick_percents ?? []).filter((_, i) => i !== index))
  }

  // ─── POS Quick Items helpers ───────────────────────────────────
  // Якщо не налаштовано — показуємо ті самі дефолтні кнопки, що й каса,
  // щоб власник міг їх відредагувати/видалити (а не бачив порожньо).
  const quickItems = form.pos_quick_items ?? DEFAULT_QUICK_ITEMS

  function setQuickItems(items: QuickItemConfig[]) {
    setGalleryPreview(null)
    setGalleryQuery('')
    set('pos_quick_items', items)
  }

  function addQuickItem() {
    const idx = quickItems.length + 1
    const newItem: QuickItemConfig = {
      sku: `BTN${idx}`,
      label: `Кнопка ${idx}`,
      emoji: '📦',
      price: 0,
      color: COLOR_OPTIONS[idx % COLOR_OPTIONS.length],
      children: [],
      type: 'static',
      category_filter: [],
    }
    setEditIdx(quickItems.length)
    setEditItem({ ...newItem, sku: '', label: '' })
  }

  function removeQuickItem(idx: number) {
    setQuickItems(quickItems.filter((_, i) => i !== idx))
  }

  function moveItem(idx: number, dir: -1 | 1) {
    const target = idx + dir
    if (target < 0 || target >= quickItems.length) return
    const arr = [...quickItems]
    ;[arr[idx], arr[target]] = [arr[target], arr[idx]]
    setQuickItems(arr)
  }

  useEffect(() => {
    setChildLabel('')
    setChildSku('')
    setAddChildOpen(false)
  }, [editIdx])

  function openEditModal(idx: number) {
    setEditIdx(idx)
    setEditItem({ ...quickItems[idx], children: [...(quickItems[idx].children ?? [])] })
  }

  function saveEditItem() {
    if (editIdx === null || !editItem) return
    if (!editItem.sku.trim() || !editItem.label.trim()) { toast.error('SKU та назва обов\'язкові'); return }
    const arr = [...quickItems]
    if (editItem.type === 'food_popup' && !editItem.category_filter?.length && !editItem.category_ids?.length) {
      toast.error('Оберіть категорії для галереї')
      return
    }
    arr[editIdx] = { ...editItem, sku: editItem.sku.trim(), label: editItem.label.trim() }
    setQuickItems(arr)
    setEditIdx(null)
    setEditItem(null)
  }

  function addChild() {
    if (!editItem || !childLabel.trim() || !childSku.trim()) { toast.error('Вкажіть назву та артикул товару'); return }
    const child: QuickChildItem = {
      label: childLabel.trim(),
      sku: childSku.trim(),
      price: 0,
    }
    setEditItem({ ...editItem, children: [...(editItem.children ?? []), child] })
    setChildLabel('')
    setChildSku('')
    setAddChildOpen(false)
  }

  function removeChild(childIdx: number) {
    if (!editItem) return
    setEditItem({ ...editItem, children: (editItem.children ?? []).filter((_, i) => i !== childIdx) })
  }

  if (settingsError) return <Layout title="Налаштування"><p role="alert" className="mb-4 text-red-700">{settingsError}</p><Button onClick={() => setSettingsRevision((n) => n + 1)}>Повторити завантаження</Button></Layout>
  if (loading) return (
    <Layout title="Налаштування магазину">
      <div className="flex items-center justify-center h-64 text-gray-400 text-sm">Завантаження...</div>
    </Layout>
  )

  const markupRules = form.markup_rules ?? []
  // 06.12.2026: розділи списком (SettingsNav.tsx); «Постачальники» — лише власник, розділи головного ПК — лише на ПК.
  const settingsTabs = visibleSettingsTabs({ owner: currentRole === 'owner', desktop: isDesktopRuntime() })

  return (
    <Layout title="Налаштування магазину">
      <form id="markup-rule-draft" noValidate onSubmit={e => { e.preventDefault(); addRule() }} />
      <SettingsTabsProvider allowed={settingsTabs.map(tab => tab.id)}>
      <div className="lg:flex lg:items-start lg:gap-6">
      <SettingsNav tabs={settingsTabs} />
      {/* 04.12.2026: блоки розставляє settingsOrder.ts (CSS order), тому контейнер — колонка, а форма «прозора» для розкладки. */}
      <SettingsBody tabs={settingsTabs}>
        {/* 06.12.2026 (власник: «чого ці налаштування лежать у сайті?»): ключі постачальників і пошуку фото — тут, лише власнику. */}
        {currentRole === 'owner' && (
          <SettingsSection tab="suppliers" title="Постачальники з API Омега GPL Автотехнікс Еліт ключ логін пароль склади"
            hint="Товари постачальників під замовлення: ціна, склад, залишок. На склад магазину не додаються; на сайті показуються разом із нашими.">
            {/* 07.12.2026 (пакет 181): доступи, якими головний ПК ходить до постачальників сам (лише на головному ПК). */}
            <MainPcSupplierAccess />
            <SupplierApiCard />
          </SettingsSection>
        )}
        {currentRole === 'owner' && (
          <SettingsSection tab="suppliers" title="Фото ШІ пошук фото Serper ключ"
            hint="Пошук фото товарів в інтернеті: ключ Serper.dev і правила. Сам пошук — у «Товари → Фото» і в картці товару.">
            <PhotoAiSettingsCard />
          </SettingsSection>
        )}
        {/* 06.12.2026 (власник: «те, що стосується налаштувань, винеси в налаштування»): налаштування сайту й список доступу
            переїхали сюди з розділу «Сайт». Лише власнику. */}
        {currentRole === 'owner' && (
          <SettingsSection tab="site" title="Сайт: контакти продавець лічильники пошуковики телефон адреса viber telegram"
            hint="Що сайт показує покупцям: телефони, адреса, продавець; заголовок для пошуковиків; лічильники відвідувань.">
            <SiteSettingsTab />
          </SettingsSection>
        )}
        {currentRole === 'owner' && (
          <SettingsSection tab="site" title="Доступ до розділу «Сайт» працівники"
            hint="Кому з працівників відкрито розділ «Сайт» у меню програми.">
            <SiteAccessTab />
          </SettingsSection>
        )}
        {/* 21.11.2026 (план «порядок у налаштуваннях»): довідники товарів і повідомлення — тут, а не на прихованих сторінках. */}
        <SettingsSection tab="catalog" title="Категорії бренди довідники товарів"
          hint="Категорії, бренди й номенклатура постачальників. Відкривається також із «Товари» → «Довідники».">
          <SettingsLinksCard icon={<Package size={18} className="text-gray-500" />} title="Довідники товарів"
            note="Категорії й бренди, номенклатура постачальників і очищення дублів."
            links={[
              { to: '/settings/draft-nomenclature', label: 'Номенклатура постачальників' },
              { to: '/admin/catalog-cleanup', label: 'Очищення номенклатури: дублі та артикули' },
            ]}>
            <CatalogDictionaries />
          </SettingsLinksCard>
        </SettingsSection>
        <SettingsSection tab="telegram" title="Канали шаблони сповіщення telegram"
          hint="Куди й якими словами програма пише клієнтам. Потрібно, коли змінюєте тексти повідомлень або додаєте канал.">
          <SettingsLinksCard icon={<Bell size={18} className="text-amber-500" />} title="Канали та шаблони повідомлень"
            links={[
              { to: '/settings/channels', label: 'Канали (Telegram, месенджери)' },
              { to: '/settings/templates', label: 'Шаблони повідомлень клієнтам' },
              { to: '/notifications', label: 'Вхідні сповіщення' },
            ]} />
        </SettingsSection>
        <SettingsSection tab="till" title="Принтер етикеток друк етикеток"
          hint="Який принтер друкує цінники й етикетки та якого вони розміру. Потрібно після заміни принтера чи рулону.">
          <LabelPrinterCard />
        </SettingsSection>
        <SettingsSection tab="audit" title="Журнал аудиту дії працівників"
          hint="Хто й коли змінював дані. Відкривається також з «Аналітика» → «Контроль».">
          <SettingsLinksCard icon={<Database size={18} className="text-gray-500" />} title="Журнал аудиту"
            note="Хто й коли змінював дані в програмі."
            links={[{ to: '/audit', label: 'Відкрити журнал аудиту' }]} />
        </SettingsSection>
        <form onSubmit={handleSubmit} className="contents">
          <SettingsSection tab="shop" title="Основна інформація назва магазину адреса телефон чернова номенклатура"
          hint="Назва, адреса й телефон — те, що друкується на чеку й документах.">
          {/* ========== Основна інформація ========== */}
          <Card className="space-y-4">
            <div className="flex items-center gap-2 pb-3 border-b border-gray-100">
              <Store size={18} className="text-yellow-500" />
              <h3 className="text-sm font-semibold text-gray-800">Основна інформація</h3>
            </div>

            {/* 05.12.2026 (власник: «так, роби»): кнопку «Чернова номенклатура» прибрано з основної інформації магазину —
                сторінка та сама, відкривається з «Товарів» (довідники). */}
            <Input label="Назва магазину *" value={form.shop_name ?? ''}
              onChange={(e) => set('shop_name', e.target.value)}
              placeholder="Форсаж Авто" required />

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                <MapPin size={14} className="inline mr-1" />
                Адреса
              </label>
              <input value={form.shop_address ?? ''}
                onChange={(e) => set('shop_address', e.target.value)}
                aria-label="Адреса магазину"
                placeholder="м. Київ, вул. Автозапчастин, 1"
                className="w-full border border-gray-200 rounded-lg px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-accent" />
            </div>

            <Input label="Телефон для чеків" value={form.phone ?? ''}
              onChange={(e) => set('phone', e.target.value)}
              placeholder="+380671234567" />
          </Card>
          </SettingsSection>

          <SettingsSection tab="pc" title="Локальна база на цьому ПК версія програми"
          hint="Яка версія програми стоїть на цьому комп’ютері і де лежить база. Знадобиться, коли питатимуть «яка у вас версія».">
          {isDesktopRuntime() && (
            <Card className="mt-6 space-y-4 border-emerald-200 bg-emerald-50/50">
              <div className="flex items-start justify-between gap-4">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 pb-2">
                    <Database size={18} className="text-emerald-600" />
                    <h3 className="text-sm font-semibold text-emerald-900">Локальна база на цьому ПК</h3>
                  </div>
                  <p className="text-xs text-emerald-700">
                    SQLite-база цього ПК — основне джерело для каси, товарів, пошуку, накладних і ревізії.
                    Сервер отримує дані для перегляду. Зворотне завантаження в робочу базу заборонене.
                    Перевірені резервні копії локальної бази — в окремому блоці нижче.
                  </p>
                  {desktopRuntime && (
                    <p className="mt-2 truncate rounded-lg bg-white/70 px-2 py-1 font-mono text-[11px] text-emerald-800">
                      {desktopRuntime.databasePath}
                    </p>
                  )}
                  <BuildInfoSummary build={desktopRuntime?.build} />
                  {desktopRuntime?.stagedUpdateReleaseId && (
                    <p role="status" className="mt-2 rounded-lg bg-white/80 px-2 py-1 text-xs font-medium text-emerald-900">
                      Нову версію завантажено з головного ПК. Вона встановиться сама, коли ви закриєте програму.
                    </p>
                  )}
                  {desktopRuntime?.lanUpdate && <LanUpdateStatus report={desktopRuntime.lanUpdate} />}
                </div>
              </div>
            </Card>
          )}
          </SettingsSection>

          <SettingsSection tab="copies" title="Копія на сервері синхронізація відправка"
          hint="Чи дійшли зміни каси до сервера (звідти їх бачить веб і телефон). Дивіться, якщо у вебі застарілі дані.">
          {isDesktopRuntime() && <ServerCopyStatusCard />}
          </SettingsSection>

          <SettingsSection tab="pc" title="Журнал проблем помилки"
          hint="Збої цього комп’ютера: друк, зв’язок, база. Дивіться, коли щось не спрацювало.">
          {isDesktopRuntime() && <ProblemLogCard />}
          </SettingsSection>

          <SettingsSection tab="copies" title="Резервні копії бази копія зміни хмара"
          hint="Копії бази в хмару — щодня й після закриття зміни. Перевіряйте, що остання копія свіжа.">
          {isDesktopRuntime() && <BackupSettingsCard />}
          </SettingsSection>

          <SettingsSection tab="copies" title="Копії на флешку зовнішній диск"
          hint="Друга копія бази — на флешку чи зовнішній диск, на випадок поломки комп’ютера.">
          {isDesktopRuntime() && <ExternalBackupCard />}
          </SettingsSection>

          <SettingsSection tab="pc" title="Локальна мережа ПК менеджера брандмауер"
          hint="Зв’язок головного ПК з ПК менеджера. Потрібно, коли другий комп’ютер не підключається.">
          {isDesktopRuntime() && <LanSettingsCard />}
          </SettingsSection>


          {/* 05.12.2026 (власник: «роби всі рекомендації»): ПРРО вимкнене — блок у «Рідко потрібне». */}
          <SettingsSection tab="till" rare title="Фіскалізація ПРРО каса чек"
          hint="Зв’язок із податковою (ПРРО) для фіскальних чеків.">
          {isDesktopRuntime() && <FiscalSettingsCard />}
          </SettingsSection>

          <SettingsSection tab="prices" title="Правила продажу максимальна знижка продаж у мінус"
          hint="Найбільша знижка на касі й чи можна продавати товар, якого немає на залишку.">
          {/* ========== Правила продажу ========== */}
          <Card className="mt-6 space-y-4">
            <div className="flex items-center gap-2 pb-3 border-b border-gray-100">
              <CreditCard size={18} className="text-blue-500" />
              <h3 className="text-sm font-semibold text-gray-800">Правила продажу</h3>
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                <Percent size={14} className="inline mr-1" />
                Максимальна знижка (%)
              </label>
              <input type="number" min={0} max={100} step={0.1}
                aria-label="Максимальна знижка у відсотках"
                value={form.max_discount_pct ?? 0}
                onChange={(e) => set('max_discount_pct', Math.min(100, Math.max(0, parseFloat(e.target.value) || 0)))}
                className="w-full border border-gray-200 rounded-lg px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-accent" />
              <p className="text-xs text-gray-400 mt-1">Знижка понад це значення потребує підтвердження на касі</p>
            </div>

            <div className="flex items-center justify-between py-2">
              <div className="flex items-start gap-3">
                <Ban size={18} className="text-gray-400 mt-0.5" />
                <div>
                  <p className="text-sm font-medium text-gray-700">Продаж при відсутності товару</p>
                  <p className="text-xs text-gray-400">Дозволити мінусовий залишок при продажу</p>
                </div>
              </div>
              <label className="relative inline-flex items-center cursor-pointer">
                <input type="checkbox"
                  aria-label="Дозволити продаж при відсутності товару"
                  checked={form.allow_negative_qty ?? true}
                  onChange={(e) => set('allow_negative_qty', e.target.checked)}
                  className="sr-only peer" />
                <div className="w-9 h-5 bg-gray-200 rounded-full peer peer-checked:bg-yellow-400 peer-focus:ring-2 peer-focus:ring-yellow-200 after:content-[''] after:absolute after:top-0.5 after:start-[2px] after:bg-white after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:after:translate-x-full" />
              </label>
            </div>

          </Card>
          </SettingsSection>

          <SettingsSection tab="till" title="Друк чека автодрук ширина чека принтер чеків"
          hint="Який принтер друкує чек, ширина стрічки й чи друкувати чек одразу після продажу.">
          <Card className="mt-6 space-y-4">
            <div className="flex items-center gap-2 pb-3 border-b border-gray-100"><Printer size={18} className="text-gray-500" /><h3 className="text-sm font-semibold text-gray-800">Друк чеків</h3></div>
            {/* Авто-друк чека */}
            <div className="flex items-center justify-between py-2 border-t border-gray-100">
              <div className="flex items-start gap-3">
                <Printer size={18} className="text-gray-400 mt-0.5" />
                <div>
                  <p className="text-sm font-medium text-gray-700">Авто-друк чека після продажу</p>
                  <p className="text-xs text-gray-400">Одразу відкривати друк чека щойно завершено продаж</p>
                </div>
              </div>
              <label className="relative inline-flex items-center cursor-pointer">
                <input type="checkbox"
                  aria-label="Автоматично друкувати чек після продажу"
                  checked={form.auto_print_receipt ?? false}
                  onChange={(e) => set('auto_print_receipt', e.target.checked)}
                  className="sr-only peer" />
                <div className="w-9 h-5 bg-gray-200 rounded-full peer peer-checked:bg-yellow-400 peer-focus:ring-2 peer-focus:ring-yellow-200 after:content-[''] after:absolute after:top-0.5 after:start-[2px] after:bg-white after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:after:translate-x-full" />
              </label>
            </div>

            <div className="pt-2 border-t border-gray-100">
              <label className="block text-sm font-medium text-gray-700 mb-1">
                <Printer size={14} className="inline mr-1" />
                Ширина чекової стрічки
              </label>
              <select
                value={form.receipt_width_mm ?? 58}
                onChange={(e) => set('receipt_width_mm', Number(e.target.value) as 58 | 80)}
                className="w-full border border-gray-200 rounded-lg bg-white px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-accent"
              >
                <option value={58}>58 мм — стандартний компактний чек</option>
                <option value={80}>80 мм — широкий чек</option>
              </select>
              <p className="text-xs text-gray-400 mt-1">
                Зберігається для цього магазину й автоматично застосовується в касі.
              </p>
            </div>

            {/* Принтер чеків цієї станції (лише desktop-каса).
                Прив'язаний до робочого місця, не до магазину, тому окремо від
                решти форми — зберігається одразу в localStorage. */}
            {desktopPrinters.length > 0 && (
              <div className="pt-2 border-t border-gray-100">
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  <Printer size={14} className="inline mr-1" />
                  Принтер чеків (цей комп'ютер)
                </label>
                <select
                  value={receiptPrinter}
                  onChange={(e) => {
                    setReceiptPrinter(e.target.value)
                    saveReceiptPrinterSettings({ printerName: e.target.value })
                  }}
                  className="w-full border border-gray-200 rounded-lg bg-white px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-accent"
                >
                  <option value="">авто — визначити за назвою</option>
                  {desktopPrinters.map((printer) => (
                    <option key={printer.name} value={printer.name}>{printer.displayName}</option>
                  ))}
                </select>
                <p className="text-xs text-gray-400 mt-1">
              Вибір принтера зберігається одразу на цьому ПК. Чеки друкуються лише на цей принтер, етикетки — лише на свій (обирається
                  в дизайнері етикеток). Так вони не перетинаються й не блокують чергу
                  один одному.
                </p>
              </div>
            )}

          </Card>
          </SettingsSection>

          <SettingsSection tab="telegram" title="Повідомлення Telegram вечірній звіт власнику"
          hint="Бот власника: підключення, вечірній звіт і тривоги (незакрита зміна, каса не на зв’язку).">
          <Card className="mt-6 space-y-4">
            <div className="flex items-center gap-2 pb-3 border-b border-gray-100"><Bell size={18} className="text-amber-500" /><h3 className="text-sm font-semibold text-gray-800">Повідомлення власнику (Telegram)</h3></div>
            {/* Вечірній звіт власнику */}
            <div className="pt-2 border-t border-gray-100">
              <label className="block text-sm font-medium text-gray-700 mb-1">
                📊 Вечірній звіт власнику (Telegram chat ID)
              </label>
              <input type="text" inputMode="numeric"
                aria-label="Telegram chat ID власника для вечірнього звіту"
                placeholder="Напишіть боту /id — він підкаже ваш chat ID"
                value={form.owner_telegram_chat_id ?? ''}
                onChange={(e) => set('owner_telegram_chat_id', e.target.value.replace(/[^\d-]/g, '') as any)}
                className="w-full border border-gray-200 rounded-lg px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-accent" />
              <p className="text-xs text-gray-400 mt-1">
                Щодня о 21:00 бот надішле підсумок: виторг, чеки, повернення, знижки,
                недостачі каси, мінусові залишки. Команда /zvit — звіт зараз.
              </p>
              <OwnerBotConnect />
            </div>

          </Card>
          </SettingsSection>

          <SettingsSection tab="prices" title="Знижка для працівників"
          hint="Загальна знижка для своїх. Особиста ціна конкретного працівника — у його картці в «Працівники».">
          <Card className="mt-6 space-y-4">
            <div className="flex items-center gap-2 pb-3 border-b border-gray-100"><Users size={18} className="text-blue-500" /><h3 className="text-sm font-semibold text-gray-800">Знижка для працівників</h3></div>
            {/* Знижка для працівників */}
            <div className="pt-2 border-t border-gray-100">
              <label className="block text-sm font-medium text-gray-700 mb-1">
                <Users size={14} className="inline mr-1" />
                Знижка для працівників (%)
              </label>
              <input type="number" min={0} max={100} step={1}
                aria-label="Знижка для працівників у відсотках"
                value={form.employee_discount_pct ?? 0}
                onChange={(e) => set('employee_discount_pct', parseFloat(e.target.value) || 0)}
                className="w-full border border-gray-200 rounded-lg px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-accent" />
              <p className="text-xs text-gray-400 mt-1">
Діє сама, коли в чек обрано клієнта з телефоном працівника. Нижче закупівельної ціни знижка не опускає
              </p>
            </div>
          </Card>
          </SettingsSection>

          <SettingsSection tab="prices" title="Правила повернення борг ліміт боргу"
          hint="Скільки днів приймаємо повернення і до якої суми відпускаємо в борг.">
          {/* ========== Правила повернення ========== */}
          <Card className="mt-6 space-y-4">
            <div className="flex items-center gap-2 pb-3 border-b border-gray-100">
              <RotateCcw size={18} className="text-orange-500" />
              <h3 className="text-sm font-semibold text-gray-800">Правила повернення</h3>
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                <RotateCcw size={14} className="inline mr-1" />
                Днів на повернення
              </label>
              <input type="number" min={1} max={365}
                aria-label="Кількість днів на повернення"
                value={form.return_days ?? 14}
                onChange={(e) => set('return_days', parseInt(e.target.value) || 14)}
                className="w-full border border-gray-200 rounded-lg px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-accent" />
              <p className="text-xs text-gray-400 mt-1">Товар можна повернути протягом цього періоду</p>
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                <CreditCard size={14} className="inline mr-1" />
                Ліміт боргу за замовчуванням
              </label>
              <input type="number" min={0}
                aria-label="Ліміт боргу за замовчуванням у гривнях"
                value={((form.default_debt_limit_kopecks ?? 100000) / 100).toFixed(0)}
                onChange={(e) => set('default_debt_limit_kopecks', Math.max(0, Math.round((parseFloat(e.target.value) || 0) * 100)))}
                className="w-full border border-gray-200 rounded-lg px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-accent" />
              <p className="text-xs text-gray-400 mt-1">
                Поточний ліміт: {formatMoney(form.default_debt_limit_kopecks ?? 100000)}
              </p>
            </div>
          </Card>
          </SettingsSection>

          <SettingsSection tab="prices" title="Матриця націнок націнка округлення ціни"
          hint="Сітка націнок: з неї програма рахує ціну продажу із закупки при приході товару.">
          {/* ========== Матриця націнок ========== */}
          <Card className="mt-6 space-y-4">
            <div className="flex items-center gap-2 pb-3 border-b border-gray-100">
              <Percent size={18} className="text-yellow-500" />
              <h3 className="text-sm font-semibold text-gray-800">Матриця націнок</h3>
            </div>

            <div className="space-y-3">
              <p className="text-xs text-gray-400">
                Налаштуйте націнку (%) на товари залежно від діапазону закупівельної ціни. Межа «Від» включається, «До» — ні. Націнка у цілих відсотках.
              </p>

              <div className="border border-gray-100 rounded-xl overflow-hidden">
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="bg-gray-50 text-gray-400 text-[11px] font-bold uppercase tracking-wider">
                      <th className="px-4 py-3">Від (грн)</th>
                      <th className="px-4 py-3">До (грн)</th>
                      <th className="px-4 py-3">Націнка (%)</th>
                      <th className="px-4 py-3 text-right">Дії</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {markupRules.map((rule, idx) => (
                      <tr key={idx} className="hover:bg-gray-50/50">
                        <td className="px-4 py-3 font-medium text-gray-700">{(rule.minPrice / 100).toFixed(2)}</td>
                        <td className="px-4 py-3 font-medium text-gray-700">
                          {rule.maxPrice >= 9999999900 ? '∞' : (rule.maxPrice / 100).toFixed(2)}
                        </td>
                        <td className="px-4 py-3 text-gray-900 font-bold">{rule.markupPct}%</td>
                        <td className="px-4 py-3 text-right">
                          <button type="button" onClick={() => removeRule(idx)} className="text-red-500 hover:text-red-700 text-xs font-semibold cursor-pointer">
                            Видалити
                          </button>
                        </td>
                      </tr>
                    ))}
                    {markupRules.length === 0 && (
                      <tr>
                        <td colSpan={4} className="px-4 py-6 text-center text-gray-400 text-xs">
                          Немає налаштованих правил націнки
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>

              {/* Форма додавання правила */}
              <div className="bg-gray-50 p-4 rounded-xl border border-gray-100 flex flex-col md:flex-row gap-3 items-end">
                <div className="flex-1 w-full">
                  <label className="block text-xs font-semibold text-gray-500 mb-1">Ціна від (грн)</label>
                  <input form="markup-rule-draft" type="number" min={0} step={0.01} value={newMin} onChange={(e) => setNewMin(e.target.value)}
                    aria-label="Ціна від у гривнях"
                    className="w-full bg-white border border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-yellow-300" />
                </div>
                <div className="flex-1 w-full">
                  <div className="flex justify-between items-center mb-1">
                    <label className="block text-xs font-semibold text-gray-500">Ціна до (грн)</label>
                    <label className="inline-flex items-center gap-1 text-[11px] font-semibold text-gray-500 cursor-pointer">
                      <input type="checkbox" checked={isInfinity} onChange={(e) => setIsInfinity(e.target.checked)} className="rounded text-yellow-400 focus:ring-yellow-300" />
                      Безкінечність
                    </label>
                  </div>
                  <input form="markup-rule-draft" type="number" min={0} step={0.01} disabled={isInfinity} value={isInfinity ? '' : newMax} onChange={(e) => setNewMax(e.target.value)}
                    aria-label="Ціна до у гривнях"
                    className="w-full bg-white border border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-yellow-300 disabled:bg-gray-100 disabled:text-gray-400" />
                </div>
                <div className="flex-1 w-full">
                  <label className="block text-xs font-semibold text-gray-500 mb-1">Націнка (%)</label>
                  <input form="markup-rule-draft" type="number" min={0} step={1} value={newPct} onChange={(e) => setNewPct(e.target.value)}
                    aria-label="Націнка у відсотках"
                    className="w-full bg-white border border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-yellow-300" />
                </div>
                <button form="markup-rule-draft" type="submit" className="bg-yellow-400 hover:bg-yellow-300 text-gray-900 font-bold px-4 py-2 rounded-lg text-sm transition-colors w-full md:w-auto h-[38px] shrink-0 cursor-pointer">
                  Додати
                </button>
              </div>

              {(newMin || newMax || newPct) && <p className="text-xs text-amber-800">
                Чернетка не входить до матриці. Натисніть «Додати», потім збережіть налаштування.
                <button type="button" className="ml-2 underline" onClick={() => { setNewMin(''); setNewMax(''); setNewPct(''); setIsInfinity(false) }}>Очистити чернетку</button>
              </p>}
              <label className="flex flex-wrap items-center gap-2 rounded-lg bg-slate-50 p-3 text-sm">
                Перевірити закупку, грн
                <input inputMode="decimal" value={previewBuy} onChange={e => setPreviewBuy(e.target.value)} placeholder="75,00" className="w-28 rounded border bg-white px-2 py-1" />
                {previewBuy && <strong>{previewPrice === null ? 'Немає відповідного правила' : 'Продаж · ' + formatMoney(previewPrice)}</strong>}
              </label>

              {/* Округлення підсумкової ціни */}
              <div className="rounded-xl border border-gray-100 bg-white p-4 space-y-3">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <p className="text-sm font-medium text-gray-700">Округляти ціну</p>
                    <p className="text-xs text-gray-400">Роздрібну ціну після націнки округлювати до кроку</p>
                  </div>
                  <label className="relative inline-flex items-center cursor-pointer shrink-0">
                    <input type="checkbox" aria-label="Округляти ціну"
                      checked={form.price_rounding_enabled ?? false}
                      onChange={(e) => set('price_rounding_enabled', e.target.checked)}
                      className="sr-only peer" />
                    <div className="w-9 h-5 bg-gray-200 rounded-full peer peer-checked:bg-yellow-400 peer-focus:ring-2 peer-focus:ring-yellow-200 after:content-[''] after:absolute after:top-0.5 after:start-[2px] after:bg-white after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:after:translate-x-full" />
                  </label>
                </div>

                {(form.price_rounding_enabled ?? false) && (
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <label className="block text-xs font-semibold text-gray-500 mb-1.5">Округляти до</label>
                      <div className="flex flex-wrap gap-1.5">
                        {([[50, '0.50 грн'], [100, '1 грн'], [500, '5 грн'], [1000, '10 грн']] as Array<[50 | 100 | 500 | 1000, string]>).map(([val, label]) => (
                          <button key={val} type="button" onClick={() => set('price_rounding_step', val)}
                            className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                              (form.price_rounding_step ?? 100) === val
                                ? 'bg-yellow-400 border-yellow-400 text-black'
                                : 'bg-white border-gray-200 text-gray-600 hover:bg-gray-50'
                            }`}>
                            {label}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-gray-500 mb-1.5">Напрям</label>
                      <div className="flex flex-wrap gap-1.5">
                        {([['up', 'У більшу'], ['down', 'У меншу'], ['nearest', 'Найближче']] as Array<['up' | 'down' | 'nearest', string]>).map(([val, label]) => (
                          <button key={val} type="button" onClick={() => set('price_rounding_dir', val)}
                            className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                              (form.price_rounding_dir ?? 'nearest') === val
                                ? 'bg-yellow-400 border-yellow-400 text-black'
                                : 'bg-white border-gray-200 text-gray-600 hover:bg-gray-50'
                            }`}>
                            {label}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </Card>
          </SettingsSection>

          <SettingsSection tab="prices" title="Швидкі відсотки знижки"
          hint="Кнопки знижок на касі (5%, 10%…), щоб не набирати відсоток руками.">
          {/* ========== Швидкі відсотки ========== */}
          <Card className="mt-6 space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-gray-100">
              <div className="flex items-center gap-2">
                <Percent size={18} className="text-green-500" />
                <h3 className="text-sm font-semibold text-gray-800">Швидкі відсотки</h3>
              </div>
              <Button type="button" variant="secondary" onClick={addQuickPercent}
                disabled={(form.quick_percents?.length ?? 0) >= 10} className="text-xs">
                <Plus size={14} className="mr-1" /> Додати
              </Button>
            </div>
            <p className="text-xs text-gray-400">
              До 10 кнопок швидкої націнки (%). Використовуються при введенні прихідної накладної.
            </p>
            {(form.quick_percents?.length ?? 0) === 0 ? (
              <div className="text-center py-6 text-gray-400 text-xs bg-gray-50 rounded-xl border border-dashed border-gray-200">
                Немає налаштованих відсотків. Натисніть «Додати».
              </div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                {(form.quick_percents ?? []).map((pct, i) => (
                  <div key={i} className="flex items-center gap-2 bg-gray-50 p-2 rounded-xl border border-gray-200">
                    <div className="flex-1 relative">
                      <input type="number" min={0} step={0.1} value={pct || ''}
                        aria-label={`Швидка націнка ${i + 1} у відсотках`}
                        onChange={(e) => updateQuickPercent(i, e.target.value)}
                        className="w-full border border-gray-200 rounded-lg px-3 py-2 pr-6 text-sm text-center font-bold focus:outline-none focus:ring-2 focus:ring-accent" />
                      <span className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 font-bold">%</span>
                    </div>
                    <button type="button" onClick={() => removeQuickPercent(i)}
                      className="text-gray-400 hover:text-red-500 transition-colors p-1.5 rounded-lg hover:bg-red-50" title="Видалити">
                      <Trash2 size={16} />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </Card>
          </SettingsSection>

          {/* 05.12.2026 (власник: «так, роби»): список кнопок порожній — блок у «Рідко потрібне». */}
          <SettingsSection tab="till" rare title="Швидкі кнопки POS каса"
          hint="Кнопки частих товарів і послуг на екрані каси.">
          {/* ========== Швидкі кнопки POS ========== */}
          <div id="pos-quick-settings" className="scroll-mt-6">
          <Card className="mt-6 space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-gray-100">
              <div className="flex items-center gap-2">
                <Zap size={18} className="text-purple-500" />
                <h3 className="text-sm font-semibold text-gray-800">Швидкі кнопки POS</h3>
              </div>
              <span className="text-xs text-gray-400">Кількість · {quickItems.length}</span>
            </div>

            <p className="text-xs text-gray-400">
              Каса збирає товари з цих категорій та артикулів у спільну галерею разом із позначеними зіркою. Актуальну ціну бере з картки товару.
            </p>

            <button type="button" className="text-sm underline" onClick={() => {
              if (window.confirm('Замінити поточний набір стандартним? Збережіть налаштування, щоб застосувати.')) setQuickItems(DEFAULT_QUICK_ITEMS)
            }}>Повернути стандартний набір</button>
            <div>
              <button type="button" className="rounded-lg border px-3 py-2 text-sm font-medium" disabled={previewLoading} onClick={async () => {
                if (galleryPreview) { setGalleryPreview(null); return }
                setPreviewLoading(true)
                try {
                  const { loadQuickGallery } = await import('../pos/FavoritesPanel')
                  setGalleryPreview(await loadQuickGallery(quickItems))
                } catch { toast.error('Не вдалося отримати товари для перегляду') }
                finally { setPreviewLoading(false) }
              }}>{previewLoading ? 'Завантаження…' : galleryPreview ? 'Закрити перегляд' : 'Переглянути товари каси'}</button>
              {galleryPreview && <div className="mt-2 space-y-2">
                <input className="w-full rounded border p-2 text-sm" type="search" value={galleryQuery} placeholder="Назва або артикул" onChange={e => setGalleryQuery(e.target.value)} />
                <p className="text-xs">У галереї — {galleryPreview.length}. Порядок на касі залежить від фото, категорії та назви.</p>
                <ul className="max-h-56 overflow-auto text-sm">{galleryPreview.filter(p => (p.sku + ' ' + p.name).toLowerCase().includes(galleryQuery.trim().toLowerCase())).slice(0, 100).map((p, i) =>
                  <li className="flex justify-between gap-2 border-b py-1" key={i}><span>{p.sku} · {p.name}</span><strong className="shrink-0">{formatMoney(p.retail_price)}</strong></li>)}</ul>
                {galleryPreview.length > 100 && <p className="text-xs">Показано до 100 збігів. Пошук охоплює весь список.</p>}
              </div>}
            </div>
            {/* Quick items list */}
            <div className="space-y-2">
              {quickItems.map((item, idx) => (
                <div key={idx} className="flex items-center gap-2 p-3 rounded-xl border border-gray-100 hover:border-gray-200 transition-colors bg-white group">
                  {/* Preview chip */}
                  <div className="w-10 h-10 rounded-lg flex items-center justify-center text-white text-lg shrink-0 shadow-sm"
                    style={{ background: item.color ?? '#2C2C2C' }}>
                    {item.emoji ?? '📦'}
                  </div>

                  {/* Info */}
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-bold text-gray-800 truncate">{item.label}</p>
                    <p className="text-[11px] text-gray-400 flex gap-2">
                      <span>{item.type === 'food_popup' ? 'Код групи' : 'SKU'}: {item.sku}</span>
                      {item.type === 'food_popup' && <span className="text-purple-500">• Меню категорій</span>}
                      {(item.children?.length ?? 0) > 0 && <span className="text-blue-500">• {item.children!.length} підтоварів</span>}
                    </p>
                  </div>

                  {/* Actions */}
                  <div className="flex items-center gap-1 opacity-100">
                    <button type="button" onClick={() => moveItem(idx, -1)} disabled={idx === 0}
                      className="p-1.5 rounded-lg hover:bg-gray-100 text-gray-400 hover:text-gray-600 disabled:opacity-30" title="Вгору">
                      <ArrowUp size={14} />
                    </button>
                    <button type="button" onClick={() => moveItem(idx, 1)} disabled={idx === quickItems.length - 1}
                      className="p-1.5 rounded-lg hover:bg-gray-100 text-gray-400 hover:text-gray-600 disabled:opacity-30" title="Вниз">
                      <ArrowDown size={14} />
                    </button>
                    <button type="button" onClick={() => openEditModal(idx)}
                      className="p-1.5 rounded-lg hover:bg-blue-50 text-gray-400 hover:text-blue-500" title="Редагувати">
                      <Pencil size={14} />
                    </button>
                    <button type="button" onClick={() => removeQuickItem(idx)}
                      className="p-1.5 rounded-lg hover:bg-red-50 text-gray-400 hover:text-red-500" title="Видалити">
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>
              ))}

              {quickItems.length === 0 && (
                <div className="text-center py-8 text-gray-400 text-sm">
                  Немає кнопок. Додайте першу кнопку нижче.
                </div>
              )}
            </div>

            {quickItems.length < 8 && (
              <button type="button" onClick={addQuickItem}
                className="w-full flex items-center justify-center gap-2 py-2.5 rounded-xl border-2 border-dashed border-gray-200 text-gray-400 hover:border-purple-300 hover:text-purple-500 text-sm font-medium transition-colors cursor-pointer">
                <Plus size={16} />
                Додати кнопку
              </button>
            )}
          </Card>
          </div>
          </SettingsSection>

          {/* 05.12.2026: декодер VIN до ШІ стосунку не має — вкладка «Магазин». */}
          {/* 05.12.2026 (власник: «декодер поки не потрібен»): у «Рідко потрібне». */}
          <SettingsSection tab="shop" rare title="Декодер VIN інтеграція"
          hint="Ключ сервісу, який за VIN-кодом визначає марку й модель авто. Без ключа VIN вводиться вручну.">
          {/* ========== Декодер VIN (інтеграція) ========== */}
          <Card className="mt-6 space-y-4">
            <div className="flex items-center gap-2 pb-3 border-b border-gray-100">
              <Zap size={18} className="text-blue-500" />
              <h3 className="text-sm font-semibold text-gray-800">Декодер VIN (інтеграція)</h3>
            </div>
            <p className="text-xs text-gray-400">
              Зовнішній сервіс для визначення марки/моделі/року за VIN. Лишіть порожнім — кнопка
              «Декодувати» повідомить, що інтеграцію не налаштовано. У URL можна вказати <code>{'{vin}'}</code> —
              туди підставиться код (інакше додається в кінець).
            </p>
            <Input label="URL API декодера"
              value={form.vin_decoder_url ?? ''}
              onChange={(e) => set('vin_decoder_url', e.target.value)}
              placeholder="https://api.example.com/vin/{vin}" />
            <Input label="API-ключ (необов'язково)"
              value={form.vin_decoder_api_key ?? ''}
              onChange={(e) => set('vin_decoder_api_key', e.target.value)}
              placeholder="лишіть порожнім, якщо не потрібен" />
          </Card>
          </SettingsSection>

          <SettingsFormOnly tabs={['shop', 'prices', 'till', 'telegram']} rareTabs={['shop', 'till']}>
          {/* ========== Зберегти ========== */}
          <div className="mt-6">
            {settingsConflict && <div role="alert" className="mb-2 rounded-lg bg-amber-50 p-3 text-sm">
              Налаштування змінили на іншому ПК. Ваші правки залишилися у формі.
              <button className="ml-2 underline" type="button" onClick={() => {
                if (window.confirm('Завантажити актуальні значення та відкинути незбережені зміни форми магазину?')) {
                  setSettingsConflict(false); setSettingsRevision(n => n + 1)
                }
              }}>Оновити дані</button></div>}
            <p className="mb-2 text-xs text-gray-600">{JSON.stringify(form) !== settingsSnapshot ? 'Є незбережені зміни. ' : ''}Спільні правила магазину, цін, друку й повідомлень. Реквізити продавця зберігаються окремо.</p>
            <Button type="submit" loading={saving} icon={<Save size={16} />}>
              Зберегти налаштування магазину
            </Button>
          </div>
          </SettingsFormOnly>

        </form>

        <SettingsSection tab="shop" title="Реквізити продавця ЄДРПОУ IBAN банк рахунки накладні"
          hint="ЄДРПОУ, IBAN і банк — для рахунків і накладних покупцям.">
        {/* ========== Реквізити продавця (для рахунків / накладних) ========== */}
        <Card className="mt-6 space-y-4">
          <div className="flex items-center gap-2 pb-3 border-b border-gray-100">
            <CreditCard size={18} className="text-yellow-500" />
            <h3 className="text-sm font-semibold text-gray-800">Реквізити продавця</h3>
          </div>
          <p className="text-xs text-gray-400 -mt-2">
            Використовуються в рахунку-фактурі та видатковій накладній. У програмі каси зберігаються в базі головного ПК — їх бачать усі ПК каси (у вебі — лише на цьому пристрої). Кнопка «Зберегти реквізити» нижче.
          </p>
          <Input label="Назва (ФОП / ТОВ)" value={seller.name}
            onChange={(e) => setSellerField('name', e.target.value)}
            placeholder="ФОП Петренко Андрій Васильович" />
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Input label="Код ЄДРПОУ / ІПН" value={seller.edrpou}
              onChange={(e) => setSellerField('edrpou', e.target.value)}
              placeholder="1234567890" />
            <Input label="Телефон" value={seller.phone}
              onChange={(e) => setSellerField('phone', e.target.value)}
              placeholder="+380671234567" />
          </div>
          <Input label="IBAN" value={seller.iban}
            onChange={(e) => setSellerField('iban', e.target.value)}
            placeholder="UA00 3052 9900 0000 0000 0000 00000" />
          <Input label="Банк" value={seller.bank}
            onChange={(e) => setSellerField('bank', e.target.value)}
            placeholder="АТ КБ «ПриватБанк»" />
          <Input label="Адреса" value={seller.address}
            onChange={(e) => setSellerField('address', e.target.value)}
            placeholder="м. Київ, вул. Автозапчастин, 1" />
          <Input label="Підписант (директор / ФОП)" value={seller.director}
            onChange={(e) => setSellerField('director', e.target.value)}
            placeholder="Петренко А.В." />
          <div>
            {JSON.stringify(seller) !== sellerSnapshot && <p className="text-sm text-amber-700">Реквізити змінено. Збережіть їх окремо.</p>}
            <Button type="button" onClick={handleSaveSeller} loading={sellerSaving} icon={<Save size={16} />}>
              Зберегти реквізити
            </Button>
          </div>
        </Card>
        </SettingsSection>

        <SettingsSection tab="ai" title="ШІ-помічник Claude DeepSeek ключ Anthropic правила помічника пам'ять"
          hint="Ключ і правила ШІ-помічника: розбір накладних, пошук крос-номерів, відповіді по товару.">
        {/* ========== Помічник АІ (Claude) ========== */}
        {/* Окремо від форми магазину: ключ шифрується й зберігається через власний ендпойнт. */}
        {offlineMode && <p className="rounded-lg bg-amber-50 p-4 text-sm">Налаштування ШІ доступні після підключення до сервісу. Локальні замовлення працюють без нього.</p>}
        {!offlineMode && (
        <Card className="mt-6 space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-gray-100">
            <div className="flex items-center gap-2">
              <Sparkles size={18} className="text-purple-500" />
              <h3 className="text-sm font-semibold text-gray-800">ШІ-помічник</h3>
            </div>
            {aiStatus?.has_key && (
              <span className="text-[11px] px-2 py-0.5 rounded-full bg-green-50 text-green-600 font-semibold">
                Ключ збережено
              </span>
            )}
          </div>

          <p className="text-xs text-gray-400">
            ШІ-помічник розбирає накладні, Excel і текст і наводить порядок у наявних товарах (назви, категорії, артикули). Ці налаштування зберігаються окремо кнопкою «Зберегти налаштування ШІ».
            Ключ Anthropic зберігається зашифрованим на сервері й не показується назад. Створити ключ і поповнити баланс:{' '}
            <a href="https://console.anthropic.com/settings/keys" target="_blank" rel="noreferrer" className="text-blue-500 underline">
              console.anthropic.com
            </a>. Оплата — за фактичне використання, витрати видно нижче.
          </p>

          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">API-ключ Anthropic</label>
            <input
              type="password"
              value={aiKey}
              onChange={(e) => setAiKey(e.target.value)}
              aria-label="API-ключ Anthropic"
              placeholder={aiStatus?.has_key ? '•••••••••• (лишіть порожнім, щоб не змінювати)' : 'sk-ant-...'}
              className="w-full border border-gray-200 rounded-lg px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-accent font-mono"
            />
          </div>

          <div className="text-sm text-gray-700">
            <span className="font-medium">Модель:</span> {AI_MODEL_LABELS[aiModel] ?? AI_MODEL_LABELS['claude-sonnet-5-5']}
          </div>

          <div className="flex items-center justify-between py-1">
            <div>
              <p className="text-sm font-medium text-gray-700">Увімкнути помічника</p>
              <p className="text-xs text-gray-400">Без цього ШІ-помічник не відповідатиме</p>
            </div>
            <label className="relative inline-flex items-center cursor-pointer">
              <input type="checkbox" aria-label="Увімкнути AI-помічника" checked={aiEnabled} onChange={(e) => setAiEnabled(e.target.checked)} className="sr-only peer" />
              <div className="w-9 h-5 bg-gray-200 rounded-full peer peer-checked:bg-yellow-400 peer-focus:ring-2 peer-focus:ring-yellow-200 after:content-[''] after:absolute after:top-0.5 after:start-[2px] after:bg-white after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:after:translate-x-full" />
            </label>
          </div>

          {aiStatus && (
            <div className="text-xs text-gray-500 bg-gray-50 rounded-lg px-3 py-2 flex items-center justify-between">
              <span>Витрати за поточний місяць</span>
              <span className="font-bold text-gray-700">≈ ${aiStatus.usage.cost_usd.toFixed(4)} · {aiStatus.usage.requests} запитів</span>
            </div>
          )}

          <div className="flex gap-2">
            <Button type="button" onClick={saveAiConfig} loading={aiSaving} icon={<Save size={16} />}>
              Зберегти налаштування ШІ
            </Button>
            <Button type="button" variant="secondary" onClick={testAiKey} loading={aiTesting}>
              Перевірити звʼязок
            </Button>
          </div>
          {/* 10.12.2026: DeepSeek V4 Pro — хто відповідає в чаті, ключ і перевірка (AiProviderSettings.tsx). */}
          <AiProviderSettings status={aiStatus} onStatus={setAiStatus} canEdit={currentRole === 'owner' || currentRole === 'admin'} />
          <AiRulesCard canEdit={currentRole === 'owner' || currentRole === 'admin'} />
        </Card>
        )}
        </SettingsSection>

        {/* План B4: рідкісне й небезпечне — внизу вкладки, за окремою кнопкою. */}
        <SettingsRareToggle tabs={['shop', 'copies', 'pc', 'till']} />
        <SettingsSection tab="copies" rare title="Відновлення з хмарної копії"
        hint="Повертає базу з копії. Потрібно лише після поломки комп’ютера або переїзду на новий.">
        {isDesktopRuntime() && <CloudRestoreCard />}
        </SettingsSection>
        {/* 06.12.2026 (власник: «там тільки вибір “автоматично” — це й так зрозуміло»): перемикач показуємо лише там, де
            режим колись поставили вручну, — щоб його можна було повернути на «Автоматично». */}
        {liteModeKeptManually() && (
        <SettingsSection tab="pc" rare title="Полегшений режим старий ПК швидкість анімації"
          hint="Вимикає анімації, щоб програма йшла швидше на слабкому комп’ютері.">
        <LiteModeCard />
        </SettingsSection>
        )}
        {(currentRole === 'owner' || currentRole === 'admin') && (
        <SettingsSection tab="pc" rare title="Журнал відправлених операцій місце в базі стиснути"
          hint="Стискає старі відправлені записи каси (понад 90 днів), щоб база не росла даремно.">
        <OutboxJournalCard />
        </SettingsSection>
        )}
        {/* 27.11.2026 ключі API переїхали в «Сайт», 06.12.2026 (слово власника) — назад сюди, розділ «Постачальники» (вгорі). */}
      </SettingsBody>
      </div>



      {/* ═══════════════════════════════════════════════════════════
           Модальне вікно — Редагування кнопки
         ═══════════════════════════════════════════════════════════ */}
      <Modal
        open={editIdx !== null}
        onClose={() => { setEditIdx(null); setEditItem(null) }}
        title="Редагувати кнопку"
        size="md"
      >
        {editItem && (
          <div className="space-y-4">
            {/* Основні поля */}
            <div className="grid grid-cols-2 gap-3">
              <Input label={editItem.type === 'food_popup' ? 'Код групи *' : 'SKU *'} value={editItem.sku}
                onChange={(e) => setEditItem({ ...editItem, sku: e.target.value })} />
              <Input label="Назва *" value={editItem.label}
                onChange={(e) => setEditItem({ ...editItem, label: e.target.value })} />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <p className="rounded-lg bg-slate-50 p-3 text-sm">Ціна в касі завжди береться з картки товару. Змінюйте її в «Товари».</p>
              <div>
                <label className="block text-xs font-semibold text-gray-500 mb-1">Тип</label>
                <select value={editItem.type ?? 'static'}
                  onChange={(e) => setEditItem({ ...editItem, type: e.target.value as 'static' | 'food_popup' })}
                  className="w-full border border-gray-200 rounded-lg px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-accent bg-white">
                  <option value="static">Товари за артикулом</option>
                  <option value="food_popup">Меню категорій</option>
                </select>
              </div>
            </div>

            {editItem.type === 'food_popup' && <QuickCategoryPicker item={editItem} onChange={setEditItem} />}

            {/* Children (submenu items) */}
            {editItem.type !== 'food_popup' && (
              <div className="border-t border-gray-100 pt-3">
                <div className="flex items-center justify-between mb-2">
                  <label className="text-xs font-semibold text-gray-500">Додаткові товари ({(editItem.children ?? []).length})</label>
                  <button type="button" onClick={() => setAddChildOpen(true)}
                    className="text-xs text-purple-500 hover:text-purple-700 font-semibold flex items-center gap-1 cursor-pointer">
                    <Plus size={12} /> Додати
                  </button>
                </div>
                {(editItem.children ?? []).length === 0 ? (
                  <p className="text-xs text-gray-400 text-center py-3">Немає дочірніх товарів</p>
                ) : (
                  <div className="space-y-1.5">
                    {editItem.children!.map((child, ci) => (
                      <div key={ci} className="flex items-center gap-2 p-2 bg-gray-50 rounded-lg text-sm">
                        <span className="font-medium text-gray-700 flex-1">{child.label}</span>
                        <span className="text-gray-400 text-xs">{child.sku}</span>

                        <button type="button" onClick={() => removeChild(ci)}
                          className="text-red-400 hover:text-red-600 p-1 cursor-pointer"><X size={12} /></button>
                      </div>
                    ))}
                  </div>
                )}

                {/* Inline add child form */}
                {addChildOpen && (
                  <div className="mt-3 p-3 bg-purple-50 rounded-xl border border-purple-100 space-y-2">
                    <div className="grid grid-cols-2 gap-2">
                      <Input label="Назва *" value={childLabel}
                        onChange={(e) => setChildLabel(e.target.value)} autoFocus />
                      <Input label="SKU *" value={childSku}
                        onChange={(e) => setChildSku(e.target.value)} placeholder="Артикул товару" />

                    </div>
                    <div className="flex gap-2">
                      <button type="button" onClick={addChild}
                        className="bg-purple-500 hover:bg-purple-600 text-white font-bold px-3 py-1.5 rounded-lg text-xs transition-colors cursor-pointer">
                        Додати
                      </button>
                      <button type="button" onClick={() => { setAddChildOpen(false); setChildLabel(''); setChildSku('') }}
                        className="text-gray-400 hover:text-gray-600 text-xs font-semibold cursor-pointer">
                        Скасувати
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Save / Cancel */}
            <div className="flex gap-3 pt-2 border-t border-gray-100">
              <Button type="button" onClick={saveEditItem} className="flex-1">Зберегти</Button>
              <Button type="button" variant="secondary" onClick={() => { setEditIdx(null); setEditItem(null) }}>Скасувати</Button>
            </div>
          </div>
        )}
      </Modal>
      </SettingsTabsProvider>
    </Layout>
  )
}

