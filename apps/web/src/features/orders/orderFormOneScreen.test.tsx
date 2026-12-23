import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
vi.mock('@/components/ui/Toast', () => ({ toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn() } }))
vi.mock('@/features/products/productApi', () => ({ productApi: { getAnalogs: vi.fn() } }))
vi.mock('./orderApi', () => ({ orderApi: { list: vi.fn() } }))
import { OrderFormHeader, OrderPhoneHeader, orderVehicleText } from './OrderFormHeader'
import { vehicleSummary } from './OrderCustomerOption'
import { OrderLineRow, type OrderLine } from './OrderLineRow'
import { autoPriceMode, autoPriceResult } from './orderLineAutoPrice'
import { openOrderLines } from './CustomerOpenOrders'
import { OrderSearchTable } from './OrderSearchTable'
import { buildOrderSearchRows, searchSupplierColumns } from './orderSearchRows'
import type { CustomerOrder } from './orderApi'
import type { Product } from '@/types/product'

const read = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8')
const noop = () => {}
const line = (extra: Partial<OrderLine> = {}): OrderLine => ({ name: 'Колодки задні Renault Megane s', sku: '', qty: '1', sell_price: '0', supplier_id: '', buy_price: '0', source_type: 'supplier', item_type: 'product', product_id: null, ...extra })

// 30.11.2026 (план замовлень, пакет Б): бланк «на один екран».
describe('order form header: customer and car in one line', () => {
  it('only claims no car when the customer list explicitly reports an empty garage', () => {
    expect(vehicleSummary({ car_count: 1, primary_vin: null })).toBe('Авто · 1')
    expect(vehicleSummary({ car_count: 2, main_car: 'Škoda Octavia' })).toBe('Škoda Octavia')
    expect(vehicleSummary({ car_count: 0 })).toBe('Немає авто')
    expect(vehicleSummary({})).toBe('')
  })
  it('shows the customer, the debt and the car with «змінити»; a quick order has no car', () => {
    const html = renderToStaticMarkup(<OrderFormHeader customerName="Павло s" customerPhone="0687935449" debtKop={150000}
      vehicle={{ text: 'Renault Clio (2012)', vin: 'VF1BR2V0H47347161' }} vehicleChoosing={false} onChangeCustomer={noop} onChangeVehicle={noop} />)
    expect(html).toContain('Павло s')
    expect(html).toContain('0687935449')
    expect(html).toMatch(/Борг: 1\s500,00/)
    expect(html).toContain('Renault Clio (2012)')
    expect(html).toContain('VF1BR2V0H47347161')
    expect(html).toContain('aria-label="Змінити клієнта"')
    expect(html).toContain('aria-label="Змінити авто"')
    const guest = renderToStaticMarkup(<OrderFormHeader customerName={null} customerPhone={null} debtKop={0} vehicle={null} vehicleChoosing={false} onChangeCustomer={noop} onChangeVehicle={noop} />)
    expect(guest).toContain('Гість')
    expect(guest).not.toContain('Авто:')
    // Без імені — телефон один раз, а не двічі.
    const phoneOnly = renderToStaticMarkup(<OrderFormHeader customerName={null} customerPhone="0966429071" debtKop={0} vehicle={null} vehicleChoosing={false} onChangeCustomer={noop} onChangeVehicle={noop} />)
    expect(phoneOnly.match(/>0966429071</g)).toHaveLength(1)
  })
  it('car text: the chosen car, the car saved in the order, or «без авто»', () => {
    expect(orderVehicleText({ brand: 'Renault', model: 'Clio', year: 2012 }, null)).toBe('Renault Clio (2012)')
    expect(orderVehicleText(null, { make: 'Skoda', model: 'Octavia' })).toBe('Skoda Octavia')
    expect(orderVehicleText(null, {})).toBe('авто із замовлення')
    expect(orderVehicleText(null, null)).toBe('без авто')
  })
  it('shows all three fields outside the checklist without an inactive vehicle picker', () => {
    for (const Header of [OrderFormHeader, OrderPhoneHeader]) {
      const html = renderToStaticMarkup(<Header customerName="Марія" customerPhone="0000001234" debtKop={0}
        vehicle={{text:'',vin:'TEST0000000000001'}} vehicleChoosing={false} onChangeCustomer={noop} />)
      for (const value of ['Марія', '0000001234', 'TEST0000000000001']) expect(html).toContain(value)
      expect(html).not.toContain('Змінити авто')
    }
  })
  it('the form uses the header on a PC instead of two green cards and the «Специфікація» card', () => {
    const form = read('./OrderFormPage.tsx')
    expect(form).toContain('{isDesktop && step > 1 && <OrderFormHeader {...header} />}')
    expect(form).not.toContain('Клієнта обрано')
    expect(form).not.toContain('border-green-100 bg-green-50/40')
    expect(form).toContain('{!isDesktop && <OrderPhoneHeader {...header} />}')
    expect(form).not.toContain("Специфікація замовлення") // 11.12.2026: заголовок прибрано, сума одним рядком
    expect(form.split('\n').length).toBeLessThan(2000)
  })
})

describe('order line: the name takes the whole width, the price follows the markup grid', () => {
  const render = (row: OrderLine,showPurchase=true) => renderToStaticMarkup(<OrderLineRow row={row} showPurchase={showPurchase} index={0} suppliers={[]} markupOptions={[30]} onPatch={noop} onRemove={noop} onReplace={noop}
    onMarkup={noop} onMarkupTable={noop} onBuyCommitted={noop} onCreateSupplier={async () => null} />)
  it('a «to order» line has the supplier in the same row of fields (05.12.2026: no «Очікуємо» date field)', () => {
    const html = render(line({ buy_price: '100', sell_price: '180', sell_auto: true }))
    expect(html).toContain('data-order-line="supplier"')
    expect(html).toContain('data-order-line-name')
    for (const caption of ['Артикул / OEM', 'Кількість', 'Закупка, грн', 'Продаж, грн', 'Сума', 'Постачальник']) expect(html).toContain(caption)
    expect(html).not.toContain('Очікуємо')
    expect(html).toContain('за сіткою')
    expect(html).toContain('180,00')
    // Назва не в сітці колонок: поле тягнеться на всю ширину рядка.
    expect(html).toContain('class="relative min-w-0 flex-1"')
  })
  it('does not reveal or request a protected purchase price', () => {
    expect(render(line({buy_price:'123.45',sell_price:'310'}),false)).not.toMatch(/123\.45|Націнка|Закупка|Вкажіть закупку|data-order-line-buy/)
    expect(render(line(),false)).not.toContain('Вкажіть закупку')
    expect(render(line())).toMatch(/data-order-line-buy=[^>]+aria-invalid="true"/)
  })
  it('a stock line shows the source select and has no supplier fields', () => {
    const html = render(line({ product_id: 'p1', source_type: 'warehouse', stock: 4, buy_price: '150', sell_price: '250' }))
    expect(html).toContain('data-order-line="warehouse"')
    expect(html).toContain('Джерело позиції 1')
    expect(html).toContain('Доступно: 4')
    expect(html).not.toContain('Постачальник')
    expect(html).not.toContain('за сіткою')
  })
  it('on a phone the secondary fields are under «ще»; a line without a purchase price opens them at once', () => {
    const filled = render(line({ buy_price: '100', sell_price: '180' }))
    expect(filled).toContain('aria-expanded="false"')
    // 06.12.2026 (огляд зручності): артикул на телефоні видно одразу, не під «ще»; довга назва — ще й повністю під полем.
    // 10.12.2026: на телефоні артикул і закупка — в одному ряду (по дві колонки з чотирьох).
    expect(filled).toMatch(/data-order-line-sku-block.*data-order-line-buy-block.*Кількість/)
    expect(filled).toMatch(/<label class="w-24 sm:w-28"><span[^>]*>Закупка, грн/)
    expect(render(line({ name: 'Свічка NGK 7090', buy_price: '100', sell_price: '180' }))).not.toContain('data-order-line-full-name')
    const long = render(line({ name: 'Фильтр масляный MANN W79 (Омега)', buy_price: '100', sell_price: '180' }))
    // Server rendering has no measured overflow. Browser coverage checks the actual input width.
    expect(long).not.toContain('data-order-line-full-name')
    expect(long).toContain('title="Фильтр масляный MANN W79 (Омега)"')
    const empty = render(line())
    expect(empty).toContain('aria-expanded="true"')
    expect(empty).toContain('Вкажіть закупку')
  })
  // 05.12.2026 (пакет 167, власник: «і ціна автоматом по сітці не рахує»): правила — orderLineAutoPrice.ts.
  it('the grid sets a price the program put itself, and only raises the price of a card or a price typed by a person', () => {
    // Ручний рядок без ціни — рахуємо, хоч змінили закупку, хоч лише вийшли з поля.
    expect(autoPriceMode(line({ buy_price: '100' }), false)).toBe('set')
    // Ціну поставила програма (сітка, постачальник, артикул): змінили закупку — перераховуємо; пройшли повз — ні.
    expect(autoPriceMode(line({ buy_price: '100', sell_price: '180', sell_auto: true }), true)).toBe('set')
    expect(autoPriceMode(line({ buy_price: '100', sell_price: '180', sell_auto: true }), false)).toBeNull()
    // Людина поставила свою ціну — не чіпаємо, доки вона не нижча за закупку.
    expect(autoPriceMode(line({ buy_price: '100', sell_price: '175', sell_auto: false }), true)).toBeNull()
    expect(autoPriceMode(line({ buy_price: '100', sell_price: '175' }), true)).toBeNull()
    expect(autoPriceMode(line({ buy_price: '200', sell_price: '175' }), false)).toBe('raise')
    // Наша картка: ціну лише піднімаємо — коли змінили закупку або продаж нижчий за закупку.
    expect(autoPriceMode(line({ buy_price: '100', sell_price: '150', product_id: 'p1' }), true)).toBe('raise')
    expect(autoPriceMode(line({ buy_price: '100', sell_price: '150', product_id: 'p1' }), false)).toBeNull()
    expect(autoPriceMode(line({ buy_price: '200', sell_price: '150', product_id: 'p1' }), false)).toBe('raise')
    for (const row of [line({ buy_price: '0' }), line({ buy_price: '100', item_type: 'service' }), line({ buy_price: '100', item_status: 'ordered' })]) expect(autoPriceMode(row, true)).toBeNull()
    // Що виходить: 'set' ставить сітку (не нижче закупки), 'raise' — лише більше, ніж було.
    expect(autoPriceResult('set', 14000, 10000, 0)).toBe(14000)
    expect(autoPriceResult('set', 14000, 10000, 14000)).toBeNull()
    expect(autoPriceResult('set', 9000, 10000, 0)).toBe(10000)
    expect(autoPriceResult('set', null, 10000, 12000)).toBeNull()
    expect(autoPriceResult('raise', 14000, 10000, 15000)).toBeNull()
    expect(autoPriceResult('raise', 14000, 10000, 12000)).toBe(14000)
    // Сітка не налаштована, а продаж нижчий за закупку — хоча б до закупки.
    expect(autoPriceResult('raise', null, 10000, 8000)).toBe(10000)
    const form = read('./OrderFormPage.tsx')
    expect(form).toContain('onBuyCommitted={autoPrice.buyCommitted}')
    expect(read('./useLineAutoPrice.ts')).toContain("sell_auto: mode === 'set' ? silent : item.sell_auto")
    // Enter у полі закупки теж рахує ціну (раніше — лише вихід курсора з поля).
    expect(read('./OrderLineRow.tsx')).toContain("if (event.key === 'Enter') { event.preventDefault(); onBuyCommitted(committed('buy', row.buy_price ?? '0')) }")
    // Ручний вибір націнки — це вже рішення людини.
    expect(form).toContain('...markedUpPrice(buy, pct, priceRounding)')
  })
})

describe('the customer already has an open order', () => {
  const order = (id: string, status: string, created_at: string, extra: Partial<CustomerOrder> = {}) => ({
    id, status, created_at, order_number: Number(id), kp_number: null, total_amount: 150000,
    items: [{ id: 'i' + id, item_status: 'pending', source_type: 'supplier' }, { id: 'c' + id, item_status: 'canceled', source_type: 'supplier' }], ...extra,
  }) as unknown as CustomerOrder
  it('lists registered, not yet handed-over orders, newest first, without drafts, closed ones and the order being edited', () => {
    const lines = openOrderLines([order('5', 'new', '2026-11-27T10:00:00Z'), order('7', 'ready', '2026-11-30T10:00:00Z'), order('3', 'lead', '2026-11-29T10:00:00Z'),
      order('2', 'completed', '2026-11-20T10:00:00Z'), order('9', 'ordered', '2026-11-28T10:00:00Z')], '9')
    expect(lines.map(item => item.number)).toEqual(['#7', '#5'])
    expect(lines[1]).toMatchObject({ lines: 1, total: 150000, stage: 'замовити постачальнику' })
    expect(openOrderLines([], undefined)).toEqual([])
  })
  it('the form asks the till as soon as the customer is chosen and offers to add lines there', () => {
    const form = read('./OrderFormPage.tsx')
    expect(form).toContain('<CustomerOpenOrders customerId={selectedCustomer.id} currentOrderId={id}')
    expect(form).toContain("navigate(edit ? '/orders/' + orderId + '/edit' : '/orders/' + orderId)")
    const notice = read('./CustomerOpenOrders.tsx')
    expect(notice).toContain("status: OPEN_ORDER_STATUSES")
    expect(notice).toContain('Дописати в {order.number}')
  })
})

describe('one search table on screen', () => {
  const product = (id: string, sku: string, name: string, qty: number): Product => ({ id, sku, name, barcode: null, brand_id: null, category_id: null, unit: 'шт', purchase_price: 10000,
    retail_price: 25000, qty_on_hand: qty, reorder_point: 0, notes: null, is_active: true, is_service: false, storage_bin: null, is_favorite: null, photo_url: null, specs: null, created_at: '', updated_at: '' })
  const offer = { supplier: 'Омега', supplier_id: null, external_id: '1', number: 'ZZ-900', brand: 'TEST', name: 'Сайлентблок тестовий ZZ-900 s', image_url: null, retail_price: 45000,
    total_qty: 7, product_id: null, stock: [{ warehouse: 'Київ 1', city: 'Київ', qty: 7, days_to_ship: 2 }] }
  const status = { loading: false, offline: false, pending: false, article: true }
  const table = (rows: ReturnType<typeof buildOrderSearchRows>, replacing = false, activeIndex = 0) => renderToStaticMarkup(
    <OrderSearchTable query="ZZ-900" rows={rows} columns={searchSupplierColumns(rows)} activeIndex={activeIndex} replacing={replacing} showPurchase={false} status={status}
      onPickOurs={noop} onPickProduct={noop} onPickOffer={noop} onSearch={noop} />)
  it('our stock and every supplier are columns of one table; the selected row is marked', () => {
    const rows = buildOrderSearchRows({ query: 'ZZ-900', local: [product('a', 'AUTO-1', 'Сайлентблок наш s', 3), product('b', '89834', 'Сайлентблок без залишку', 0)], direct: [offer], crosses: null })
    const html = table(rows)
    expect(html).toContain('Знайдено: 3<span class="hidden md:inline"> · наш склад, Омега</span>')
    expect(html).toContain('3 шт · 250,00')
    expect(html).toContain('немає · під замовлення')
    // 05.12.2026 (власник: «без строків поставки»; пакет 169: «Київ, Дніпро не треба»): у плашці постачальника — лише ціна.
    expect(html).toContain('data-chip-price="true">450,00 ₴</span>')
    expect(html).not.toContain('Київ 1')
    expect(html).not.toContain('дн.')
    // Закупку видно лише тому, кому дозволено.
    expect(html).not.toContain('закупка')
    expect(renderToStaticMarkup(<OrderSearchTable query="ZZ-900" rows={rows} columns={searchSupplierColumns(rows)} activeIndex={0} replacing={false} showPurchase status={status}
      onPickOurs={noop} onPickProduct={noop} onPickOffer={noop} onSearch={noop} />)).toContain('закупка 100,00')
    expect(html).toContain('код 89834')
    expect(html).not.toContain('AUTO-1')
    expect(html).not.toContain('Аналоги (')
    expect(html.match(/data-search-active="true"/g)).toHaveLength(1)   // лише таблиця ПК: на телефоні — короткий перелік без клавіатурного вибору (30.11.2026)
    expect(html).toContain('Enter — додати вибраний рядок')
  })
  // 05.12.2026, власник: «занадто багато інформації, перевантажено… вбив каталожний номер — саме він і підтягується».
  it('a search by number: one short row with the item itself, the rest behind the button', () => {
    const rows = buildOrderSearchRows({ query: 'ZZ-900', local: [product('a', 'ZZ-900', 'Сайлентблок наш s', 3)], direct: [{ ...offer, brand: '' }], crosses: null })
    const focused = (focus: { focused: boolean; hidden: number; waiting: boolean }, list = rows) => renderToStaticMarkup(
      <OrderSearchTable query="ZZ-900" rows={list} columns={searchSupplierColumns(list)} activeIndex={0} replacing={false} showPurchase={false} status={status}
        focus={{ ...focus, onExpand: noop }} onPickOurs={noop} onPickProduct={noop} onPickOffer={noop} onPickPlain={noop} onSearch={noop} />)
    const html = focused({ focused: true, hidden: 4, waiting: false })
    expect(html).toContain('data-search-focus="exact"')
    expect(html).toContain('За номером')
    expect(html).toContain('3 шт')
    expect(html).toContain('Порівняти ціни')
    expect(html).not.toContain('<table')
    expect(html).toContain('Показати схожі й аналоги (4)')
    expect(html).toContain('data-search-compact')   // телефон — той самий короткий перелік
    for (const noise of ['Київ 1', 'дн.', 'Наш склад', 'шукати цей номер']) expect(html).not.toContain(noise)
    // Постачальники ще не відповіли, свого товару з таким номером немає — чекаємо, схоже не пропонуємо.
    const waiting = focused({ focused: true, hidden: 2, waiting: true }, [])
    expect(waiting).toContain('Шукаю «ZZ-900» у постачальників…')
    expect(waiting).toContain('Показати схожі й аналоги (2)')
    expect(waiting).not.toContain('data-avail-pick')
    expect(focused({ focused: false, hidden: 0, waiting: false })).toContain('Результати')
  })
  it('while replacing a line only our cards are offered', () => {
    const rows = buildOrderSearchRows({ query: 'ZZ-900', local: [product('b', '89834', 'Сайлентблок без залишку', 0)], direct: [offer], crosses: null }).filter(row => row.kind === 'ours')
    const html = table(rows, true)
    expect(html).toContain('немає · замінити')
    expect(html).not.toContain('Омега')
    expect(html).toContain('Enter — замінити вибраний рядок')
  })
  it('nothing in our base yet: a status line instead of an empty table', () => {
    const empty = (state: Partial<typeof status>) => renderToStaticMarkup(<OrderSearchTable query="ZZ-900" rows={[]} columns={[]} activeIndex={0} replacing={false} showPurchase={false}
      status={{ ...status, ...state }} onPickOurs={noop} onPickProduct={noop} onPickOffer={noop} onSearch={noop} />)
    expect(empty({ loading: true })).toContain('Шукаю в постачальників')
    expect(empty({ offline: true })).toContain('Постачальників зараз не видно')
    expect(empty({})).toBe('')
    expect(empty({ article: false, loading: true })).toBe('')
  })
})
