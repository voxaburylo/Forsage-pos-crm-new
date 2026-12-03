import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
vi.mock('@/lib/api', () => ({ api: { get: vi.fn() } }))
vi.mock('@/components/ui/Toast', () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), warning: vi.fn(), error: vi.fn() }) }))
vi.mock('@/features/products/productApi', () => ({ productApi: { search: vi.fn() } }))
import type { Product } from '@/types/product'
import { articleQuery, brandMatches } from './articleQuery'
import { articleLines, articleListSummary, crossOurs, exactOurs, nameOurs, pickOurs, isArticleQuery, isBareArticle, mentionsArticle, offerPick, resolveArticle, safeToReplaceName, shouldFillFromSku, shouldFillName } from './orderArticleLookup'
import { looksLikeArticle, type SupplierOffer } from './SupplierOfferSuggestions'
import { filledLine } from './useArticleNames'

// 30.11.2026 (власник: «вбиваємо артикул CTR або ман-фільтр W79 — і з бази підтягується назва… щоб ми могли чисто
// копіювати і вставляти артикули»).
const product = (over: Partial<Product>) => ({ id: 'p1', name: 'Фільтр масляний MANN W79 s', sku: 'W79', qty_on_hand: 0, qty_available: 0, retail_price: 25000, purchase_price: 15000, ...over }) as Product
const offer = (over: Partial<SupplierOffer> = {}): SupplierOffer => ({ supplier: 'Омега', supplier_id: 'sup-1', external_id: 'x1', number: 'W79', brand: 'MANN-FILTER',
  name: 'Фільтр оливний двигуна RENAULT LOGAN s', image_url: null, retail_price: 31500, purchase_price: 22000, total_qty: 20, product_id: null,
  stock: [{ warehouse: 'Харків 1', city: 'Харків', qty: 0, days_to_ship: 1 }, { warehouse: 'Київ 6', city: 'Київ', qty: 5, days_to_ship: 2 }], ...over })

describe('an article typed or pasted into the order form brings its name from the base', () => {
  it('recognises an article with the maker’s word, and never a plain name', () => {
    for (const text of ['W79', 'ман W79', 'MANN-FILTER W 79', 'CTR CBKK-10', '0 986 452 041', 'фільтр ман W79']) expect(mentionsArticle(text), text).toBe(true)
    for (const text of ['фільтр масляний', 'Колодки гальмівні передні', '', 'w7', 'масло моторне для двигуна 5w40 синтетика повна']) expect(mentionsArticle(text), text).toBe(false)
    // Таблиця пошуку питає постачальників і для «ман W79» (раніше — лише для чистого артикула).
    expect(looksLikeArticle('фільтр ман W79')).toBe(false)
    expect(isArticleQuery('фільтр ман W79', looksLikeArticle)).toBe(true)
    expect(isArticleQuery('фільтр масляний', looksLikeArticle)).toBe(false)
  })

  it('a pasted list is taken only when every line is an article', () => {
    expect(articleLines('W79\r\nCTR CBKK-10\n\n 0 986 452 041 \n')).toEqual(['W79', 'CTR CBKK-10', '0 986 452 041'])
    expect(articleLines('W79')).toBeNull()
    expect(articleLines('W79\nФільтр масляний Renault Logan — 2 шт')).toBeNull()
    expect(articleLines('Кошик\nW79 2 шт 315 грн\nРазом 630')).toBeNull()
    expect(articleLines(Array.from({ length: 41 }, (_, i) => 'A' + (1000 + i)).join('\n'))).toBeNull()
  })

  it('our own card is matched by the exact number only; the named maker and stock decide between twins', () => {
    const mann = product({ id: 'a', sku: 'W-79', name: 'Фільтр MANN s', qty_available: 0 })
    const other = product({ id: 'b', sku: 'w79', name: 'Фільтр KNECHT s', qty_available: 3 })
    expect(exactOurs('W79', [product({ sku: 'W790' }), product({ sku: 'AUTO-W79' })])).toBeNull()
    expect(exactOurs('W 79', [mann])?.id).toBe('a')
    expect(exactOurs('W79', [mann, other])?.id).toBe('b')
    expect(exactOurs('mann W79', [other, mann])?.id).toBe('a')
  })

  it('takes the supplier’s row that is in stock, from the fastest warehouse that has it', () => {
    expect(offerPick([])).toBeNull()
    const pick = offerPick([offer({ external_id: 'empty', total_qty: 0, stock: [] }), offer()])
    expect(pick?.offer.external_id).toBe('x1')
    expect(pick?.warehouse?.warehouse).toBe('Київ 6')
    expect(offerPick([offer({ total_qty: 0, stock: [] })])?.warehouse).toBeNull()
  })

  it('order of sources: our shelf, then suppliers, then our card without stock, then nothing', async () => {
    const deps = (ours: Product[], offers: SupplierOffer[]) => ({ searchOurs: vi.fn(async () => ours), searchOffers: vi.fn(async () => offers) })
    const onShelf = deps([product({ qty_available: 2 })], [offer()])
    expect((await resolveArticle('ман W79', onShelf)).kind).toBe('ours')
    // У нашій базі шукаємо сам номер, постачальників не питаємо — товар лежить на полиці.
    expect(onShelf.searchOurs).toHaveBeenCalledWith('W79')
    expect(onShelf.searchOffers).not.toHaveBeenCalled()
    expect((await resolveArticle('W79', deps([product({ qty_available: 0 })], [offer()]))).kind).toBe('offer')
    expect((await resolveArticle('W79', deps([product({ qty_available: 0 })], []))).kind).toBe('ours')
    expect(await resolveArticle('W79', deps([], []))).toEqual({ kind: 'none', query: 'W79' })
    // Номер із пробілами шукаємо в нашій базі цілим.
    const spaced = deps([], [])
    await resolveArticle('0 986 452 041', spaced)
    expect(spaced.searchOurs).toHaveBeenCalledWith('0 986 452 041')
    // Немає зв'язку — позиція не губиться і не зупиняє решту.
    const offline = { searchOurs: vi.fn(async () => { throw new Error('offline') }), searchOffers: vi.fn(async () => { throw new Error('offline') }) }
    expect(await resolveArticle('W79', offline)).toEqual({ kind: 'none', query: 'W79', offline: true })
    // …і в підсумку це названо «немає зв'язку», а не «не знайдено».
    expect(articleListSummary([{ kind: 'none', query: 'W79', offline: true }, { kind: 'none', query: 'QQ-404' }]))
      .toBe("Додано позицій: 2. не знайдено — 1 (лишились артикулом, допишіть назву), немає зв'язку з базою постачальників — 1 (лишились артикулом).")
  })

  it('fills a line from the supplier’s row: name with maker and number, supplier, prices; quantity and a typed price stay', () => {
    const now = new Date(2026, 10, 30)
    const empty = { local_key: 'k', name: 'W79', sku: '', qty: '4', sell_price: '0', supplier_id: '', buy_price: '0', source_type: 'supplier' as const }
    void now
    const filled = filledLine(empty, offerPick([offer()])!)
    // Власник 30.11: «не треба складів… замовляти можемо де завгодно» — лише назва, номер і орієнтовна ціна продажу;
    // постачальника, закупку й дату програма не підставляє.
    expect(filled).toMatchObject({ name: 'Фільтр оливний двигуна RENAULT LOGAN s MANN-FILTER W79', sku: 'W79', supplier_id: '',
      qty: '4', sell_price: '315.00', buy_price: '0', source_type: 'supplier' })
    expect(filled).not.toHaveProperty('expected_date')
    expect(filledLine({ ...empty, sell_price: '400' }, offerPick([offer()])!).sell_price).toBe('400')
    // Після підстановки рядок більше не шукається (є артикул); рядок із карткою чи зі звичайною назвою — не чіпаємо.
    expect(shouldFillName(empty)).toBe(true)
    expect(shouldFillName(filled)).toBe(false)
    expect(shouldFillName({ ...empty, product_id: 'p1' })).toBe(false)
    expect(shouldFillName({ ...empty, name: 'Фільтр масляний' })).toBe(false)
  })

  // Повторна перевірка 30.11 (власник: «це наша основна програма… якщо десь буде незручно — величезний мінус»):
  // підстановка не має права зіпсувати рядок, який людина заповнила сама.
  it('never touches a line a person has filled: saved, with a supplier, with a purchase price, or a long name', () => {
    const fresh = { local_key: 'k', name: 'W79', sku: '', qty: '1', sell_price: '0', supplier_id: '', buy_price: '0' }
    expect(shouldFillName(fresh)).toBe(true)
    expect(shouldFillName({ ...fresh, id: 'saved-row' })).toBe(false)
    expect(shouldFillName({ ...fresh, supplier_id: 'sup-1' })).toBe(false)
    expect(shouldFillName({ ...fresh, buy_price: '120,50' })).toBe(false)
    expect(shouldFillName({ ...fresh, name: 'Колодки гальмівні передні TRW GDB1330' })).toBe(false)
  })

  it('a word that is not the maker of the found part means the person typed a name, not an article', () => {
    const pick = offerPick([offer()])!
    // Чистий номер і номер зі словом-виробником (латиницею чи кирилицею) — замінюємо.
    for (const text of ['W79', 'man W79', 'ман W79', 'MANN-FILTER W79']) expect(safeToReplaceName(text, pick), text).toBe(true)
    // «Лампа H7», «Масло 5W40», інший виробник — це назва: не чіпаємо, навіть якщо номер десь збігся.
    for (const text of ['Лампа W79', 'Масло W79', 'bosch W79']) expect(safeToReplaceName(text, pick), text).toBe(false)
    // І про «не знайдено» кажемо лише для чистого номера — на «Лампа H7» програма мовчить.
    expect(isBareArticle('QQ-404')).toBe(true)
    expect(isBareArticle('Лампа H77')).toBe(false)
    expect(brandMatches('MANN-FILTER', ['МАН'])).toBe(true)
    expect(brandMatches('BOSCH', ['МАН'])).toBe(false)
  })

  it('tells what was added and what needs a name', () => {
    expect(articleListSummary([{ kind: 'ours', query: 'a', product: product({}) }, { kind: 'offer', query: 'b', pick: offerPick([offer()])! }, { kind: 'none', query: 'c' }]))
      .toBe('Додано позицій: 3. з нашого складу — 1, від постачальників — 1, не знайдено — 1 (лишились артикулом, допишіть назву).')
  })

  it('the rule for reading an article is the same in the program and on the server', () => {
    const body = (file: string) => { const text = readFileSync(file, 'utf8').replace(/\r\n/g, '\n'); return text.slice(text.indexOf('const key = ')) }
    const web = body(path.join(__dirname, 'articleQuery.ts'))
    const server = body(path.join(__dirname, '..', '..', '..', '..', '..', 'server', 'src', 'services', 'supplierArticleQuery.ts'))
    expect(web).toBe(server)
    expect(articleQuery('фільтр ман W79')).toEqual({ needles: ['ФІЛЬТРМАНW79', 'W79', 'МАНW79'], brands: ['ФІЛЬТР', 'МАН'] })
  })

  it('the form wires it in: the name field of a line and a pasted list', () => {
    const read = (name: string) => readFileSync(path.join(__dirname, name), 'utf8')
    expect(read('OrderLineRow.tsx')).toMatch(/onBlur=\{\(\) => onNameCommitted\?\.\(\)\}/)
    const page = read('OrderFormPage.tsx')
    expect(page).toContain('onNameCommitted={() => { void articleNames.fillLineName(items[idx]) }}')
    expect(page).toContain('if (list && !replacingRef.current && (!isEditableTarget(event.target) || event.target === searchInputRef.current)) {')
    // Платного розпізнавання для списку артикулів немає.
    expect(read('useArticleNames.ts')).not.toMatch(/\/ai\//)
  })

  // 02.12.2026 (власник: «за артикулом не підтягує номенклатуру з бази за крос-номерами»).
  it('a cross number typed in a line brings our card found by that cross', async () => {
    const mann = product({ id: 'p77282', name: 'Фільтр масляний MANN W67/1 s', sku: 'W67/1', qty_on_hand: 3, qty_available: 3 })
    // Пошук каси знайшов картку за крос-номером 4899-14300 (у її артикулі й назві його немає) — беремо її.
    expect(crossOurs('4899-14300', [mann])?.id).toBe('p77282')
    const fill = await resolveArticle('4899-14300', { searchOurs: async () => [mann], searchOffers: async () => [offer()] })
    expect(fill).toMatchObject({ kind: 'ours', product: { id: 'p77282' } })
    // Картка, у назві якої є сам номер, — це не крос, а збіг назви: її рахує exactOurs/пошук, crossOurs не вгадує.
    expect(crossOurs('W79', [product({ sku: 'X1', name: 'Аналог W79 s' })])).toBeNull()
    // Кілька різних карток за кросом: на складі одна — вона; на складі обидві — не вгадуємо.
    const other = product({ id: 'p2', name: 'Фільтр BOSCH s', sku: 'F026', qty_on_hand: 0, qty_available: 0 })
    expect(crossOurs('4899-14300', [mann, other])?.id).toBe('p77282')
    expect(crossOurs('4899-14300', [mann, { ...other, qty_on_hand: 2, qty_available: 2 }])).toBeNull()
    expect(crossOurs('', [mann])).toBeNull()
  })

  it('a card named «… MANN W67/1» with an inner code in the article field is found by W67/1; the one in stock first', async () => {
    const inStock = product({ id: 'p77282', name: 'Фільтр масляний Mazda/Nissan/Subaru/Renault MANN W67/1', sku: '77282', qty_on_hand: 9, qty_available: 9 })
    const emptyExact = product({ id: 'pW', name: 'Фільтр масляний Mazda/Nissan/Subaru/Renault MANN W67/1', sku: 'W67/1', qty_on_hand: 0, qty_available: 0 })
    const lamp = product({ id: 'pL', name: 'Вело-фонарь W676 Type-C', sku: 'W676', qty_on_hand: 4, qty_available: 4 })
    expect(nameOurs('W67/1', [inStock, lamp])?.id).toBe('p77282')
    // Окреме слово: W67 не бере W67/1 і W676.
    expect(nameOurs('W67', [inStock, lamp])).toBeNull()
    // Точний артикул без залишку поступається такій самій картці на складі.
    expect(pickOurs('W67/1', [emptyExact, inStock, lamp])?.id).toBe('p77282')
    expect(pickOurs('W67/1', [emptyExact])?.id).toBe('pW')
    const fill = await resolveArticle('W67/1', { searchOurs: async () => [emptyExact, inStock], searchOffers: async () => { throw new Error('offline') } })
    expect(fill).toMatchObject({ kind: 'ours', product: { id: 'p77282' } })
  })

  it('a line with our card found by its number becomes that card, not a hint', () => {
    const hook = readFileSync(path.join(__dirname, 'useArticleNames.ts'), 'utf8')
    expect(hook).toContain('input.setItems(rows => rows.filter(item => !same(item)))')
    expect(hook).toContain('input.addProduct(fill.product)')
    expect(hook).not.toContain('Додайте його через пошук')
  })

  // 03.12.2026 (власник: «у замовленнях за артикулом не підтягує назву товару»): номер у полі «Артикул / OEM».
  it('a number typed into the article field of a new line brings the name too', () => {
    const row = (over: Partial<{ id: string; name: string; sku: string; product_id: string | null; supplier_id: string; buy_price: string }> = {}) =>
      ({ name: '', sku: 'W67/1', product_id: null, supplier_id: '', buy_price: '0', ...over })
    expect(shouldFillFromSku(row())).toBe(true)
    expect(shouldFillFromSku(row({ name: 'W67/1' }))).toBe(true)
    expect(shouldFillFromSku(row({ sku: 'ман W79' }))).toBe(true)
    // Назву вже вписали, рядок збережений, є картка, постачальник чи закупка — не чіпаємо.
    expect(shouldFillFromSku(row({ name: 'Фільтр масляний s' }))).toBe(false)
    expect(shouldFillFromSku(row({ id: 'saved' }))).toBe(false)
    expect(shouldFillFromSku(row({ product_id: 'p1' }))).toBe(false)
    expect(shouldFillFromSku(row({ supplier_id: 'sup-1' }))).toBe(false)
    expect(shouldFillFromSku(row({ buy_price: '120' }))).toBe(false)
    expect(shouldFillFromSku(row({ sku: '' }))).toBe(false)
    expect(shouldFillFromSku(row({ sku: 'фільтр масляний' }))).toBe(false)
    const read = (name: string) => readFileSync(path.join(__dirname, name), 'utf8')
    expect(read('OrderLineRow.tsx')).toContain('onBlur={() => onSkuCommitted?.()}')
    expect(read('OrderFormPage.tsx')).toContain('onSkuCommitted={() => { void articleNames.fillFromSku(items[idx]) }}')
    expect(read('useArticleNames.ts')).toContain('async function fillFromSku(row: T)')
  })
})
