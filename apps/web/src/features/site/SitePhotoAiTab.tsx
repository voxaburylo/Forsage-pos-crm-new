import { useCallback, useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui'
import { ConfirmDialog } from '@/components/ui/ConfirmDialog'
import { toast } from '@/components/ui/Toast'
import { adminApi } from '@/features/admin/adminApi'
import { productApi } from '@/features/products/productApi'
import { PhotoAiCardModal } from '@/features/photoAi/PhotoAiCardModal'
import { jobText, photoAiApi, worstCaseCalls, type PhotoAiProduct, type PhotoAiStatus, type ReviewProduct } from '@/features/photoAi/photoAiApi'
import { collectTillBatch, hasTillCatalog, runApplyApproved } from '@/features/photoAi/photoAiApply'
import { checkedIds, GALLERY_SIZES, galleryCounts, SITE_BATCH_SIZES, toggleProduct } from './sitePhotoAiModel'

/**
 * «Сайт → Товари → Фото ШІ» (30.11.2026, слово власника: «в сайті є вставити ключ від Serper, але немає меню для роботи з
 * цими фотографіями… показуються галереєю, прогортую швидко, усі вже вибрані галочкою; яка не подобається — знімаю; в
 * кінці натискаю „Зберегти“. Де шукати — вибираю зверху: категорія або всі, 100, 500, 1000»).
 *
 * Сервер і черга ті самі, що й у вікні «Фото ШІ» в «Товарах» (27.11.2026): шукає Serper, перевіряє помічник програми,
 * фото копіюються в наше сховище. Тут — окрема сторінка: запуск за категорією, лічильники, галерея, ручний пошук.
 * Фото з'являються під час роботи — чекати кінця партії не треба. Картку з уже наявним фото програма не чіпає.
 */
const message = (reason: unknown, fallback: string) => reason instanceof Error && reason.message ? reason.message : fallback

export function SitePhotoAiTab() {
  const [status, setStatus] = useState<PhotoAiStatus | null>(null)
  const [error, setError] = useState('')
  const [categories, setCategories] = useState<Array<{ id: string; name: string }>>([])
  const [category, setCategory] = useState('')
  const [size, setSize] = useState<number>(SITE_BATCH_SIZES[0])
  const [mode, setMode] = useState<'review' | 'auto'>('review')
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState('')
  const [review, setReview] = useState<ReviewProduct[]>([])
  const [waiting, setWaiting] = useState(0)
  const [checked, setChecked] = useState<Record<string, boolean>>({})
  const [tile, setTile] = useState<number>(GALLERY_SIZES[1])
  const [note, setNote] = useState('')
  const [query, setQuery] = useState('')
  const [found, setFound] = useState<Array<PhotoAiProduct & { photo: boolean }> | null>(null)
  const [manual, setManual] = useState<(PhotoAiProduct & { photo: boolean }) | null>(null)
  const applying = useRef(false)
  const onTill = hasTillCatalog()

  const applyNow = useCallback(async () => {
    if (applying.current) return
    applying.current = true
    try {
      const result = await runApplyApproved()
      if (result && (result.applied || result.skipped)) setNote(`Поставлено в картки: ${result.applied}` + (result.skipped ? ` · у картці вже було своє фото: ${result.skipped}` : ''))
    } catch { /* наступне оновлення спробує ще раз */ } finally { applying.current = false }
  }, [])

  const load = useCallback(async () => {
    try {
      const data = await photoAiApi.status()
      setStatus(data); setError('')
      if (data.review) {
        const list = await photoAiApi.review()
        setReview(list.products); setWaiting(list.waiting)
        // Нове фото одразу відмічене; зняту людиною галочку оновлення не повертає.
        setChecked(current => { const next = { ...current }; for (const product of list.products) for (const photo of product.photos) if (!(photo.id in next)) next[photo.id] = true; return next })
      } else { setReview([]); setWaiting(0) }
      if (data.unapplied) void applyNow()
    } catch (reason) { setError(message(reason, 'Не вдалося відкрити «Фото ШІ». Потрібен інтернет.')) }
  }, [applyNow])

  useEffect(() => {
    void load()
    const timer = window.setInterval(() => { void load() }, 6_000)
    return () => window.clearInterval(timer)
  }, [load])
  useEffect(() => { adminApi.listCategories().then(answer => setCategories([...(answer.data ?? [])].sort((a, b) => a.name.localeCompare(b.name, 'uk'))), () => setCategories([])) }, [])

  async function start() {
    setBusy('start')
    try {
      const products = await collectTillBatch(size, category || undefined)
      if (!products.length) { toast.error('Товарів без фото, яких ще не шукали за останні 30 днів, тут не знайдено.'); return }
      const started = await photoAiApi.start(mode, products)
      toast.success(`Пошук запущено: ${started.job.total} товарів. Фото з’являтимуться нижче під час роботи.`)
      setConfirming(false)
      await load()
    } catch (reason) { toast.error(message(reason, 'Не вдалося запустити пошук')) } finally { setBusy('') }
  }
  async function change(action: 'stop' | 'resume') {
    if (!status?.job) return
    setBusy(action)
    try { await photoAiApi.change(status.job.id, action); await load() } catch (reason) { toast.error(message(reason, 'Не вдалося')) } finally { setBusy('') }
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
      toast.success(`Збережено: з фото — ${saved}` + (none ? `, без підхожого фото — ${none}` : '') + '. У картки їх ставить головний ПК.')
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
  const ready = Boolean(status?.keys.serper && status.keys.ai)
  const worst = worstCaseCalls(size)
  const counts = galleryCounts(review, checked)
  return (
    <div className="space-y-4" data-site-photo-ai>
      {error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      {!status && !error && <p className="text-sm text-gray-500">Завантаження…</p>}
      {status && !ready && (
        <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
          {!status.keys.serper
            ? 'Спершу вставте ключ Serper.dev: Сайт → Налаштування → «Ключі API» → «Фото ШІ». Без нього шукати нічим.'
            : 'Помічник ШІ вимкнений або немає ключа Anthropic (Налаштування → ШІ). Фото перевіряє саме він.'}
        </p>
      )}

      {status && (
        <section className="grid grid-cols-2 gap-2 sm:grid-cols-4" data-photo-ai-counters>
          {[
            { label: 'На перегляд', value: status.review, hint: 'товарів чекають вашої галочки' },
            { label: 'Чекають картки', value: status.unapplied, hint: 'збережені фото, які головний ПК ще не поставив' },
            { label: 'Поставлено в картки', value: status.applied, hint: 'знайдено автоматично' },
            { label: 'Витрачено за 30 днів', value: '≈ $' + status.usage.usd_month.toFixed(2), hint: `пошук ${status.usage.serper_month}, перевірок фото ${status.usage.ai_month}` },
          ].map(item => (
            <div key={item.label} className="rounded-xl border border-gray-200 bg-white p-3">
              <p className="text-xs text-gray-500">{item.label}</p>
              <p className="text-2xl font-bold tabular-nums text-gray-900">{item.value}</p>
              <p className="text-[11px] leading-tight text-gray-400">{item.hint}</p>
            </div>
          ))}
        </section>
      )}

      {status && (
        <section className="space-y-2 rounded-xl border border-gray-200 bg-white p-3" data-photo-ai-launch>
          <p className="text-sm font-semibold text-gray-900">Пошук фото для товарів без фото</p>
          <p className="text-sm" role="status">{jobText(job)}</p>
          {job && (
            <div className="h-2 overflow-hidden rounded bg-gray-100" aria-hidden>
              <div className="h-full bg-blue-600 transition-all" style={{ width: `${job.total ? Math.round(job.done / job.total * 100) : 0}%` }} />
            </div>
          )}
          {job && <p className="text-xs text-gray-500">У цьому запуску: пошук {job.serper_calls}, перевірок фото {job.ai_calls} (≈ ${job.ai_usd.toFixed(2)}).</p>}
          <div className="flex flex-wrap gap-2">
            {job?.status === 'running' && <Button type="button" size="sm" variant="secondary" loading={busy === 'stop'} onClick={() => void change('stop')}>⏹ Зупинити</Button>}
            {job?.status === 'stopped' && <Button type="button" size="sm" loading={busy === 'resume'} onClick={() => void change('resume')}>▶ Продовжити</Button>}
          </div>
          {note && <p className="text-xs text-green-700">{note}</p>}
          {ready && job?.status !== 'running' && (!onTill ? (
            <p className="text-sm text-gray-600">Запускають пошук на головному ПК: лише каса знає, у яких товарів уже є своє фото. Тут можна стежити за ходом, переглядати знайдене й зберігати.</p>
          ) : (
            <>
              <div className="flex flex-wrap items-end gap-3 text-sm">
                <label className="flex flex-col gap-1">Де шукати
                  <select value={category} onChange={event => { setCategory(event.target.value); setConfirming(false) }} data-photo-ai-category className="min-h-10 rounded-lg border border-gray-300 px-2">
                    <option value="">Усі категорії</option>
                    {categories.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
                  </select>
                </label>
                <label className="flex flex-col gap-1">Скільки товарів
                  <select value={size} onChange={event => { setSize(Number(event.target.value)); setConfirming(false) }} data-photo-ai-size className="min-h-10 rounded-lg border border-gray-300 px-2">
                    {SITE_BATCH_SIZES.map(count => <option key={count} value={count}>{count}</option>)}
                  </select>
                </label>
                <label className="flex min-h-10 items-center gap-1"><input type="radio" name="site-photo-ai-mode" checked={mode === 'review'} onChange={() => setMode('review')} /> показати мені</label>
                <label className="flex min-h-10 items-center gap-1"><input type="radio" name="site-photo-ai-mode" checked={mode === 'auto'} onChange={() => setMode('auto')} /> ставити без перегляду</label>
                <Button type="button" onClick={() => setConfirming(true)} data-photo-ai-start>Почати</Button>
              </div>
              <p className="text-xs text-gray-500">
                Беруться товари без фото, спершу ті, що є на складі. Картку, де фото вже є, програма не чіпає. Товар без підхожого фото не шукаємо знову 30 днів.
                {' '}Черга працює на сервері — екран можна закрити. Орієнтовно 4–8 товарів за хвилину.{status.settings.night_only ? ' Увімкнено «лише вночі»: черга піде з 22:00.' : ''}
              </p>
            </>
          ))}
        </section>
      )}
      <ConfirmDialog open={confirming} onClose={() => setConfirming(false)} onConfirm={start} title="Запустити платний пошук фото?" confirmLabel="Так, почати"
        message={`Товарів: до ${size}. Щонайбільше ${worst.serper} запитів пошуку (Serper.dev) і ${worst.ai} перевірок фото помічником — до ≈ $${worst.usd.toFixed(2)} з рахунку Anthropic. Зазвичай виходить менше: перевірка зупиняється, щойно набрано потрібну кількість фото. Зупинити можна будь-коли.`} />

      <section className="space-y-2 rounded-xl border border-gray-200 bg-white p-3" data-photo-ai-gallery>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm font-semibold text-gray-900">Галерея на перегляд: {review.length}{waiting > review.length ? ` з ${waiting}` : ''} товарів</p>
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-1 text-xs text-gray-500">Розмір
              <select value={tile} onChange={event => setTile(Number(event.target.value))} className="rounded border border-gray-300 px-1 py-1 text-xs">
                {GALLERY_SIZES.map(px => <option key={px} value={px}>{px === GALLERY_SIZES[0] ? 'дрібно' : px === GALLERY_SIZES[1] ? 'середньо' : 'крупно'}</option>)}
              </select>
            </label>
            <Button type="button" loading={busy === 'all'} disabled={!review.length} onClick={() => void saveAll()} data-photo-ai-save-all>Зберегти все ({counts.withPhoto})</Button>
          </div>
        </div>
        {review.length === 0
          ? <p className="py-6 text-center text-sm text-gray-400">{job?.status === 'running' ? 'Шукаю… знайдені фото з’являться тут самі.' : 'Немає фото на перегляд. Запустіть пошук вище.'}</p>
          : (
            <>
              <p className="text-xs text-gray-500">
                Усі фото вже відмічені. Зніміть галочку з того, що не подобається (або торкніться назви — зняти всі фото товару). Перше відмічене стане головним.
                {counts.none ? ` Без жодного фото лишиться товарів: ${counts.none} — їх не шукатимемо 30 днів.` : ''}
              </p>
              <ul className="grid gap-2" style={{ gridTemplateColumns: `repeat(auto-fill, minmax(${tile + 24}px, 1fr))` }}>
                {review.map(product => {
                  const on = checkedIds(product, checked).length
                  return (
                    <li key={product.product_id} data-photo-ai-product={product.product_id} className={`rounded-lg border p-1.5 ${on ? 'border-gray-200 bg-white' : 'border-gray-200 bg-gray-50 opacity-60'}`}>
                      <div className="flex flex-wrap gap-1">
                        {product.photos.map(photo => (
                          <label key={photo.id} className={`relative cursor-pointer rounded border-2 bg-white ${checked[photo.id] ? 'border-blue-600' : 'border-gray-200 opacity-50'}`}>
                            <input type="checkbox" className="absolute left-1 top-1 h-5 w-5" checked={Boolean(checked[photo.id])} aria-label={'Фото для ' + product.name}
                              onChange={event => setChecked(current => ({ ...current, [photo.id]: event.target.checked }))} />
                            <img src={photo.thumb_url} alt="" loading="lazy" style={{ width: tile, height: tile }} className="object-contain" />
                          </label>
                        ))}
                      </div>
                      <button type="button" title={product.name} onClick={() => setChecked(current => toggleProduct(product, current))}
                        className="mt-1 line-clamp-2 w-full break-words text-left text-xs leading-snug text-gray-800 hover:text-blue-700">{product.name}</button>
                    </li>
                  )
                })}
              </ul>
            </>
          )}
      </section>

      <section className="space-y-2 rounded-xl border border-gray-200 bg-white p-3" data-photo-ai-manual>
        <p className="text-sm font-semibold text-gray-900">Ручний пошук для одного товару</p>
        <form className="flex flex-wrap gap-2" onSubmit={event => { event.preventDefault(); void findProducts() }}>
          <input value={query} onChange={event => setQuery(event.target.value)} placeholder="Назва, артикул або штрихкод товару" className="min-h-10 min-w-0 flex-1 rounded-lg border border-gray-300 px-3 text-sm" />
          <Button type="submit" variant="secondary" loading={busy === 'find'} disabled={query.trim().length < 2}>Знайти товар</Button>
        </form>
        {found && (found.length === 0
          ? <p className="text-sm text-gray-500">Товару не знайдено.</p>
          : (
            <ul className="divide-y divide-gray-100">
              {found.map(product => (
                <li key={product.id} className="flex items-center justify-between gap-2 py-1.5">
                  <span className="min-w-0 break-words text-sm">{product.name}{product.sku ? <span className="text-gray-500"> · {product.sku}</span> : null}{product.photo ? <span className="ml-1 rounded bg-gray-100 px-1 text-[11px] text-gray-600">фото є</span> : null}</span>
                  <Button type="button" size="sm" disabled={!ready} onClick={() => setManual(product)}>Шукати фото</Button>
                </li>
              ))}
            </ul>
          ))}
        <p className="text-xs text-gray-500">Пошук для одного товару теж платний: 1 запит Serper і до 8 перевірок фото. Якщо в картці вже є фото, нове його замінить лише після вашого «Зберегти».</p>
      </section>
      {manual && <PhotoAiCardModal open product={manual} hasPhoto={manual.photo} onClose={() => setManual(null)} onSaved={() => { setManual(null); toast.success('Фото збережено в картку'); void load() }} />}
    </div>
  )
}
