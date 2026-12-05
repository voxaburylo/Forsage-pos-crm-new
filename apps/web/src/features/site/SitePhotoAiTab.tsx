import { useCallback, useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui'
import { ConfirmDialog } from '@/components/ui/ConfirmDialog'
import { toast } from '@/components/ui/Toast'
import { useMainPcLink } from '@/components/TillOnly'
import { adminApi } from '@/features/admin/adminApi'
import { productApi } from '@/features/products/productApi'
import { PhotoAiCardModal } from '@/features/photoAi/PhotoAiCardModal'
import { photoAiApi, worstCaseCalls, type PhotoAiProduct, type PhotoAiStatus, type ReviewProduct } from '@/features/photoAi/photoAiApi'
import { canCollectBatch, collectTillBatch, runApplyApproved } from '@/features/photoAi/photoAiApply'
import { isDesktopRuntime } from '@/lib/desktopBridge'
import { BATCH_MAX, BATCH_MIN, batchSize, checkedIds, GALLERY_SIZES, galleryCounts, mergeChecks, PER_PRODUCT_MAX, PER_PRODUCT_MIN, photosPerProduct, readUnchecked, SITE_BATCH_SIZES, toggleProduct, writeUnchecked } from './sitePhotoAiModel'

/**
 * «Сайт → Товари → Фото ШІ» (30.11.2026; 01.12.2026 — переписано після слів власника «у вебі відкриваю вкладку — там
 * купа всього написано, але нічого не зрозуміло, і сам пошук не працює»).
 *
 * Було: у вебі кнопки запуску не було взагалі (лише довгий напис «запускають на головному ПК»), лічильники й пояснення
 * займали пів екрана. Стало — три кроки зверху вниз:
 *   1. «Знайти фото»: де шукати, скільки, «Почати». У вебі запуск іде через головний ПК (як у «Товарах»).
 *   2. «Перегляньте»: галерея, усе вже відмічено; зняти зайве.
 *   3. «Зберегти все».
 * Решта (ручний пошук одного товару) — згорнуто нижче. Пояснень — по одному рядку.
 */
const message = (reason: unknown, fallback: string) => reason instanceof Error && reason.message ? reason.message : fallback

export function SitePhotoAiTab() {
  const desktop = isDesktopRuntime()
  // У вебі вмикаємо зв'язок із головним ПК: лише через нього видно, у яких товарів уже є фото.
  const link = useMainPcLink(!desktop)
  const [status, setStatus] = useState<PhotoAiStatus | null>(null)
  const [error, setError] = useState('')
  const [categories, setCategories] = useState<Array<{ id: string; name: string }>>([])
  const [category, setCategory] = useState('')
  // 03.12.2026 (власник: «ручне введення, скільки товарів шукати і скільки фото до одного товару»).
  const [sizeText, setSizeText] = useState<string>(String(SITE_BATCH_SIZES[0]))
  // Поле «Фото на товар»: доки людина нічого не ввела — збережене налаштування сервера.
  const [perTyped, setPerText] = useState<string | null>(null)
  const perText = perTyped ?? (status ? String(status.settings.photos_per_product) : '')
  const size = batchSize(sizeText) ?? 0
  const perProduct = photosPerProduct(perText)
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState('')
  const [review, setReview] = useState<ReviewProduct[]>([])
  const [checked, setChecked] = useState<Record<string, boolean>>({})
  const [tile, setTile] = useState<number>(GALLERY_SIZES[1])
  const [manualOpen, setManualOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [found, setFound] = useState<Array<PhotoAiProduct & { photo: boolean }> | null>(null)
  const [manual, setManual] = useState<(PhotoAiProduct & { photo: boolean }) | null>(null)
  const applying = useRef(false)
  const canStart = canCollectBatch()

  const load = useCallback(async () => {
    try {
      const data = await photoAiApi.status()
      setStatus(data); setError('')
      if (data.review) {
        const list = await photoAiApi.review()
        setReview(list.products)
        // Нове фото одразу відмічене; зняту людиною галочку оновлення не повертає — навіть після перезавантаження сторінки.
        setChecked(current => mergeChecks(list.products, current, readUnchecked()))
      } else setReview([])
      // Збережені фото ставить у картки головний ПК (у програмі на ньому — одразу; інакше — сам протягом 10 хвилин).
      if (data.unapplied && !applying.current) {
        applying.current = true
        void runApplyApproved().catch(() => undefined).finally(() => { applying.current = false })
      }
    } catch (reason) { setError(message(reason, 'Не вдалося відкрити «Фото ШІ». Потрібен інтернет.')) }
  }, [setChecked])

  useEffect(() => {
    void load()
    const timer = window.setInterval(() => { void load() }, 6_000)
    return () => window.clearInterval(timer)
  }, [load])
  // Зняті галочки пам’ятає пристрій (sitePhotoAiModel.ts): сторінка могла перезавантажитись, поки йде пошук.
  useEffect(() => { if (review.length) writeUnchecked(review, checked) }, [review, checked])
  useEffect(() => { adminApi.listCategories().then(answer => setCategories([...(answer.data ?? [])].sort((a, b) => a.name.localeCompare(b.name, 'uk'))), () => setCategories([])) }, [link.ready])

  async function start() {
    setBusy('start')
    try {
      // Скільки фото на товар — налаштування сервера; міняємо його лише коли людина ввела інше число.
      if (status && perProduct && perProduct !== status.settings.photos_per_product) await photoAiApi.saveSettings({ ...status.settings, photos_per_product: perProduct })
      const products = await collectTillBatch(size, category || undefined)
      if (!products.length) { toast.error('Тут немає товарів без фото, яких ще не шукали за останні 30 днів.'); return }
      const started = await photoAiApi.start('review', products)
      toast.success(`Шукаю фото для ${started.job.total} товарів. Знайдене з’являтиметься нижче.`)
      setConfirming(false)
      await load()
    } catch (reason) { toast.error(message(reason, 'Не вдалося почати пошук')) } finally { setBusy('') }
  }
  async function stop() {
    if (!status?.job) return
    setBusy('stop')
    try { await photoAiApi.change(status.job.id, status.job.status === 'running' ? 'stop' : 'resume'); await load() }
    catch (reason) { toast.error(message(reason, 'Не вдалося')) } finally { setBusy('') }
  }
  /** «Зберегти все»: відмічені фото — у картки; товар, де зняли всі галочки, — «немає підхожого фото». */
  async function saveAll() {
    setBusy('all')
    let saved = 0, none = 0
    try {
      for (const product of review) {
        const approve = checkedIds(product, checked)
        await photoAiApi.decide(product.product_id, approve)
        if (approve.length) saved += 1; else none += 1
      }
      toast.success(`Збережено фото для ${saved} товарів` + (none ? `, без фото лишилось ${none}` : '') + '.')
    } catch (reason) { toast.error(message(reason, 'Не все вдалося зберегти — список оновлено')) } finally { setBusy(''); await load() }
  }
  async function findProducts() {
    const text = query.trim()
    if (text.length < 2) return
    setBusy('find')
    try {
      const answer = await productApi.search(text, 12)
      setFound((answer.data ?? []).map(product => ({ id: product.id, name: product.name, sku: product.sku ?? null, brand: (product as { brand?: { name?: string | null } | null }).brand?.name ?? null, photo: Boolean(product.photo_url) })))
    } catch (reason) { toast.error(message(reason, 'Пошук товару не вдався')) } finally { setBusy('') }
  }

  const job = status?.job ?? null
  const running = job?.status === 'running'
  const keysReady = Boolean(status?.keys.serper && status.keys.ai)
  const worst = worstCaseCalls(size)
  const counts = galleryCounts(review, checked)
  const startHint = !status ? '' : !status.keys.serper ? 'Немає ключа Serper: Сайт → Налаштування → «Ключі й доступ».'
    : !status.keys.ai ? 'Помічник ШІ вимкнений або без ключа (Налаштування → ШІ).'
    : !canStart ? (link.state === 'checking' ? 'Підключаюсь до головного ПК…' : 'Головний ПК не на зв’язку — запустити пошук зараз не можна.')
    : ''
  return (
    <div className="space-y-3" data-site-photo-ai>
      {error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      {!status && !error && <p className="text-sm text-gray-500">Завантаження…</p>}

      {status && (
        <section className="rounded-xl border border-gray-200 bg-white p-3" data-photo-ai-launch>
          <p className="text-base font-semibold text-gray-900">1. Знайти фото для товарів без фото</p>
          {running ? (
            <div className="mt-2 space-y-2" role="status">
              <p className="text-sm">Шукаю: готово <b>{job.done}</b> з <b>{job.total}</b>, знайдено фото для <b>{job.found}</b>. Можна закрити екран — пошук іде далі.</p>
              <div className="h-2 overflow-hidden rounded bg-gray-100" aria-hidden><div className="h-full bg-blue-600 transition-all" style={{ width: `${job.total ? Math.round(job.done / job.total * 100) : 0}%` }} /></div>
              <Button type="button" size="sm" variant="secondary" loading={busy === 'stop'} onClick={() => void stop()}>Зупинити</Button>
            </div>
          ) : (
            <div className="mt-2 flex flex-wrap items-end gap-2">
              <label className="flex flex-col text-xs text-gray-600">Де шукати
                <select value={category} onChange={event => setCategory(event.target.value)} data-photo-ai-category className="mt-0.5 min-h-11 rounded-lg border border-gray-300 px-2 text-sm text-gray-900">
                  <option value="">Усі категорії</option>
                  {categories.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
                </select>
              </label>
              <label className="flex flex-col text-xs text-gray-600">Скільки товарів
                <input type="number" inputMode="numeric" min={BATCH_MIN} max={BATCH_MAX} step={1} value={sizeText} onChange={event => setSizeText(event.target.value)}
                  onBlur={() => { const n = batchSize(sizeText); if (n) setSizeText(String(n)) }} list="photo-ai-sizes" data-photo-ai-size
                  className="mt-0.5 min-h-11 w-24 rounded-lg border border-gray-300 px-2 text-sm text-gray-900" />
                <datalist id="photo-ai-sizes">{SITE_BATCH_SIZES.map(count => <option key={count} value={count} />)}</datalist>
              </label>
              <label className="flex flex-col text-xs text-gray-600">Фото на товар
                <input type="number" inputMode="numeric" min={PER_PRODUCT_MIN} max={PER_PRODUCT_MAX} step={1} value={perText} onChange={event => setPerText(event.target.value)}
                  onBlur={() => { const n = photosPerProduct(perText); if (n) setPerText(String(n)) }} data-photo-ai-per-product
                  className="mt-0.5 min-h-11 w-20 rounded-lg border border-gray-300 px-2 text-sm text-gray-900" />
              </label>
              <Button type="button" className="min-h-11" disabled={!keysReady || !canStart || !size || !perProduct} onClick={() => setConfirming(true)} data-photo-ai-start>Почати</Button>
              {job?.status === 'stopped' && job.done < job.total && <Button type="button" variant="secondary" className="min-h-11" loading={busy === 'stop'} onClick={() => void stop()}>Продовжити попередній ({job.done} з {job.total})</Button>}
            </div>
          )}
          {/* 03.12.2026: поки пошук іде на сервері, «головний ПК не на зв’язку» нічого не означає — не показуємо. */}
          {startHint && !running && <p className="mt-2 text-sm text-amber-800" data-photo-ai-hint>{startHint}</p>}
          {job?.stop_text && !running && <p className="mt-2 text-sm text-amber-800">{job.stop_text}</p>}
        </section>
      )}
      <ConfirmDialog open={confirming} onClose={() => setConfirming(false)} onConfirm={start} title="Почати платний пошук фото?" confirmLabel="Так, почати"
        message={`До ${size} товарів, до ${perProduct ?? '?'} фото на товар. Найбільше — ${worst.serper} запитів Serper і ${worst.ai} перевірок фото помічником (до ≈ $${worst.usd.toFixed(2)}). Зазвичай менше. Зупинити можна будь-коли.`} />

      {status && (
        <section className="rounded-xl border border-gray-200 bg-white p-3" data-photo-ai-gallery>
          {/* 03.12.2026 (власник: «Фото ШІ явно незручно»): заголовок із «Зберегти все» лишається вгорі при гортанні довгого
              списку — не треба повертатись нагору, щоб зберегти. */}
          <div className="sticky top-0 z-10 -mx-3 -mt-3 flex flex-wrap items-center justify-between gap-2 rounded-t-xl bg-white/95 px-3 pb-2 pt-3 backdrop-blur" data-photo-ai-gallery-head>
            <p className="text-base font-semibold text-gray-900">2. Перегляньте знайдене{review.length ? ` (${review.length})` : ''}</p>
            {review.length > 0 && (
              <div className="flex items-center gap-2">
                <select value={tile} onChange={event => setTile(Number(event.target.value))} aria-label="Розмір фото" className="min-h-9 rounded border border-gray-300 px-1 text-xs">
                  {GALLERY_SIZES.map(px => <option key={px} value={px}>{px === GALLERY_SIZES[0] ? 'дрібно' : px === GALLERY_SIZES[1] ? 'середньо' : 'крупно'}</option>)}
                </select>
                <Button type="button" className="min-h-11" loading={busy === 'all'} onClick={() => void saveAll()} data-photo-ai-save-all>3. Зберегти все ({counts.withPhoto})</Button>
              </div>
            )}
          </div>
          {review.length === 0
            ? <p className="py-4 text-center text-sm text-gray-400">{running ? 'Шукаю… фото з’являться тут самі.' : 'Поки нічого. Натисніть «Почати» вище.'}</p>
            : (
              <>
                <p className="mt-1 text-xs text-gray-500">Усе вже відмічено. Зніміть галочку з того, що не подобається. Натиск на назву — прибрати весь товар.</p>
                {/* 03.12.2026: назва товару — НАД його фото, фото — в один ряд (було: фото стовпчиком у вузькій картці,
                    назва внизу — незрозуміло, чиє фото). Картки — у дві колонки на ПК (три фото вміщаються в ряд), одна на телефоні. */}
                <ul className="mt-2 grid gap-2 lg:grid-cols-2">
                  {review.map(product => {
                    const on = checkedIds(product, checked).length
                    return (
                      <li key={product.product_id} data-photo-ai-product={product.product_id} className={`rounded-lg border p-2 ${on ? 'border-gray-200 bg-white' : 'border-gray-200 bg-gray-50 opacity-60'}`}>
                        <button type="button" title={product.name} onClick={() => setChecked(current => toggleProduct(product, current))} data-photo-ai-product-name
                          className="mb-1.5 flex w-full items-start justify-between gap-2 text-left text-sm font-medium leading-snug text-gray-900 hover:text-blue-700">
                          {/* 03.12.2026 (власник: «опис не завжди повний, немає артикула»): повна назва без обрізання й артикул. */}
                          <span className="min-w-0 break-words">{product.name}{product.sku ? <span className="mt-0.5 block font-mono text-xs font-normal text-gray-600" data-photo-ai-sku>арт. {product.sku}</span> : null}</span>
                          <span className="shrink-0 text-xs font-normal text-gray-500">{on} з {product.photos.length}</span>
                        </button>
                        <div className="flex flex-wrap gap-1">
                          {product.photos.map(photo => (
                            <label key={photo.id} className={`relative cursor-pointer rounded border-2 bg-white ${checked[photo.id] ? 'border-blue-600' : 'border-gray-200 opacity-50'}`}>
                              <input type="checkbox" className="absolute left-1 top-1 h-5 w-5" checked={Boolean(checked[photo.id])} aria-label={'Фото для ' + product.name}
                                onChange={event => setChecked(current => ({ ...current, [photo.id]: event.target.checked }))} />
                              <img src={photo.thumb_url} alt="" loading="lazy" style={{ width: tile, height: tile }} className="object-contain" />
                            </label>
                          ))}
                        </div>
                      </li>
                    )
                  })}
                </ul>
                {/* 03.12.2026 (власник: «у самому кінці немає кнопки Зберегти — треба щоразу підніматись угору»). */}
                <div className="mt-3 flex justify-end" data-photo-ai-save-bottom>
                  <Button type="button" className="min-h-11 w-full sm:w-auto" loading={busy === 'all'} onClick={() => void saveAll()}>Зберегти все ({counts.withPhoto})</Button>
                </div>
              </>
            )}
        </section>
      )}

      {status && (
        <section className="rounded-xl border border-gray-200 bg-white p-3" data-photo-ai-manual>
          <button type="button" onClick={() => setManualOpen(open => !open)} aria-expanded={manualOpen} className="text-sm font-medium text-blue-700">
            {manualOpen ? '▾' : '▸'} Знайти фото для одного товару
          </button>
          {manualOpen && (
            <div className="mt-2 space-y-2">
              <form className="flex flex-wrap gap-2" onSubmit={event => { event.preventDefault(); void findProducts() }}>
                <input value={query} onChange={event => setQuery(event.target.value)} placeholder="Назва, артикул або штрихкод" className="min-h-11 min-w-0 flex-1 rounded-lg border border-gray-300 px-3 text-sm" />
                <Button type="submit" variant="secondary" className="min-h-11" loading={busy === 'find'} disabled={query.trim().length < 2}>Знайти товар</Button>
              </form>
              {found && (found.length === 0
                ? <p className="text-sm text-gray-500">Товару не знайдено.</p>
                : (
                  <ul className="divide-y divide-gray-100">
                    {found.map(product => (
                      <li key={product.id} className="flex items-center justify-between gap-2 py-1.5">
                        <span className="min-w-0 break-words text-sm">{product.name}{product.sku ? <span className="text-gray-500"> · {product.sku}</span> : null}{product.photo ? <span className="ml-1 rounded bg-gray-100 px-1 text-[11px] text-gray-600">фото є</span> : null}</span>
                        <Button type="button" size="sm" disabled={!keysReady} onClick={() => setManual(product)}>Шукати фото</Button>
                      </li>
                    ))}
                  </ul>
                ))}
            </div>
          )}
        </section>
      )}
      {status && <p className="text-xs text-gray-400" data-photo-ai-counters>Поставлено в картки: {status.applied} · чекають картки: {status.unapplied} · витрачено за 30 днів ≈ ${status.usage.usd_month.toFixed(2)}</p>}
      {manual && <PhotoAiCardModal open product={manual} hasPhoto={manual.photo} onClose={() => setManual(null)} onSaved={() => { setManual(null); toast.success('Фото збережено в картку'); void load() }} />}
    </div>
  )
}
