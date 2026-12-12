import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
vi.mock('@/lib/api', () => ({ api: { get: vi.fn() } }))
vi.mock('@/components/ui/Toast', () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), warning: vi.fn(), error: vi.fn() }) }))
vi.mock('@/features/products/productApi', () => ({ productApi: { search: vi.fn() } }))
import type { Product } from '@/types/product'
import { articleQuery, brandMatches } from './articleQuery'
import { articleLines, articleListSummary, createArticleMemory, crossOurs, exactOurs, gluedNumber, nameOurs, noneMessage, oursMessage, pickOurs, isArticleQuery, isBareArticle, mentionsArticle, resolveArticle, safeToReplaceName, shelfAnalog } from './orderArticleLookup'
import { clearedLinePatch, linesWithRefillCard, missedLinePatch, refillOfferPatch, refillQuery } from './orderLineRefill'
import { bestOfferPick, sameSupplierName } from './orderSupplierRank'
import { looksLikeArticle, type SupplierOffer } from './SupplierOfferSuggestions'

/** Товар постачальника для рядка з номером W79 (усі приклади нижче — про цей номер). */
const offerPick = (offers: SupplierOffer[]) => bestOfferPick('W79', offers)

// 30.11.2026 (власник: «вбиваємо артикул CTR або ман-фільтр W79 — і з бази підтягується назва… щоб ми могли чисто
// копіювати і вставляти артикули»).
const product = (over: Partial<Product>) => ({ id: 'p1', name: 'Фільтр масляний MANN W79 s', sku: 'W79', qty_on_hand: 0, qty_available: 0, retail_price: 25000, purchase_price: 15000, ...over }) as Product
const offer = (over: Partial<SupplierOffer> = {}): SupplierOffer => ({ supplier: 'Омега', supplier_id: 'sup-1', external_id: 'x1', number: 'W79', brand: 'MANN-FILTER',
  name: 'Фільтр оливний двигуна RENAULT LOGAN s', image_url: null, retail_price: 31500, purchase_price: 22000, total_qty: 20, product_id: null,
  stock: [{ warehouse: 'Харків 1', city: 'Харків', qty: 0, days_to_ship: 1 }, { warehouse: 'Київ 6', city: 'Київ', qty: 5, days_to_ship: 2 }], ...over })

describe('an article typed or pasted into the order form brings its name from the base', () => {
  it('keeps every digit group through local search, pasted lists and supplier selection', async () => {
    const short = offer({ number: '115', brand: 'BBCR', retail_price: 38500 })
    const full = offer({ number: '115 481', brand: 'SACHS', retail_price: 296500 })
    const partialCard = product({ sku: '115', name: 'BBCR 115', qty_on_hand: 3, cross_numbers_count: 0 })
    for (const query of ['115 481', '115481', 'SACHS 115 481', '115 481 SACHS']) {
      const deps = { searchOurs: async () => [partialCard], searchOffers: async () => [short, full] }
      expect(await resolveArticle(query, deps)).toMatchObject({ kind: 'offer', pick: { offer: full } })
      expect(await resolveArticle(query, { ...deps, searchOffers: async () => [short] })).toMatchObject({ kind: 'none' })
    }
    expect(bestOfferPick('SACHS 115 481', [{ ...short, number: '115481' }, full])?.offer).toBe(full)
    expect(bestOfferPick('0 986 452 041', [offer({ number: '452041' }), offer({ number: '986' })])).toBeNull()
  })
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

  it('takes the supplier’s row that is in stock, from the warehouse that has it', () => {
    expect(offerPick([])).toBeNull()
    const pick = offerPick([offer({ external_id: 'empty', total_qty: 0, stock: [] }), offer()])
    expect(pick?.offer.external_id).toBe('x1')
    expect(pick?.warehouse?.warehouse).toBe('Київ 6')
    expect(offerPick([offer({ total_qty: 0, stock: [] })])?.warehouse).toBeNull()
  })

  // 05.12.2026 (пакет 167, власник: «підтягує все з Автотехнікса, Омегу не дає»).
  it('the line takes only the part with that very number: the cheapest, Omega at the same price, never a foreign analog', async () => {
    const omega = offer({ supplier: 'Омега', external_id: 'o', retail_price: 32000, total_qty: 3, stock: [{ warehouse: 'Київ 3', city: null, qty: 3, days_to_ship: null }] })
    const autotech = offer({ supplier: 'Автотехнікс', external_id: 'a', retail_price: 32000, total_qty: 40, stock: [{ warehouse: 'КИЕВ1', city: null, qty: 40, days_to_ship: 2 }] })
    // Однакова ціна: раніше вирішував строк (він є лише в Автотехнікса) — тепер першою йде Омега.
    expect(bestOfferPick('W79', [autotech, omega])?.offer.supplier).toBe('Омега')
    // Дешевший — дешевший, хоч чий.
    expect(bestOfferPick('W79', [omega, { ...autotech, retail_price: 31000 }])?.offer.supplier).toBe('Автотехнікс')
    // Немає в наявності в Омеги — беремо того, в кого є.
    expect(bestOfferPick('W79', [{ ...omega, total_qty: 0, stock: [] }, autotech])?.offer.supplier).toBe('Автотехнікс')
    // Склад — де товару більше, а не де швидше.
    const two = offer({ stock: [{ warehouse: 'Харків 1', city: null, qty: 2, days_to_ship: 1 }, { warehouse: 'Київ 6', city: null, qty: 9, days_to_ship: 3 }] })
    expect(bestOfferPick('ман W79', [two])?.warehouse?.warehouse).toBe('Київ 6')
    // За номером авто постачальник віддав свої аналоги (інші номери): у рядок їх не ставимо, кажемо про стрілку аналогів.
    const analog = offer({ supplier: 'Автотехнікс', external_id: 'an', number: 'OC 90', brand: 'MAHLE' })
    expect(bestOfferPick('15208-65F0A', [analog])).toBeNull()
    const fill = await resolveArticle('15208-65F0A', { searchOurs: async () => [], searchOffers: async () => [analog] })
    expect(fill).toEqual({ kind: 'none', query: '15208-65F0A', analogs: true })
    expect(noneMessage(fill as { query: string; analogs: boolean }, '')).toContain('є аналоги — стрілка зліва від назви')
    expect(sameSupplierName('GPL', 'Гпл')).toBe(true)
    expect(sameSupplierName('Омега', 'omega')).toBe(true)
    expect(sameSupplierName('Омега', 'Автотехнікс')).toBe(false)
    expect(sameSupplierName('', '')).toBe(false)
  })

  it('order of sources: our card from the till (in stock or not), then suppliers, then nothing', async () => {
    const deps = (ours: Product[], offers: SupplierOffer[]) => ({ searchOurs: vi.fn(async () => ours), searchOffers: vi.fn(async () => offers) })
    const onShelf = deps([product({ qty_available: 2 })], [offer()])
    expect((await resolveArticle('ман W79', onShelf)).kind).toBe('ours')
    // У нашій базі шукаємо сам номер, постачальників не питаємо — товар лежить на полиці.
    expect(onShelf.searchOurs).toHaveBeenCalledWith('W79')
    expect(onShelf.searchOffers).not.toHaveBeenCalled()
    // 04.12.2026 (власник: «має брати інформацію з каси, не з сервера»): наша картка без залишку — теж одразу з каси;
    // раніше спершу чекали сервер і ставили товар постачальника замість своєї картки.
    const noStock = deps([product({ qty_available: 0 })], [offer()])
    expect(await resolveArticle('W79', noStock)).toMatchObject({ kind: 'ours', product: { id: 'p1' } })
    expect(noStock.searchOffers).not.toHaveBeenCalled()
    // Нашої картки немає — тоді постачальники.
    const supplierOnly = deps([], [offer()])
    expect((await resolveArticle('W79', supplierOnly)).kind).toBe('offer')
    expect(supplierOnly.searchOffers).toHaveBeenCalledWith('W79')
    expect(await resolveArticle('W79', deps([], []))).toEqual({ kind: 'none', query: 'W79' })
    // Номер із пробілами шукаємо в нашій базі цілим.
    const spaced = deps([], [])
    await resolveArticle('0 986 452 041', spaced)
    expect(spaced.searchOurs).toHaveBeenCalledWith('0 986 452 041')
    // Не відповіла каса — це не «не знайдено»: наш склад не перевірено, позиція не губиться і не зупиняє решту.
    const offline = { searchOurs: vi.fn(async () => { throw new Error('offline') }), searchOffers: vi.fn(async () => { throw new Error('offline') }) }
    expect(await resolveArticle('W79', offline)).toEqual({ kind: 'none', query: 'W79', offline: true, noTill: true })
    expect(await resolveArticle('W79', { searchOurs: async () => { throw new Error('lan') }, searchOffers: async () => [] })).toEqual({ kind: 'none', query: 'W79', offline: true, noTill: true })
    // Каса відповіла «немає», а сервер постачальників мовчить — «немає зв'язку з базою постачальників».
    expect(await resolveArticle('W79', { searchOurs: async () => [], searchOffers: async () => { throw new Error('offline') } })).toEqual({ kind: 'none', query: 'W79', offline: true })
    // …і в підсумку це названо як є, а не «не знайдено».
    expect(articleListSummary([{ kind: 'none', query: 'W79', offline: true }, { kind: 'none', query: 'QQ-404' }, { kind: 'none', query: 'OC90', offline: true, noTill: true }]))
      .toBe("Додано позицій: 3. не знайдено — 1 (лишились артикулом, допишіть назву), немає зв'язку з базою постачальників — 1 (лишились артикулом), каса не відповіла — 1 (лишились артикулом, наш склад не перевірено).")
    expect(noneMessage({ query: 'W79', offline: true, noTill: true }, 'в базі постачальників')).toBe('Каса не відповіла на пошук «W79» — наш склад не перевірено. Спробуйте ще раз.')
    expect(noneMessage({ query: 'W79', offline: true }, 'в базі постачальників')).toContain("Немає зв'язку з базою постачальників")
    expect(noneMessage({ query: 'W79' }, 'ні на складі, ні в базі постачальників')).toBe('«W79» не знайдено ні на складі, ні в базі постачальників — допишіть назву вручну.')
  })

  // 04.12.2026 (власник: «в замовленнях за артикулом не підтягує нічого… там був сальник Кортеко. Він має брати
  // інформацію з каси, не з сервера»). Картки — як у базі каси (перевірено на копії): назви й артикули справжні.
  describe('Corteco seals: the card of the till is taken by its own number', () => {
    const c87823 = product({ id: 'c87823', sku: '87823', name: 'Сальник коленвала Перед 2101-07/2121 (56*40*7) Corteco12011455', qty_on_hand: 0, qty_available: 0 })
    const elring059 = product({ matched_cross_number: '12011455', id: 'e059', sku: '059.790', name: 'Сальник коленвала Перед 2101-07/2121 (56*40*7) Elring 059.790', qty_on_hand: 1, qty_available: 1 })
    const c20011244 = product({ id: 'c2001', sku: '20011244B', name: 'Сальник распредвала Ланос 1.5, Лачетти, Нубира, Эванда 1.8-2.0 Corteco 20011244B', qty_on_hand: 0, qty_available: 0 })
    const elring79025 = product({ matched_cross_number: '20011244B', id: 'e79025', sku: '79025', name: 'Сальник распредвала Lanos 1.5/Lacetti 1.5 (35*48*7 ) Elring 505.730', qty_on_hand: 7, qty_available: 7 })
    const c87514 = product({ id: 'c87514', sku: '87514', name: 'Сальник коленвала Зад 2108-2170 (80*100*10) CORTECO 12011299B', qty_on_hand: 3, qty_available: 3 })
    const never = { searchOffers: vi.fn(async () => { throw new Error('the server must not be asked') }) }

    it('a card with the exact article and no stock is not replaced by an analog that is on the shelf', async () => {
      // Було: «20011244B» ставало рядком Elring 79025 (знайдений за кросом, 7 шт на складі).
      expect(pickOurs('20011244B', [elring79025, c20011244])?.id).toBe('c2001')
      const fill = await resolveArticle('Corteco 20011244B', { searchOurs: async () => [elring79025, c20011244], ...never })
      expect(fill).toMatchObject({ kind: 'ours', product: { id: 'c2001' }, analog: { id: 'e79025' } })
      expect(never.searchOffers).not.toHaveBeenCalled()
      // Про аналог на полиці людині кажемо — щоб не замовляти те, що можна продати зі складу.
      expect(oursMessage(c20011244, elring79025)).toBe('Наша картка, під замовлення: ' + c20011244.name + '. Аналог є на нашому складі (7 шт): ' + elring79025.name)
      expect(oursMessage(c87514)).toBe('З нашого складу (3 шт): ' + c87514.name)
      // Аналог називаємо лише коли своєї картки на складі немає і аналог один.
      expect(shelfAnalog('12011299B', [c87514, elring059], c87514)).toBeNull()
      expect(shelfAnalog('20011244B', [c20011244, elring79025, { ...elring059, matched_cross_number: '20011244B' }], c20011244)).toBeNull()
    })

    it('a number glued to the maker in the card name («Corteco12011455») still finds that card', async () => {
      // Було: бралась картка Elring 059.790, знайдена за кросом; своя (87823) не розпізнавалась.
      expect(nameOurs('12011455', [elring059, c87823])?.id).toBe('c87823')
      for (const text of ['12011455', 'Corteco 12011455', 'сальник кортеко 12011455']) {
        const searchOurs = vi.fn(async () => [elring059, c87823])
        expect(await resolveArticle(text, { searchOurs, ...never }), text).toMatchObject({ kind: 'ours', product: { id: 'c87823' }, analog: { id: 'e059' } })
        // У касі шукаємо сам номер — без слів «сальник», «кортеко».
        expect(searchOurs).toHaveBeenCalledWith('12011455')
      }
      // Приклеєним вважаємо лише довгий номер із цифри після самих літер: «1330» не бере «GDB1330», «W79» — «MANNW790».
      expect(gluedNumber('CORTECO12011455', '12011455')).toBe(true)
      expect(gluedNumber('GDB1330', '1330')).toBe(false)
      expect(gluedNumber('A112011455', '12011455')).toBe(false)
      expect(gluedNumber('12011455', '12011455')).toBe(false)
      expect(nameOurs('1330', [product({ id: 'trw', sku: '70011', name: 'Колодки гальмівні передні TRW GDB1330 s' })])).toBeNull()
    })

    it('the number in the card name, with an inner code in the article field, brings the card that is on the shelf', async () => {
      const fill = await resolveArticle('сальник кортеко 12011299B', { searchOurs: async () => [c87514], ...never })
      expect(fill).toEqual({ kind: 'ours', query: 'сальник кортеко 12011299B', product: c87514 })
    })

    it('a lookup that was dropped or failed is not remembered as «not found»', async () => {
      const memory = createArticleMemory()
      let answer: Product[] | Error = new Error('lan')
      const deps = { searchOurs: vi.fn(async () => { if (answer instanceof Error) throw answer; return answer }), searchOffers: vi.fn(async () => [] as SupplierOffer[]) }
      // Каса не відповіла — запит можна повторити, і вдруге картка знаходиться.
      expect(await memory.find('12011299B', 'row-1', '12011299B', deps)).toMatchObject({ kind: 'none', noTill: true })
      answer = [c87514]
      expect(await memory.find('12011299B', 'row-1', '12011299B', deps)).toMatchObject({ kind: 'ours', product: { id: 'c87514' } })
      // Знайдене теж не запам'ятовується: той самий номер у новому рядку шукається знову (раніше — мовчки нічого).
      expect(await memory.find('12011299B', 'row-2', '12011299B', deps)).toMatchObject({ kind: 'ours' })
      // Справжнє «не знайдено» — один раз; далі сервер не турбуємо.
      answer = []
      expect(await memory.find('QQ-404s', 'row-3', 'QQ-404s', deps)).toEqual({ kind: 'none', query: 'QQ-404s' })
      expect(await memory.find('QQ-404s', 'row-4', 'QQ-404s', deps)).toBeNull()
      // Два виходи з поля поспіль — один запит.
      const calls = deps.searchOurs.mock.calls.length
      const [first, second] = await Promise.all([memory.find('W79', 'row-5', 'W79', deps), memory.find('W79', 'row-5', 'W79', deps)])
      expect([first === null, second === null].filter(Boolean)).toHaveLength(1)
      expect(deps.searchOurs.mock.calls.length).toBe(calls + 1)
      memory.skip('H7s')
      expect(await memory.find('H7s', 'row-6', 'H7s', deps)).toBeNull()
    })
  })

  // 05.12.2026 (пакет 167): рядок за номером отримує товар постачальника цілком — зі складом, закупкою й ціною за
  // сіткою (раніше — лише назву й орієнтовну ціну, закупка лишалась 0).
  it('fills a line from the supplier’s row: clean name with a separate supplier, number, purchase and grid price; the quantity stays', () => {
    const now = new Date(2026, 10, 30)
    const empty = { local_key: 'k', name: 'W79', sku: '', qty: '4', sell_price: '0', supplier_id: '', buy_price: '0', source_type: 'supplier' as const }
    const filled = { ...empty, ...refillOfferPatch(offerPick([offer()])!, now) }
    expect(filled).toMatchObject({ name: 'Фільтр оливний двигуна RENAULT LOGAN s MANN-FILTER W79', sku: 'W79', supplier_id: 'sup-1',
      qty: '4', sell_price: '315.00', buy_price: '220.00', source_type: 'supplier', sell_auto: true, product_id: null, expected_date: '2026-12-02' })
    // Підключення без картки постачальника: рядок несе назву постачальника — бланк сам знайде чи створить картку.
    expect(refillOfferPatch(offerPick([offer({ supplier_id: null })])!, now)).toMatchObject({ supplier_id: '', supplier_hint: 'Омега' })
    // Ціна продажу ніколи не нижча за закупку, хоч би що віддав сервер.
    expect(refillOfferPatch(offerPick([offer({ retail_price: 10000 })])!, now).sell_price).toBe('220.00')
  })

  // Повторна перевірка 30.11 (власник: «це наша основна програма… якщо десь буде незручно — величезний мінус»):
  // підстановка не має права зіпсувати рядок, повз який людина лише пройшла курсором.
  // 05.12.2026 (власник: «в той самий товар вставляю інший артикул — вдруге номенклатуру не підтягує, а хотілося б»).
  it('a number typed over a filled line is looked up again; a line merely passed by with the cursor is not touched', () => {
    const fresh = { local_key: 'k', name: 'W79', sku: '', qty: '1', sell_price: '0', supplier_id: '', buy_price: '0' }
    // Новий порожній рядок із номером у назві — шукаємо, хоч змінили поле, хоч ні.
    expect(refillQuery(fresh, 'name', false)).toBe('W79')
    // Заповнений рядок (збережений, з постачальником, із закупкою, з карткою, з артикулом): без зміни поля — не чіпаємо…
    for (const row of [{ ...fresh, id: 'saved-row' }, { ...fresh, supplier_id: 'sup-1' }, { ...fresh, buy_price: '120,50' }, { ...fresh, product_id: 'p1' }, { ...fresh, sku: 'GDB1330s' }]) {
      expect(refillQuery(row, 'name', false), JSON.stringify(row)).toBeNull()
      // …а щойно людина вписала туди інший номер — шукаємо знову.
      expect(refillQuery(row, 'name', true), JSON.stringify(row)).toBe('W79')
    }
    // Назва словами — не номер, хоч у ній і є артикул.
    expect(refillQuery({ ...fresh, name: 'Колодки гальмівні передні TRW GDB1330' }, 'name', true)).toBeNull()
    expect(refillQuery({ ...fresh, name: 'Фільтр масляний' }, 'name', true)).toBeNull()
    // Номер Bosch із чотирьох груп цифр — номер, а не назва словами (перевірка у вікні 05.12.2026).
    expect(refillQuery({ ...fresh, name: '0 250 212 009' }, 'name', true)).toBe('0 250 212 009')
    expect(refillQuery({ ...fresh, name: 'Свічка s 0 250 212 009' }, 'name', true)).toBeNull()
    // Рядок, по якому вже щось зроблено, і послугу не чіпаємо ніколи.
    expect(refillQuery({ ...fresh, item_status: 'ordered' }, 'name', true)).toBeNull()
    expect(refillQuery({ ...fresh, item_type: 'service' }, 'name', true)).toBeNull()
    expect(refillQuery({ ...fresh, item_status: 'pending' }, 'name', true)).toBe('W79')
  })

  it('a refilled line keeps its place and quantity; a missing number leaves only itself in the line', () => {
    const rows = [
      { local_key: 'a', name: 'Свічка BOSCH 0 250 212 009 (Автотехнікс, КИЕВ1)', sku: '0 250 212 009', qty: '4', sell_price: '425.00', buy_price: '324.28', supplier_id: 'sup-9', product_id: null as string | null },
      { local_key: 'b', name: 'Інше s', sku: 'X1', qty: '1', sell_price: '10', buy_price: '5', supplier_id: '', product_id: null as string | null },
    ]
    // Наша картка з внутрішнім кодом: артикул рядка — номер виробника з назви, який шукали; кількість та місце ті самі.
    const card = product({ id: 'p9', sku: '77268', name: 'Фільтр масляний Mann W712/75 s', qty_on_hand: 5, qty_available: 5, retail_price: 36500, purchase_price: 27000 })
    const next = linesWithRefillCard(rows, 0, card, 'W712/75')
    expect(next).toHaveLength(2)
    expect(next[0]).toMatchObject({ local_key: 'a', product_id: 'p9', name: 'Фільтр масляний Mann W712/75 s', sku: 'W712/75', qty: '4', sell_price: '365.00', buy_price: '270.00', supplier_id: '', source_type: 'warehouse' })
    // Картки бракує на складі для такої кількості — рядок «під замовлення».
    expect(linesWithRefillCard(rows, 0, { ...card, qty_on_hand: 1, qty_available: 1 } as Product, 'W712/75')[0]).toMatchObject({ source_type: 'supplier' })
    // Ця картка вже є в іншому рядку: кількість додається туди, цей рядок зникає.
    const twin = linesWithRefillCard([rows[0], { ...rows[1], product_id: 'p9', qty: '2', sell_price: '365' }], 0, card, 'W712/75')
    expect(twin).toHaveLength(1)
    expect(twin[0]).toMatchObject({ local_key: 'b', qty: '6' })
    // Номера немає ніде: у рядку лишається він сам, без цін і постачальника попереднього товару.
    expect({ ...rows[0], ...missedLinePatch('GDB1330s') }).toMatchObject({ name: 'GDB1330s', sku: 'GDB1330s', qty: '4', sell_price: '0', buy_price: '0', supplier_id: '', product_id: null, name_manual: false })
    // Хрестик: товару в рядку більше немає, кількість лишається.
    expect({ ...rows[0], ...clearedLinePatch() }).toMatchObject({ name: '', sku: '', qty: '4', sell_price: '0', buy_price: '0', supplier_id: '', product_id: null, name_manual: true })
  })

  it('a word that is not the maker of the found part means the person typed a name, not an article', () => {
    const pick = offerPick([offer()])!
    // Чистий номер і номер зі словом-виробником (латиницею чи кирилицею) — замінюємо.
    for (const text of ['W79', 'man W79', 'ман W79', 'MANN-FILTER W79']) expect(safeToReplaceName(text, pick), text).toBe(true)
    // «Лампа H7», «Масло 5W40», інший виробник — це назва: не чіпаємо, навіть якщо номер десь збігся.
    for (const text of ['Лампа W79', 'Масло W79', 'bosch W79']) expect(safeToReplaceName(text, pick), text).toBe(false)
    // 05.12.2026: номер, у якому є слово («VKMA 95676» у SKF), — увесь текст і є номер товару: замінюємо.
    const skf = { ...pick, offer: { ...pick.offer, number: 'VKMA 95676', brand: 'SKF' } }
    expect(safeToReplaceName('VKMA 95676', skf)).toBe(true)
    expect(safeToReplaceName('vkma-95676', skf)).toBe(true)
    expect(safeToReplaceName('Ремінь 95676', { ...skf, offer: { ...skf.offer, number: '95676' } })).toBe(false)
    // І про «не знайдено» кажемо лише для чистого номера — на «Лампа H7» програма мовчить.
    expect(isBareArticle('QQ-404')).toBe(true)
    expect(isBareArticle('Лампа H77')).toBe(false)
    expect(brandMatches('MANN-FILTER', ['МАН'])).toBe(true)
    expect(brandMatches('BOSCH', ['МАН'])).toBe(false)
  })

  it('tells what was added and what needs a name', () => {
    expect(articleListSummary([{ kind: 'ours', query: 'a', product: product({ qty_available: 2 }) }, { kind: 'ours', query: 'a2', product: product({}) }, { kind: 'offer', query: 'b', pick: offerPick([offer()])! }, { kind: 'none', query: 'c' }]))
      .toBe('Додано позицій: 4. з нашого складу — 1, наші картки під замовлення — 1, від постачальників — 1, не знайдено — 1 (лишились артикулом, допишіть назву).')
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
    expect(read('OrderLineRow.tsx')).toContain("onBlur={() => onNameCommitted?.(committed('name', row.name))}")
    const page = read('OrderFormPage.tsx')
    expect(page).toContain("onNameCommitted={(row, changed) => { void articleNames.refill(row, 'name', changed) }}")
    expect(page).toContain('if (list && !replacingRef.current && (!isEditableTarget(event.target) || event.target === searchInputRef.current)) {')
    // Платного розпізнавання для списку артикулів немає.
    expect(read('useArticleNames.ts')).not.toMatch(/\/ai\//)
  })

  // 02.12.2026 (власник: «за артикулом не підтягує номенклатуру з бази за крос-номерами»).
  it('a cross number typed in a line brings our card found by that cross', async () => {
    const mann = product({ matched_cross_number: '4899 14300', id: 'p77282', name: 'Фільтр масляний MANN W67/1 s', sku: 'W67/1', qty_on_hand: 3, qty_available: 3 })
    // Пошук каси знайшов картку за крос-номером 4899-14300 (у її артикулі й назві його немає) — беремо її.
    expect(crossOurs('4899-14300', [mann])?.id).toBe('p77282')
    const fill = await resolveArticle('4899-14300', { searchOurs: async () => [mann], searchOffers: async () => [offer()] })
    expect(fill).toMatchObject({ kind: 'ours', product: { id: 'p77282' } })
    // Картка, у назві якої є сам номер, — це не крос, а збіг назви: її рахує exactOurs/пошук, crossOurs не вгадує.
    expect(crossOurs('W79', [product({ sku: 'X1', name: 'Аналог W79 s' })])).toBeNull()
    // Кілька різних карток за кросом: на складі одна — вона; на складі обидві — не вгадуємо.
    const other = product({ matched_cross_number: '4899-14300', id: 'p2', name: 'Фільтр BOSCH s', sku: 'F026', qty_on_hand: 0, qty_available: 0 })
    expect(crossOurs('4899-14300', [mann, other])?.id).toBe('p77282')
    expect(crossOurs('4899-14300', [mann, { ...other, qty_on_hand: 2, qty_available: 2 }])).toBeNull()
    expect(crossOurs('', [mann])).toBeNull()
    // 05.12.2026 (пакет 167): «VKMA 95676» ставав щіткою склоочисника «Atelie 952215» — нечіткий пошук каси віддав
    // схожу написанням картку, а крос-номерів у неї немає зовсім. Така картка — не «знайдена за кросом».
    const wiper = product({ id: 'wiper', sku: '952215', name: "Щітка склоочисника s Atelie 952215", qty_on_hand: 3, qty_available: 3, cross_numbers_count: 0 })
    expect(crossOurs('VKMA 95676', [wiper])).toBeNull()
    expect(crossOurs('100 667', [{ ...mann, cross_numbers_count: 2 }])).toBeNull()
    expect(crossOurs('100 667', [{ ...mann, matched_cross_number: undefined, cross_numbers_count: 2 }])).toBeNull()
    expect(crossOurs('100 667', [{ ...mann, matched_cross_number: '1006678' }])).toBeNull()
    expect(pickOurs('VKMA 95676', [wiper])).toBeNull()
    expect(crossOurs('4899-14300', [{ ...mann, cross_numbers_count: 4 }, wiper])?.id).toBe('p77282')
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
    // 05.12.2026: рядок стає карткою на своєму місці (раніше прибирався й додавався в кінець бланка).
    expect(hook).toContain('linesWithRefillCard(rows, at, fill.product, query, edits(rows[at]))')
    expect(hook).not.toContain('Додайте його через пошук')
  })

  // 03.12.2026 (власник: «у замовленнях за артикулом не підтягує назву товару»): номер у полі «Артикул / OEM».
  it('a number typed into the article field of a new line brings the name too', () => {
    const row = (over: Partial<{ id: string; name: string; sku: string; product_id: string | null; supplier_id: string; buy_price: string }> = {}) =>
      ({ name: '', sku: 'W67/1', product_id: null, supplier_id: '', buy_price: '0', ...over })
    expect(refillQuery(row(), 'sku', false)).toBe('W67/1')
    expect(refillQuery(row({ name: 'W67/1' }), 'sku', false)).toBe('W67/1')
    expect(refillQuery(row({ sku: 'ман W79' }), 'sku', false)).toBe('ман W79')
    // Назву вже вписали, рядок збережений, є картка, постачальник чи закупка — без зміни поля не чіпаємо…
    for (const filled of [row({ name: 'Фільтр масляний s' }), row({ id: 'saved' }), row({ product_id: 'p1' }), row({ supplier_id: 'sup-1' }), row({ buy_price: '120' })]) {
      expect(refillQuery(filled, 'sku', false), JSON.stringify(filled)).toBeNull()
      // …а новий номер, вписаний в «Артикул / OEM», шукаємо й там (05.12.2026).
      expect(refillQuery(filled, 'sku', true), JSON.stringify(filled)).toBe('W67/1')
    }
    expect(refillQuery(row({ sku: '' }), 'sku', true)).toBeNull()
    expect(refillQuery(row({ sku: 'фільтр масляний' }), 'sku', true)).toBeNull()
    const read = (name: string) => readFileSync(path.join(__dirname, name), 'utf8')
    expect(read('OrderLineRow.tsx')).toContain("onBlur={() => onSkuCommitted?.(committed('sku', row.sku))}")
    expect(read('OrderFormPage.tsx')).toContain("onSkuCommitted={(row, changed) => { void articleNames.refill(row, 'sku', changed) }}")
    expect(read('useArticleNames.ts')).toContain('async function refill(row: T, field: RefillField, changed: boolean)')
  })
})
