import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { ReviewProduct } from '@/features/photoAi/photoAiApi'
import { batchSize, BATCH_MAX, checkedIds, photosPerProduct, PER_PRODUCT_MAX, galleryCounts, mergeChecks, readUnchecked, SITE_BATCH_SIZES, toggleProduct, UNCHECKED_KEY, writeUnchecked } from './sitePhotoAiModel'

const product = (id: string, photos: string[]): ReviewProduct => ({ product_id: id, name: 'Товар ' + id + ' s', photos: photos.map(photo => ({ id: photo, url: 'u', thumb_url: 't', source_page: null })) })

// 30.11.2026 (власник: «показуються галереєю, усі вже вибрані галочкою; яка не подобається — знімаю; в кінці „Зберегти“;
// де шукати — категорія або всі, 100, 500, 1000»).
describe('Site → Photo AI gallery', () => {
  const a = product('a', ['a1', 'a2']), b = product('b', ['b1'])

  it('keeps the order of checked photos (the first is the main one) and counts what will be saved', () => {
    const checked = { a1: true, a2: true, b1: true }
    expect(checkedIds(a, checked)).toEqual(['a1', 'a2'])
    expect(checkedIds(a, { ...checked, a1: false })).toEqual(['a2'])
    expect(galleryCounts([a, b], checked)).toEqual({ withPhoto: 2, none: 0 })
    expect(galleryCounts([a, b], { ...checked, b1: false })).toEqual({ withPhoto: 1, none: 1 })
  })

  it('a tap on the name takes all photos of the product off, the next tap puts them back', () => {
    const off = toggleProduct(a, { a1: true, a2: false, b1: true })
    expect(off).toEqual({ a1: false, a2: false, b1: true })
    expect(toggleProduct(a, off)).toEqual({ a1: true, a2: true, b1: true })
  })

  it('the launch sizes are the ones the owner named, and the server accepts them', () => {
    expect([...SITE_BATCH_SIZES]).toEqual([100, 500, 1000])
    const read = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8')
    expect(read('../../../../../server/src/services/photoAi/photoQueue.ts')).toContain('export const BATCH_MAX = 1000')
    expect(read('../../../../../server/src/index.ts')).toContain("app.use('/api/v1/ai/photo-ai/jobs', express.json({ limit: '1mb' }))")
    expect(read('../../../../../server/src/services/photoAi/photoFinds.ts')).toContain('export async function listReview(tenantId: string, limit = 200)')
  })

  it('the tab is in «Сайт → Товари», starts by category, asks before a paid run and never starts from the web', () => {
    const read = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8')
    // 05.12.2026 (пакет 168): пошук фото — перший блок сторінки «Товари → Фото», підвантажується лише розкритим.
    const page = read('./SitePhotosPage.tsx')
    expect(read('./siteSections.ts')).toContain("{ id: 'photos', label: 'Фото' }")
    expect(read('./SitePage.tsx')).toContain("{current === 'photos' && <SitePhotosPage />}")
    expect(page).toContain("open={open.ai} onToggle={toggle('ai')} lazy>")
    expect(page).toContain("const SitePhotoAiTab = lazy(() => import('./SitePhotoAiTab')")
    const tab = read('./SitePhotoAiTab.tsx')
    expect(tab).toContain('collectTillBatch(size, category || undefined)')
    expect(tab).toContain('<ConfirmDialog open={confirming}')
    // 01.12.2026: у вебі запуск через головний ПК (раніше кнопки у вебі не було).
    expect(tab).toContain('const link = useMainPcLink(!desktop)')
    expect(tab).toContain('disabled={!keysReady || !canStart || !size || !perProduct}')
    expect(read('../photoAi/photoAiApply.ts')).toContain('if (!canCollectBatch()) return Promise.resolve([])')
    // Нове фото одразу відмічене; зняту галочку оновлення не повертає.
    // 03.12.2026: нове фото — відмічене, зняте людиною лишається знятим і після перезавантаження (mergeChecks).
    expect(tab).toContain('setChecked(current => mergeChecks(list.products, current, readUnchecked()))')
    expect(read('../photoAi/photoAiApply.ts')).toContain("...(categoryId ? { category_id: categoryId } : {})")
  })
})

// 03.12.2026 (власник: «знімаю галочки, а в кінці, коли фото всі завантажені, всі фото знову виділені, навіть ті, які я зняв»).
describe('unchecked photos survive a page reload', () => {
  const memory = () => { const data = new Map<string, string>(); return { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => { data.set(key, value) }, data } }
  const a = product('a', ['a1', 'a2']), b = product('b', ['b1'])

  it('remembers only what the person unchecked and still sees', () => {
    const store = memory()
    writeUnchecked([a, b], { a1: true, a2: false, b1: false, gone: false }, store)
    expect(JSON.parse(store.data.get(UNCHECKED_KEY)!)).toEqual(['a2', 'b1'])
    expect(readUnchecked(store)).toEqual(['a2', 'b1'])
  })

  it('after a reload new photos come checked, the unchecked ones stay unchecked', () => {
    const c = product('c', ['c1'])
    // Сторінка відкрилась заново: у пам'яті екрана нічого, на пристрої — зняті a2 і b1.
    expect(mergeChecks([a, b, c], {}, ['a2', 'b1'])).toEqual({ a1: true, a2: false, b1: false, c1: true })
    // Зміна людини в цьому сеансі важливіша за запам'ятоване.
    expect(mergeChecks([a], { a2: true }, ['a2'])).toEqual({ a1: true, a2: true })
  })

  it('a broken or missing store does not break the gallery', () => {
    expect(readUnchecked(null)).toEqual([])
    expect(readUnchecked({ getItem: () => '{oops', setItem: () => undefined })).toEqual([])
    expect(() => writeUnchecked([a], { a1: false }, { getItem: () => null, setItem: () => { throw new Error('full') } })).not.toThrow()
  })
})

// 03.12.2026 (власник: «вгорі ручне введення, скільки фото грузити і кількість фото до одного товару»).
describe('typed amounts for a photo search', () => {
  it('how many products: a whole number within 1–1000, else nothing', () => {
    expect(batchSize('250')).toBe(250)
    expect(batchSize(' 1 000 ')).toBe(1000)
    expect(batchSize('5000')).toBe(BATCH_MAX)
    expect(batchSize('0')).toBe(1)
    expect(batchSize('')).toBeNull()
    expect(batchSize('12.5')).toBeNull()
    expect(batchSize('сто')).toBeNull()
  })
  it('photos per product: 1–5 (the server takes no more)', () => {
    expect(photosPerProduct('2')).toBe(2)
    expect(photosPerProduct('9')).toBe(PER_PRODUCT_MAX)
    expect(photosPerProduct('0')).toBe(1)
    expect(photosPerProduct('')).toBeNull()
  })
})
