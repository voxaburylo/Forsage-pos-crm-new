// 11.12.2026 (слово власника: «якщо замовлення прийшло із сайту, я маю бачити, якого постачальника це товар, картка товару
// має бути доступна»; потім «роби ще тести»). Справжня картка замовлення програми (створеного із сайту) з касою-заглушкою.
// Перевіряє: назва позиції з карткою відкриває картку товару; «Купували» — для всіх товарів одним запитом;
// «У постачальників зараз» — лише для позицій, що ще чекають товар, і лише за артикулом виробника; у закритому
// замовленні постачальників не питаємо взагалі; закупку бачить лише той, кому дозволено. Жодних живих даних і мережі.
import { createSmokeCache } from './ui-smoke-cache.mjs'
import assert from 'node:assert/strict'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createRequire } from 'node:module'
import { chromium } from 'playwright'
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')
const require = createRequire(path.join(root, 'apps/web/package.json'))
const { createServer, transformWithEsbuild } = await import(pathToFileURL(require.resolve('vite')).href)
const { default: tailwindcss } = await import(pathToFileURL(require.resolve('@tailwindcss/vite')).href)
const mocks = {
  '@/components/Layout': 'export function Layout({children,title,actions}){return <main><h1>{title}</h1>{actions}{children}</main>}',
  '@/features/orders/orderApi': 'export const orderApi=fixture.orders',
  '@/features/suppliers/supplierApi': 'export const supplierApi={list:async()=>({data:[],pagination:{page:1,total_pages:1,total:0,per_page:100}})}',
  '@/features/customers/customerApi': 'export const customerApi={get:async()=>({data:fixture.order.customer})}',
  '@/features/products/productApi': 'export const productApi={get:async()=>{throw Error("Unexpected card read")}};export function requestDesktopSync(){}',
  '@/features/pos/shiftApi': 'export const shiftApi={current:async()=>({data:null})}',
  '@/lib/api': 'export const api=fixture.api',
  '@/lib/staffRights': 'export function useStaffRights(){return{purchase_prices:fixture.purchase}}',
  '@/lib/desktopBridge': 'export const desktopBridge=()=>fixture.bridge;export const isDesktopRuntime=()=>true',
  '@/stores/authStore': 'export const useAuthStore=Object.assign(select=>select(fixture.auth),{getState:()=>fixture.auth})',
  '@/components/ui/Toast': 'export const toast={error:m=>fixture.errors.push(m),warning(){},success(){},info(){}};export function ToastContainer(){return null}',
}
const entry = `
import React from'react';import{createRoot}from'react-dom/client';import{MemoryRouter,Routes,Route,useParams}from'react-router-dom';
import Order from'/src/features/orders/OrderDetailPage.tsx';import'/src/index.css';
function Card(){const{id}=useParams();return <div data-product-page={id}>Картка товару {id}</div>}
createRoot(document.getElementById('root')).render(<MemoryRouter initialEntries={['/orders/order-a']}><Routes>
<Route path='/orders/:id' element={<Order/>}/><Route path='/products/:id' element={<Card/>}/><Route path='*' element={<p>інша сторінка</p>}/></Routes></MemoryRouter>);
`
const offers = [
  { supplier: 'Омега', supplier_id: null, external_id: 'o1', number: 'W79s', brand: 'MANN', name: 'Фільтр', image_url: null, retail_price: 34000, purchase_price: 24000, total_qty: 5, product_id: null, stock: [{ warehouse: 'Київ 1', city: null, qty: 5, days_to_ship: 1 }] },
  { supplier: 'GPL', supplier_id: null, external_id: 'g1', number: 'W79s', brand: 'MANN', name: 'Фільтр', image_url: null, retail_price: 36000, purchase_price: 26000, total_qty: 2, product_id: null, stock: [{ warehouse: 'Дніпро', city: null, qty: 2, days_to_ship: 2 }] },
]
const bootstrap = `
const MODE=new URLSearchParams(location.search);
window.fixture={errors:[],calls:{search:[],bought:[]},purchase:MODE.get('purchase')==='1',auth:{offlineMode:false,session:{user:{id:'test-owner',app_metadata:{role:'owner'}}}}};
const item=(id,name,sku,product,status,source)=>({id,name,sku,product_id:product,qty:1,sell_price:36500,buy_price:27000,item_status:status,source_type:source,supplier_id:null,expected_date:null});
fixture.order={id:'order-a',order_number:251,status:MODE.get('closed')==='1'?'completed':'in_progress',source:'site',total_amount:146000,total_paid:0,prepayment:0,created_at:'2026-12-10T08:00:00Z',updated_at:'v1',
  customer:{id:'customer-a',full_name:'Покупець сайту',phone:'0960000000'},vehicle_info:null,comment:'Замовлення із сайту № 21',
  items:[item('i1','Фільтр масляний MANN W79s','W79s','p-maker','pending','warehouse'),item('i2','Колодки GDB1330s','GDB1330s','p-arrived','arrived','supplier'),
    item('i3','Ніж пластик/гума','77801','p-internal','pending','warehouse'),item('i4','Деталь без картки','X100s',null,'pending','supplier')]};
fixture.orders={get:async()=>({data:fixture.order}),listPayments:async()=>({data:[]}),list:async()=>({data:[],meta:{has_more:false}})};
fixture.api={get:async url=>{if(url.includes('/supplier-offers/search')){fixture.calls.search.push(decodeURIComponent(url.split('q=')[1]));return{data:${JSON.stringify(offers)}}}return{data:[]}},post:()=>{throw Error('Unexpected API write')},put:()=>{throw Error('Unexpected API write')},delete:()=>{throw Error('Unexpected API write')}};
const BOUGHT=[{product_id:'p-maker',supplier_id:'s1',supplier_name:'Автокомфорт',purchase_price:27000,received_at:'2026-12-04T10:00:00Z'},{product_id:'p-arrived',supplier_id:'s2',supplier_name:'Технікс',purchase_price:90000,received_at:'2026-11-22T10:00:00Z'}];
fixture.bridge={purchases:{productSuppliers:async ids=>{fixture.calls.bought.push(ids);return BOUGHT.filter(row=>ids.includes(row.product_id))}},catalog:{}};
if(MODE.has('manager')){
  fixture.auth.session.user={id:'manager-1',app_metadata:{role:'manager'}}
  fixture.bridge.staff={myRights:async()=>({order_payments:true,order_debt:true,order_issue:true})}
  fixture.bridge.pos={getOpenShift:async cashier_id=>({id:'manager-shift',cashier_id,status:'open'}),
    getCustomer:async()=>({...fixture.order.customer,debt_balance:50000}), getCustomerDeposit:async()=>({balance:0})}
  fixture.bridge.orders={get:async id=>id===fixture.order.id?structuredClone(fixture.order):null,
    addPayment:async(id,body)=>{
      fixture.calls.payments.push({id,...body})
      fixture.order={...fixture.order,updated_at:'v2',total_paid:body.amount}
      return {order:fixture.order}
    }}
  fixture.calls.payments=[]
  fixture.orders.listPayments=async()=>({data:fixture.calls.payments.map(p=>({...p,id:p.payment_id,created_at:'2026-12-14T09:00:00Z'}))})
}
`
const server = await createServer({ cacheDir: createSmokeCache(), configFile: false, root: path.join(root, 'apps/web'), logLevel: 'error',
  optimizeDeps: { entries: [], include: ['react', 'react-dom', 'react-dom/client', 'react-router-dom', 'zustand', 'lucide-react'] }, esbuild: { jsx: 'automatic' },
  resolve: { alias: { '@': path.join(root, 'apps/web/src') } }, server: { host: '127.0.0.1', port: 0 }, plugins: [tailwindcss(), {
    name: 'order-card-supply-fixtures', enforce: 'pre',
    resolveId(id) { if (id === 'virtual:order-card-supply.tsx' || Object.hasOwn(mocks, id)) return '\0' + id },
    async load(id) {
      if (id === '\0virtual:order-card-supply.tsx') return transformWithEsbuild(entry, 'fixture.tsx', { loader: 'tsx', jsx: 'automatic' })
      let source = id.startsWith('\0') ? mocks[id.slice(1)] : undefined
      for (const [name, mock] of Object.entries(mocks)) if (id.replaceAll('\\', '/').replace(/\.tsx?$/, '').endsWith('/src/' + name.slice(2))) source = mock
      if (source) return transformWithEsbuild(source, 'mock.tsx', { loader: 'tsx', jsx: 'automatic' })
    },
    configureServer(vite) { vite.middlewares.use('/order-card-supply-test', async (_req, res) => {
      res.setHeader('content-type', 'text/html; charset=utf-8')
      res.end(await vite.transformIndexHtml('/order-card-supply-test', '<html><head><meta name="viewport" content="width=device-width, initial-scale=1.0"></head><body><div id="root"></div><script>' + bootstrap + '</script><script type="module" src="/@id/__x00__virtual:order-card-supply.tsx"></script></body></html>'))
    }) },
  }] })
const shots = process.env.SUPPLY_SHOTS
const CASES = [
  { name: 'pc-owner-open-order', width: 1366, height: 900, query: '?purchase=1', purchase: true },
  { name: 'manager-order-payment', width: 1280, height: 800, query: '?manager=1', manager: true },
  { name: 'phone-cashier-open-order', width: 375, height: 667, query: '', phone: true },
  { name: 'pc-closed-order', width: 1366, height: 900, query: '?purchase=1&closed=1', purchase: true, closed: true },
]
const passed = []
let browser
try {
  await server.listen(); browser = await chromium.launch({ headless: true })
  const base = server.resolvedUrls.local[0]
  for (const item of CASES) {
    const context = await browser.newContext({ viewport: { width: item.width, height: item.height }, hasTouch: !!item.phone, isMobile: !!item.phone })
    const page = await context.newPage(); page.setDefaultTimeout(process.env.CI ? 30000 : 15000)
    const errors = []; page.on('pageerror', error => errors.push(error.message)); page.on('dialog', dialog => dialog.accept())
    await page.goto(base + 'order-card-supply-test' + item.query)
    const label = item.name
    const row = name => page.locator('div.bg-gray-50', { has: page.getByText(name, { exact: true }) }).first()
    await row('Фільтр масляний MANN W79s').locator('[data-product-supply-part="bought"]').waitFor()
    if (!item.closed) {
      assert.match(await page.locator('[data-order-progress]').innerText(), /Зібрано зі складу 0\/2.*Прибуло від постачальників 1\/2/)
      assert.equal(await page.locator('[data-order-stage]').count(), 0, 'partial supplier progress is not shown twice')
    }
    if (!item.closed) await row('Фільтр масляний MANN W79s').locator('[data-product-supply-part="now"]').waitFor()

    // Назва позиції з карткою — посилання на картку товару; позиція без картки — простий текст.
    assert.deepEqual(await page.locator('[data-order-item-product-link]').evaluateAll(nodes => nodes.map(node => node.getAttribute('href'))),
      ['/products/p-maker', '/products/p-arrived', '/products/p-internal'], `${label}: посилання на картки`)
    assert.equal(await row('Деталь без картки').locator('a, [data-product-supply]').count(), 0, `${label}: позиція без картки`)

    // «Купували» — для всіх товарів каталогу, одним запитом до каси.
    assert.match(await row('Фільтр масляний MANN W79s').locator('[data-product-supply-part="bought"]').innerText(), /Купували:\s*Автокомфорт 04\.12\.2026/, `${label}: купували`)
    assert.match(await row('Колодки GDB1330s').locator('[data-product-supply-part="bought"]').innerText(), /Технікс 22\.11\.2026/, `${label}: купували (привезена позиція)`)
    assert.match(await row('Ніж пластик/гума').locator('[data-product-supply-part="bought"]').innerText(), /накладних на цей товар немає/, `${label}: накладних немає`)
    const calls = await page.evaluate(() => fixture.calls)
    assert.deepEqual(calls.bought, [['p-maker', 'p-arrived', 'p-internal']], `${label}: один запит «купували»`)

    // «У постачальників зараз» — лише позиції, що чекають товар, і лише за артикулом виробника.
    if (item.closed) {
      assert.deepEqual(calls.search, [], `${label}: у закритому замовленні постачальників не питаємо`)
      assert.equal(await page.locator('[data-product-supply-part="now"]').count(), 0, `${label}: «у постачальників» у закритому замовленні`)
    } else {
      assert.deepEqual(calls.search, ['W79s'], `${label}: питаємо лише про позицію, що чекає, з артикулом виробника`)
      assert.match(await row('Фільтр масляний MANN W79s').locator('[data-product-supply-part="now"]').innerText(), /У постачальників зараз:\s*Омега 5 шт.*GPL 2 шт/s, `${label}: у кого є зараз`)
      assert.equal(await row('Колодки GDB1330s').locator('[data-product-supply-part="now"]').count(), 0, `${label}: привезену позицію не питаємо`)
      assert.equal(await row('Ніж пластик/гума').locator('[data-product-supply-part="now"]').count(), 0, `${label}: внутрішній код не питаємо`)
    }

    // Закупку в рядку «звідки товар» бачить лише той, кому дозволено.
    const notes = (await page.locator('[data-product-supply]').allInnerTexts()).join(' | ')
    if (item.purchase) assert.match(notes, /закупка 270,00/, `${label}: закупка з правом`)
    else assert.doesNotMatch(notes, /закупка/i, `${label}: закупка без права`)

    // Сторінка не їде вбік.
    const fit = await page.evaluate(() => ({ doc: document.documentElement.scrollWidth, view: window.innerWidth }))
    assert.ok(fit.doc <= fit.view, `${label}: сторінка ширша за екран (${JSON.stringify(fit)})`)
    if (shots) await page.screenshot({ path: path.join(shots, `order-card-${item.name}.png`), fullPage: true })

    if (item.manager) {
      const button = name => page.getByRole('button', { name, exact: true })
      assert.equal(await page.locator('[data-order-hand-over]').count(), 0)
      await button('Оплата й видача').click()
      await button('Передоплата').waitFor()
      assert.equal(await page.locator('[data-settlement-tab]').count(), 2)
      assert.equal(await button('Змінити').count(), 0)
      await page.evaluate(() => window.dispatchEvent(new CustomEvent('forsage:pos-customer-scanned', {detail:{id:'wrong',phone:'123'}})))
      await button('Передоплата').click()
      await page.waitForFunction(() => document.activeElement?.matches('input[type=number]'))
      await page.locator('input[type=number]').fill('1460.01')
      await page.getByRole('alert').filter({ hasText: 'Сума перевищує залишок до сплати' }).waitFor()
      assert.equal(await button('Внести передоплату').isDisabled(), true)
      await page.locator('input[type=number]').fill('200')
      if (shots) await page.screenshot({ path: path.join(shots, 'manager-deposit.png') })
      await button('Внести передоплату').evaluate(el => { el.click(); el.click() })
      await page.getByRole('cell', { name: /200,00/ }).waitFor()
      const paid = await page.evaluate(() => fixture.calls.payments)
      assert.equal(paid.length, 1)
      assert.equal(paid[0].id, 'order-a')
      assert.equal(paid[0].expected_order.customer_id, 'customer-a')
      assert.equal(paid[0].shift_id, 'manager-shift')
      assert.equal(paid[0].amount, 20000)
      assert.equal(paid[0].user_id, 'manager-1')
      // A long order must scroll inside the item list, without hiding payment actions.
      await page.evaluate(() => {
        const original = fixture.bridge.orders.get
        fixture.bridge.orders.get = async id => {
          const order = await original(id)
          return { ...order, items: [...order.items, ...Array.from({ length: 12 }, (_, i) =>
            ({ ...order.items[0], id: 'extra-' + i, sell_price: 0 }))] }
        }
      })
      await button('Оплата й видача').click()
      await button('Передоплата').waitFor()
      for (const [width, height] of [[1280, 720], [375, 667], [320, 568]]) {
        await page.setViewportSize({ width, height })
        const items = page.locator('[data-manager-items]')
        assert.ok(await items.evaluate(el => el.clientHeight > 30 && el.clientHeight < el.scrollHeight))
        const before = await button('Передоплата').boundingBox()
        assert.ok(before.y > 0 && before.y + before.height <= height)
        await items.evaluate(el => { el.scrollTop = el.scrollHeight })
        assert.equal((await button('Передоплата').boundingBox()).y, before.y)
      }
      await page.setViewportSize({ width: item.width, height: item.height })
      await button('Загальний борг').click()
      await page.locator('input[type=number]').fill('500.01')
      await page.getByRole('alert').filter({ hasText: 'Сума перевищує борг' }).waitFor()
      assert.equal(await button('ОПЛАТИТИ БОРГ').isDisabled(), true)
      await button('Це замовлення').click()
      await button('Повна оплата').click()
      await page.getByRole('dialog', { name: /Повна оплата/ }).getByText(/1\s?260,00/).waitFor()
      await button('Скасувати').last().click()
      await button('Готово').click()
    }
    // Натискання на назву відкриває картку саме цього товару.
    await page.locator('[data-order-item-product-link]').nth(1).click()
    await page.locator('[data-product-page="p-arrived"]').waitFor()
    assert.deepEqual(errors, [], label)
    passed.push(label)
    await context.close()
  }
  console.log(JSON.stringify({ passed: true, checked: passed.length, cases: passed }))
} finally { await browser?.close(); await server.close() }
