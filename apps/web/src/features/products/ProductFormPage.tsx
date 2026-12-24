import { useState, useEffect, useRef } from 'react'
import { useStaffRights } from '@/lib/staffRights'
import { useScopedAction } from '@/hooks/useScopedAction'
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { Save, Wand2 } from 'lucide-react'
import { productApi } from './productApi'
import { pricingApi } from '@/features/admin/pricingApi'
import { adminApi } from '@/features/admin/adminApi'
import { useViewNavigation } from '@/hooks/useViewNavigation'
import { useUnsavedChanges } from '@/hooks/useUnsavedChanges'
import type { Product, ProductFormData } from '@/types/product'
import { kopecksToHryvnia } from '@/types/product'
import { getSpecTemplate } from './productSpecs'
import { ProductPhotoUpload } from './ProductPhotoUpload'
import { ProductDetailsFold } from './ProductDetailsFold'
import { Layout } from '@/components/Layout'
import { Button, Input, Card } from '@/components/ui'
import { toast } from '@/components/ui/Toast'
import { useAuthStore } from '@/stores/authStore'
import { createdProductReference, productEditorPayload, productHasNegativeMargin, productMoneyInput, findSameNameCard, sameNameQuestion, suggestedRetailText } from './productFormModel'
import { ProductReferenceField } from './ProductReferenceField'
import { ProductMarkupButtons } from './ProductMarkupButtons'

const EMPTY: ProductFormData = {
  sku: '', name: '', barcode: '', brand_id: '', category_id: '',
  unit: 'шт', purchase_price: '', retail_price: '',
  qty_on_hand: '0', reorder_point: '0', notes: '', is_active: true,
  is_service: false, storage_bin: '', is_favorite: false, specs: {},
  requires_core_return: false, core_deposit_amount: '', cross_numbers: '',
}

export default function ProductFormPage() {
  const { id } = useParams<{ id: string }>()
  const [searchParams] = useSearchParams()
  return <ProductEditor key={JSON.stringify([id, searchParams.get('clone')])} />
}

export function ProductEditor({ embedded = false, disabled = false, onSaved, onBusyChange, onCancel, productId, wide = !embedded, initial, crossesInCard = false }: {
  embedded?: boolean; disabled?: boolean; onSaved?: (product: Product) => void; onBusyChange?: (busy: boolean) => void
  /** 03.12.2026: картка у вікні (рядок накладної) — «Скасувати» після відкату правок закриває вікно. */
  onCancel?: () => void
  /** 01.12.2026: картка в ревізії — товар задає екран, а не адреса сторінки. */
  productId?: string
  /** 02.12.2026: на ПК фото ліворуч, поля праворуч (окрема сторінка й картка товару; у ревізії — вузько). */
  wide?: boolean
  /** 03.12.2026: нова картка з рядка накладної — назва, артикул, штрихкод, ціни вже вписані. Лише для нової картки. */
  initial?: Partial<ProductFormData>
  /**
   * 09.12.2026 (власник: крос-номери в одному місці): у картці товару номери ведуться окремим блоком унизу сторінки,
   * тож у згорнутому «Опис і характеристики» поля номерів немає. У ревізії й накладній — як було.
   */
  crossesInCard?: boolean
}) {
  const navigate = useNavigate()
  const location = useLocation()
  const { back } = useViewNavigation('/products')
  const routeId = useParams<{ id: string }>().id
  const id = productId ?? routeId
  const [searchParams] = useSearchParams()
  const cloneId = searchParams.get('clone')
  const isEdit = !!id && id !== 'new'

  // Вписане з накладної — початковий стан, а не «зміна»: «Скасувати» повертає до нього, закриття без правок не питає.
  const [start] = useState<ProductFormData>(() => (!isEdit && initial ? { ...EMPTY, ...initial, qty_on_hand: '0' } : EMPTY))
  const [form, setForm] = useState<ProductFormData>(start)
  const [baseline, setBaseline] = useState(() => JSON.stringify(start))
  const [catSearch, setCatSearch] = useState<string | null>(null)
  const [brandSearch, setBrandSearch] = useState<string | null>(null)
  const [loading, setLoading] = useState(isEdit || !!cloneId)
  const [photoPending, setPhotoPending] = useState(false)
  const photoPendingRef = useRef(false)
  // Швидкі відсотки націнки з налаштувань (для випадачки біля ціни).
  const [quickPercents, setQuickPercents] = useState<number[]>([])

  // Закупівельна ціна (маржа) — лише для власника/адміна/кладівника.
  // Касир/менеджер її не бачать (сервер її й не віддає) і НЕ надсилають при
  // збереженні — інакше затерли б реальну закупівлю нулем.
  const role = useAuthStore((s) => (s.session?.user?.app_metadata?.role as string) ?? 'cashier')
  // 24.11.2026: закупівельну ціну бачить роль або той, кому власник увімкнув «Бачить закупівельні ціни».
  const canSeeMargin = useStaffRights().purchase_prices
  const scopeKey = JSON.stringify([id, cloneId, role])
  const writes = useScopedAction(scopeKey)
  const saving = writes.busy
  const dirty = !loading && (JSON.stringify(form) !== baseline || catSearch !== null || brandSearch !== null)
  const guard = useUnsavedChanges(dirty, saving || photoPending)
  useEffect(() => { onBusyChange?.(saving || photoPending || dirty) }, [saving, photoPending, dirty, onBusyChange])
  const barcodeAction = useScopedAction(JSON.stringify([scopeKey, form.barcode]))
  const markupAction = useScopedAction(JSON.stringify([scopeKey, form.purchase_price, form.retail_price, form.category_id]))
  const [referencesReady, setReferencesReady] = useState(false)
  const [referencesError, setReferencesError] = useState<string | null>(null)
  const [referenceReload, setReferenceReload] = useState(0)

  // Категорії та бренди для "креативних" селектів
  const [categories, setCategories] = useState<Array<{ id: string; name: string }>>([])
  const [brands, setBrands] = useState<Array<{ id: string; name: string }>>([])

  // Шаблон характеристик для поточної категорії
  const selectedCatName = categories.find((c) => c.id === form.category_id)?.name ?? ''
  const specTemplate = getSpecTemplate(selectedCatName)

  // Крос-номери, з якими картку відкрили: у ревізії незмінений список не надсилаємо.
  const loadedCrossesRef = useRef('')
  const [crossesFailed, setCrossesFailed] = useState(false)

  useEffect(() => {
    let active = true
    setReferencesReady(false)
    setReferencesError(null)
    Promise.all([
      adminApi.listCategories(),
      adminApi.listBrands(),
    ]).then(([catRes, brandRes]) => {
      if (!active) return
      setCategories(catRes.data)
      setBrands(brandRes.data)
      setReferencesReady(true)
    }).catch(() => { if (active) setReferencesError('Не вдалося завантажити категорії та бренди. Введені дані не втрачено.') })
    adminApi.getSettings()
      .then((r) => { if (active) setQuickPercents(Array.isArray(r.data.quick_percents) ? r.data.quick_percents.filter((n) => Number(n) > 0) : []) })
      .catch(() => {})
    return () => { active = false }
  }, [referenceReload])

  // Розрахунок роздрібної: «За таблицею» (правила націнки) або швидкий відсоток від закупки.
  async function applyRetailMarkup(value: string) {
    if (writes.isBusy() || !canSeeMargin) return
    const attempt = markupAction.begin()
    if (!attempt) return
    try {
      const purchase = productMoneyInput(form.purchase_price, 'Закупівельна ціна')
      if (!purchase) { toast.error('Спершу вкажіть закупівельну ціну'); return }
      if (value === 'table') {
        const res = await pricingApi.autoRetail(purchase, form.category_id || undefined)
        if (!attempt.isCurrent()) return
        if (res.data.retail_price !== null) {
          set('retail_price', suggestedRetailText(res.data.retail_price))
          toast.success('Ціну розраховано за таблицею націнки')
        } else {
          toast.warning('Націнка для цього товару не налаштована')
        }
      } else if (value.startsWith('pct:')) {
        const pct = Number(value.slice(4))
        if (!Number.isFinite(pct) || pct <= 0) throw new Error('Некоректний відсоток націнки')
        set('retail_price', suggestedRetailText(Math.round(purchase * (1 + pct / 100))))
      }
    } catch (error) {
      if (attempt.isCurrent()) toast.error(error instanceof Error ? error.message : 'Помилка розрахунку')
    } finally {
      attempt.finish()
    }
  }

  useEffect(() => {
    if (!isEdit) return
    let active = true
    setLoading(true)
    Promise.all([
      productApi.get(id),
      // 02.12.2026: крос-номери видно й у повній картці з ревізії (блок «Опис, характеристики, крос-номери»).
      // У картці товару збій читання кросів не закриває картку (як було до 02.12): поле кросів лише ховається.
      embedded ? Promise.resolve().then(() => productApi.getCrossNumbers(id)).catch(() => null) : productApi.getCrossNumbers(id),
    ]).then(([{ data }, crossRes]) => {
      if (!active) return
      setCrossesFailed(crossRes === null)
      const next: ProductFormData = {
        sku: data.sku,
        name: data.name,
        barcode: data.barcode ?? '',
        brand_id: data.brand_id ?? '',
        category_id: data.category_id ?? '',
        unit: data.unit as ProductFormData['unit'],
        purchase_price: kopecksToHryvnia(data.purchase_price),
        retail_price: kopecksToHryvnia(data.retail_price),
        qty_on_hand: String(data.qty_on_hand),
        reorder_point: String(data.reorder_point),
        notes: data.notes ?? '',
        is_active: data.is_active,
        is_service: data.is_service ?? false,
        storage_bin: data.storage_bin ?? '',
        is_favorite: data.is_favorite ?? false,
        photo_url: data.photo_url ?? undefined,
        specs: (data.specs as Record<string, string>) ?? {},
        requires_core_return: data.requires_core_return ?? false,
        core_deposit_amount: data.core_deposit_amount ? kopecksToHryvnia(data.core_deposit_amount) : '',
        cross_numbers: (loadedCrossesRef.current = (crossRes?.data ?? []).map((c) => c.number).join(', ')),
      }
      setForm(next)
      setBaseline(JSON.stringify(next))
    }).catch(() => {
      if (!active) return
      toast.error('Не вдалося повністю завантажити товар і крос-номери. Редагування не розпочато.')
      navigate('/products')
    }).finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [id, isEdit, navigate, embedded])

  // Дублювання: /products/new?clone=<id> — копіюємо все, крім унікальних
  // (артикул, штрих-код) та залишку; назву позначаємо «(копія)».
  useEffect(() => {
    if (isEdit || !cloneId) return
    let active = true
    setLoading(true)
    productApi.get(cloneId).then(({ data }) => {
      if (!active) return
      setForm({
        sku: '',
        name: `${data.name} (копія)`,
        barcode: '',
        brand_id: data.brand_id ?? '',
        category_id: data.category_id ?? '',
        unit: data.unit as ProductFormData['unit'],
        purchase_price: kopecksToHryvnia(data.purchase_price),
        retail_price: kopecksToHryvnia(data.retail_price),
        qty_on_hand: '0',
        reorder_point: String(data.reorder_point),
        notes: data.notes ?? '',
        is_active: data.is_active,
        is_service: data.is_service ?? false,
        storage_bin: data.storage_bin ?? '',
        is_favorite: false,
        specs: (data.specs as Record<string, string>) ?? {},
        requires_core_return: data.requires_core_return ?? false,
        core_deposit_amount: data.core_deposit_amount ? kopecksToHryvnia(data.core_deposit_amount) : '',
      })
    }).catch(() => { if (active) toast.error('Не вдалося завантажити товар для копіювання') })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [cloneId, isEdit])

  function set(field: keyof ProductFormData, value: string | boolean) {
    setForm((f) => ({ ...f, [field]: value }))
  }

  async function handleGenerateBarcode() {
    if (writes.isBusy() || loading) return
    const attempt = barcodeAction.begin()
    if (!attempt) return
    try {
      const { data } = await productApi.generateBarcodeOnly()
      if (!attempt.isCurrent()) return
      set('barcode', data.barcode)
      toast.success('Штрих-код згенеровано: ' + data.barcode)
    } catch {
      if (attempt.isCurrent()) toast.error('Не вдалося згенерувати штрих-код')
    } finally {
      attempt.finish()
    }
  }

  async function createReference(kind: 'category' | 'brand') {
    if (loading || !referencesReady || photoPendingRef.current) return
    const name = ((kind === 'category' ? catSearch : brandSearch) ?? '').trim()
    if (!name) return
    const attempt = writes.begin()
    if (!attempt) return
    try {
      const response = kind === 'category' ? await adminApi.createCategory(name) : await adminApi.createBrand(name)
      if (!attempt.isCurrent()) return
      const data = createdProductReference(response)
      if (kind === 'category') {
        setCategories((previous) => [...previous.filter((item) => item.id !== data.id), data])
        set('category_id', data.id)
        setCatSearch(null)
      } else {
        setBrands((previous) => [...previous.filter((item) => item.id !== data.id), data])
        set('brand_id', data.id)
        setBrandSearch(null)
      }
      toast.success(kind === 'category' ? 'Категорію створено' : 'Бренд створено')
    } catch (error) {
      if (attempt.isCurrent()) {
        setReferencesReady(false)
        setReferencesError('Не вдалося підтвердити створення. Спершу оновіть категорії та бренди, щоб перевірити результат. Введені дані не втрачено.')
        toast.error(error instanceof Error ? error.message : 'Помилка')
      }
    } finally {
      attempt.finish()
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (writes.isBusy() || loading) return
    if (!referencesReady) { toast.warning('Спершу дочекайтеся завантаження категорій і брендів'); return }
    if (photoPendingRef.current) { toast.warning('Дочекайтеся завершення додавання фото'); return }
    if (barcodeAction.isBusy() || markupAction.isBusy()) { toast.warning('Дочекайтеся генерації штрихкоду або розрахунку ціни'); return }
    const attempt = writes.begin()
    if (!attempt) return
    try {
      const payload = productEditorPayload(form, canSeeMargin, {
        category: { draft: catSearch, options: categories }, brand: { draft: brandSearch, options: brands },
      })
      const previous = JSON.parse(baseline) as ProductFormData
      const pricesChanged = !isEdit || previous.purchase_price !== form.purchase_price || previous.retail_price !== form.retail_price
      if (canSeeMargin && pricesChanged && productHasNegativeMargin(form.purchase_price, form.retail_price)
        && !window.confirm('Ціна продажу ' + form.retail_price + ' грн нижча за закупку ' + form.purchase_price +
          ' грн. Каса заблокує продаж за цією ціною. Перевірте одиниці й роздільник тисяч. Зберегти таку ціну?')) return
      const submittedForm = { ...form, category_id: payload.category_id ?? '', brand_id: payload.brand_id ?? '' }
      // The existing typed/source-aware cross-number tools below the card own this field.
      // 02.12.2026: у ревізії список кросів надсилаємо лише тоді, коли його справді змінили (інакше картка лишає свої).
      if (embedded && (crossesFailed || form.cross_numbers === loadedCrossesRef.current)) delete payload.cross_numbers

      if (isEdit) {
        const { data } = await productApi.update(id, payload)
        if (!attempt.isCurrent()) return
        setForm(submittedForm)
        setBaseline(JSON.stringify(submittedForm))
        setCatSearch(null); setBrandSearch(null)
        onSaved?.(data)
        if (!attempt.isCurrent()) return
        toast.success('Товар оновлено')
      } else {
        // 26.11.2026 (аудит): дубль за назвою — питаємо до створення; пошук не вдався — не заважаємо зберегти.
        const twin = await findSameNameCard(String(payload.name ?? ''), query => productApi.search(query, 10, { silent: true }))
        if (!attempt.isCurrent()) return
        if (twin && !window.confirm(sameNameQuestion(twin))) return
        const { data } = await productApi.create(payload)
        if (!attempt.isCurrent()) return
        toast.success(`Товар "${data.name}" створено`)
        // 03.12.2026: картка, створена з рядка накладної, одразу привʼязується до цього рядка.
        if (embedded) { setBaseline(JSON.stringify(form)); onSaved?.(data) }
        else {
          // 24.12.2026: після створення — сама картка (етикетка, крос-номери), а не список. «Назад» — туди, звідки прийшли.
          guard.allowLeave()
          navigate(`/products/${data.id}`, { replace: true, state: location.state })
          return
        }
      }
      if (!embedded) { guard.allowLeave(); back() }
    } catch (err) {
      // api.ts вже показав toast — тут тільки логуємо щоб уникнути дублювання
      // Виняток: якщо це не HTTP-помилка (status відсутній), показуємо сами
      if (attempt.isCurrent() && !(err as any).status) {
        toast.error(err instanceof Error ? err.message : 'Помилка збереження')
      }
    } finally {
      attempt.finish()
    }
  }

  if (loading) {
    const indicator = <div className="flex items-center justify-center h-64 text-gray-400 text-sm">Завантаження...</div>
    return embedded ? indicator : <Layout>{indicator}</Layout>
  }

  const content = (
      // 02.12.2026 (власник: «адаптуй вікно товару під комп'ютерні екрани»): на широкому екрані фото — ліворуч,
      // поля — праворуч, замість вузької колонки з порожнім місцем праворуч. Телефон і вбудована картка — як були.
      <div className={embedded ? '' : 'max-w-2xl lg:max-w-5xl'}>
        {!referencesReady && <div role={referencesError ? 'alert' : 'status'} className="mb-3 rounded-lg border p-3 text-sm">
          {referencesError ?? 'Завантаження категорій і брендів...'}
          {referencesError && <Button type="button" variant="secondary" onClick={() => setReferenceReload((value) => value + 1)}>Повторити завантаження</Button>}
        </div>}
        {/* Enter у полі (сканер теж натискає Enter) картку не зберігає — лише кнопка «Зберегти» / «Створити». */}
        <form onSubmit={handleSubmit} onKeyDown={event => {
          if (event.key === 'Enter' && !event.nativeEvent.isComposing && !event.defaultPrevented && event.target instanceof HTMLInputElement) event.preventDefault()
        }}>
          <fieldset disabled={disabled || saving || !referencesReady} className="min-w-0" aria-busy={saving}>
          <Card className={!wide ? 'space-y-5' : 'space-y-5 lg:grid lg:grid-cols-[17rem_minmax(0,1fr)] lg:items-start lg:gap-6 lg:space-y-0'} data-product-form-wide={wide ? '' : undefined}>

            {/* Фото товару. 09.12.2026 (власник): спершу саме фото, під ним маленькі «Файл», «Камера», «Вставити».
                Пошук фото з ШІ в картці не потрібен (слово власника) — він лишився в «Сайт → Товари → Фото». */}
            <div className={wide ? 'lg:sticky lg:top-4' : ''} role="group" aria-label="Фото товару">
              <ProductPhotoUpload
                compact
                key={id ?? cloneId ?? 'new'}
                productId={isEdit ? id : undefined}
                currentPhotoUrl={form.photo_url ?? null}
                onPhotoUrl={(url) => setForm((f) => ({ ...f, photo_url: url ?? '' }))}
                disabled={saving || !referencesReady}
                onBusyChange={(pending) => { photoPendingRef.current = pending; setPhotoPending(pending) }}
                successMessage="Фото додано. Натисніть «Зберегти зміни» або «Створити товар»."
              />
            </div>

            <div className="min-w-0 space-y-5">
            <Input
              label="Артикул *"
              autoFocus={!isEdit && !embedded && window.matchMedia('(pointer: fine)').matches}
              value={form.sku}
              onChange={(e) => set('sku', e.target.value)}
              placeholder="W712, 04465-33471..."
              required
            />

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Штрихкод</label>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={form.barcode}
                  onChange={(e) => set('barcode', e.target.value)}
                  onFocus={(e) => e.currentTarget.select()}
                  aria-label="Штрихкод"
                  placeholder="4006633364515 або відскануйте..."
                  className="flex-1 border border-gray-200 rounded-lg px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-accent min-w-0"
                />
                {/* Є штрихкод — генерувати нічого: кнопка замінювала заводський код внутрішнім (24.12.2026). */}
                {!form.barcode?.trim() && <Button
                  type="button"
                  variant="secondary"
                  onClick={handleGenerateBarcode}
                  loading={barcodeAction.busy}
                  icon={<Wand2 size={15} />}
                  className="shrink-0"
                >
                  Генерувати
                </Button>}
              </div>
            </div>

            <Input
              label="Назва товару *"
              value={form.name}
              onChange={(e) => set('name', e.target.value)}
              placeholder="Фільтр оливний Mann W712"
              required
            />

            {/* Категорія та Бренд зі швидким створенням */}
            <div className="grid grid-cols-2 gap-4">
              <ProductReferenceField label="Категорія" emptyLabel="Без категорії" value={form.category_id} options={categories}
                draft={catSearch} onDraft={setCatSearch} onChange={value => set('category_id', value)} onCreate={() => void createReference('category')} />
              <ProductReferenceField label="Бренд" emptyLabel="Без бренду" value={form.brand_id} options={brands}
                draft={brandSearch} onDraft={setBrandSearch} onChange={value => set('brand_id', value)} onCreate={() => void createReference('brand')} />
            </div>

            <div className={`grid grid-cols-1 gap-4 ${canSeeMargin ? 'sm:grid-cols-3' : 'sm:grid-cols-2'}`}>
              {canSeeMargin && (
                <Input
                  label="Закупівельна ціна (₴)"
                  type="text" inputMode="decimal"
                  value={form.purchase_price}
                  onChange={(e) => set('purchase_price', e.target.value)}
                  placeholder="250.00"
                />
              )}
              <Input
                label="Ціна продажу (₴) *"
                type="text" inputMode="decimal"
                value={form.retail_price}
                onChange={(e) => set('retail_price', e.target.value)}
                placeholder="450.00"
                required
              />
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Одиниця</label>
                <select
                  value={form.unit}
                  onChange={(e) => set('unit', e.target.value)}
                  className="w-full border border-gray-200 rounded-lg px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-accent"
                >
                  {['шт', 'л', 'кг', 'м', 'компл'].map((u) => (
                    <option key={u} value={u}>{u}</option>
                  ))}
                </select>
              </div>
            </div>

            {/* 09.12.2026: розрахунок ціни — кнопками під рядком цін (раніше малий список «▾» біля ціни), поля в рядку рівні. */}
            {canSeeMargin && (
              <ProductMarkupButtons percents={quickPercents} disabled={markupAction.busy} onPick={(value) => void applyRetailMarkup(value)} />
            )}
            {canSeeMargin && productHasNegativeMargin(form.purchase_price, form.retail_price) && (
              <div className="flex items-center gap-1 text-xs text-yellow-700 bg-yellow-50 border border-yellow-200 rounded-md px-2 py-1">
                <span>⚠</span>
                <span>Увага: ціна закупівлі вища за ціну продажу — каса заблокує продаж за цією ціною.</span>
              </div>
            )}

            {/* 09.12.2026 (власник: «поля рівні, без зайвого тексту»): пояснення — у підказці при наведенні, а не рядком під полем. */}
            <div className="grid grid-cols-2 gap-4">
              <Input
                label="Мінімальний залишок"
                type="number" min="0" step="0.001"
                value={form.reorder_point}
                onChange={(e) => set('reorder_point', e.target.value)}
                title="При залишку ≤ цього значення — попередження"
              />
              <Input
                label="Комірка"
                value={form.storage_bin}
                onChange={(e) => set('storage_bin', e.target.value)}
                placeholder="Стелаж A1 / Полиця 3"
                title="Адреса на складі для пошуку"
              />
            </div>


            {/* 02.12.2026 (власник): опис, характеристики й крос-номери — одним згорнутим блоком, щоб не заважали. */}
            <ProductDetailsFold
              notes={form.notes}
              onNotes={(value) => set('notes', value)}
              specs={(form.specs as Record<string, string>) ?? {}}
              onSpecs={(next) => setForm((f) => ({ ...f, specs: next }))}
              specTemplate={specTemplate}
              crossNumbers={form.cross_numbers ?? ''}
              onCrossNumbers={(value) => set('cross_numbers', value)}
              crossesUnavailable={crossesFailed}
              hideCrossNumbers={crossesInCard}
            />

            <details className="rounded-lg border border-gray-200 p-3" data-cash-options>
              <summary className="cursor-pointer text-sm font-semibold text-gray-800">
                Показ на касі та облік
                {!form.is_active && <span className="ml-2 text-red-700">Неактивний</span>}
                {form.is_favorite && <span className="ml-2">Швидкий товар</span>}
                {form.is_service && <span className="ml-2 text-amber-800">Без обліку залишків</span>}
              </summary>
              <div className="mt-3 space-y-3 text-sm text-gray-700">
                <label className="flex items-center gap-3">
                  <input type="checkbox" checked={form.is_active} onChange={e => set('is_active', e.target.checked)}
                    className="h-4 w-4 accent-yellow-400" />
                  Активний товар
                </label>
                <label className="flex items-center gap-3">
                  <input type="checkbox" checked={form.is_favorite} onChange={e => set('is_favorite', e.target.checked)}
                    className="h-4 w-4 accent-yellow-400" />
                  Швидкий товар на касі
                </label>
                <label className="flex items-center gap-3">
                  <input type="checkbox" checked={form.is_service ?? false} onChange={e => set('is_service', e.target.checked)}
                    className="h-4 w-4 accent-blue-400" />
                  Сервісний товар (без обліку залишків)
                </label>
              </div>
            </details>

            {/* 09.12.2026 (власник): «Зберегти / Скасувати» висить унизу екрана лише тоді, коли є що зберегти
                (щось змінено або це нова картка); без змін — звичайний рядок у кінці картки, нічого не закриває. */}
            <div data-product-save-bar={dirty || !isEdit ? 'sticky' : 'static'}
              className={`${dirty || !isEdit ? 'sticky bottom-0 z-10 ' : ''}flex flex-wrap gap-3 border-t border-gray-100 bg-white py-3`}>
              <Button type="submit" loading={saving} disabled={photoPending || barcodeAction.busy || markupAction.busy} icon={<Save size={16} />}>
                {isEdit ? 'Зберегти зміни' : 'Створити товар'}
              </Button>
              <Button type="button" variant="secondary" onClick={() => {
                if (embedded) {
                  if (!dirty || confirm('Скасувати незбережені зміни?')) {
                    setForm(JSON.parse(baseline)); setCatSearch(null); setBrandSearch(null)
                    onCancel?.()
                  }
                } else back()
              }}>
                Скасувати
              </Button>
            </div>
            </div>
          </Card>
          </fieldset>
        </form>
      </div>
  )
  return embedded ? content : <Layout title={isEdit ? 'Картка товару' : 'Новий товар'} onBack={back}>{content}</Layout>
}
