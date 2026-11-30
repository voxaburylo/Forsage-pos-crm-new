// 30.11.2026, власник: «вбив артикул — і показують, на якому складі є товар: на нашому, на Омезі чи на GPL, назва товару —
// щоб менеджеру з підбору було зручно й швидко». Справжня таблиця «Де є» (OrderAvailability) на вигаданих даних, без мережі:
// ПК — таблиця з колонкою на постачальника, телефон — картки без виїзду вбік; натиск складу й нашого залишку кладе рядок;
// стрілки ходять кнопками.   node apps/web/scripts/order-availability-ui-smoke.mjs [тека для знімків]
import { createSmokeCache } from './ui-smoke-cache.mjs'
import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { chromium } from 'playwright'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')
const require = createRequire(path.join(root, 'apps/web/package.json'))
const { createServer, transformWithEsbuild } = await import(pathToFileURL(require.resolve('vite')).href)
const { default: tailwindcss } = await import(pathToFileURL(require.resolve('@tailwindcss/vite')).href)
const shots = process.argv[2] ? path.resolve(process.argv[2]) : null
if (shots) mkdirSync(shots, { recursive: true })

const DIRECT = [{ supplier: 'Омега', supplier_id: 's1', external_id: '1', number: 'W712/95', brand: 'MANN-FILTER', name: 'Фільтр масляний MANN W712/95', image_url: null,
  retail_price: 37000, total_qty: 105, product_id: null, stock: [{ warehouse: 'Київ 1', city: 'Київ', qty: 80, days_to_ship: 3 }, { warehouse: 'Львів 2', city: 'Львів', qty: 25, days_to_ship: null }] }]
const CROSSES = { query: 'W71295', pending: false, crosses: [
  { code: 'OC 90', brand: 'KNECHT', replacement_type: null, ours: [], supplier: [
    { external_id: '101', number: 'OC 90', brand: 'KNECHT', name: 'Фільтр масляний KNECHT OC 90 для VW, Audi, Skoda, Seat 1.6–2.0', image_url: null, retail_price: 28500, total_qty: 40, supplier: 'Омега', supplier_id: 's1',
      stock: [{ warehouse: 'Київ 5', city: null, qty: 10, days_to_ship: null }, { warehouse: 'Харків 1', city: null, qty: 10, days_to_ship: null }, { warehouse: 'Одеса 1', city: null, qty: 10, days_to_ship: null }, { warehouse: 'Житомир 1', city: null, qty: 10, days_to_ship: null }] },
    { external_id: 'g7', number: 'OC90', brand: 'Knecht', name: 'Фільтр оливи OC90', image_url: null, retail_price: 29000, total_qty: 6, supplier: 'GPL', supplier_id: null, stock: [{ warehouse: 'ПЛТВ', city: null, qty: 6, days_to_ship: 3 }] },
  ] },
  { code: 'WL7168', brand: 'WIX', replacement_type: null, ours: [{ id: 'p9', name: 'Фільтр масляний WIX WL7168', sku: 'WL7168', qty_on_hand: 2, retail_price: 33000 }], supplier: [] },
  { code: 'H 14 W', brand: 'HENGST', replacement_type: null, ours: [], supplier: [] },
] }
const LOCAL = [{ id: 'p1', name: 'Фільтр масляний MANN W712/95', sku: 'W712/95', qty_on_hand: 14, qty_available: 14, retail_price: 37000 }]

const modules = {
  '@/lib/api': `const DIRECT=${JSON.stringify(DIRECT)};const CROSSES=${JSON.stringify(CROSSES)};
    export const api={get:async p=>{window.reads.push(p);if(p.includes('/supplier-offers/search'))return{data:DIRECT};if(p.includes('/supplier-offers/crosses'))return{data:CROSSES};throw Error('Unexpected read '+p)},
      post:()=>{throw Error('Unexpected write')},patch:()=>{throw Error('Unexpected write')},put:()=>{throw Error('Unexpected write')},delete:()=>{throw Error('Unexpected write')}};`,
}
const entry = `
import React,{useState} from 'react';import{createRoot}from'react-dom/client';import'/src/index.css';
import{OrderAvailability}from'/src/features/orders/OrderAvailability.tsx';
window.reads=[];window.picks=[];window.searches=[];
function App(){const[q,setQ]=useState('W712/95');
  return <div className="p-4"><input aria-label="Пошук" value={q} onChange={e=>setQ(e.target.value)} className="border"/>
    <OrderAvailability query={q} local={${JSON.stringify(LOCAL)}} showPurchase={false}
      onPickOffer={pick=>window.picks.push({kind:'offer',supplier:pick.offer.supplier,warehouse:pick.warehouse?.warehouse})}
      onPickOurs={ours=>window.picks.push({kind:'ours',id:ours.id,local:!!ours.product})}
      onSearch={code=>{window.searches.push(code);setQ(code)}}/></div>}
createRoot(document.getElementById('root')).render(<App/>);
`
const server = await createServer({
  cacheDir: createSmokeCache(), configFile: false, root: path.join(root, 'apps/web'), logLevel: 'error',
  esbuild: { jsx: 'automatic' }, resolve: { alias: { '@': path.join(root, 'apps/web/src') } },
  optimizeDeps: { include: ['react', 'react-dom', 'react-dom/client'] },
  server: { host: '127.0.0.1', port: 0 }, plugins: [tailwindcss(), {
    name: 'order-availability-fixture', enforce: 'pre',
    resolveId(id) { if (id === 'virtual:order-availability.tsx' || id in modules) return '\0' + id },
    async load(id) {
      if (id === '\0virtual:order-availability.tsx') return transformWithEsbuild(entry, 'fixture.tsx', { loader: 'tsx', jsx: 'automatic' })
      const normalized = id.replaceAll('\\', '/')
      for (const [key, source] of Object.entries(modules)) {
        if (id === '\0' + key || normalized.endsWith('/src/' + key.slice(2) + '.ts')) return source
      }
    },
    configureServer(vite) { vite.middlewares.use('/availability-test', async (_req, res) => {
      res.setHeader('content-type', 'text/html; charset=utf-8')
      res.end(await vite.transformIndexHtml('/availability-test', '<html><head><meta name="viewport" content="width=device-width, initial-scale=1.0"></head><body><div id="root"></div><script type="module" src="/@id/__x00__virtual:order-availability.tsx"></script></body></html>'))
    }) },
  }],
})

const cases = []
try {
  await server.listen()
  const base = server.resolvedUrls.local[0]
  const browser = await chromium.launch({ headless: true })
  try {
    for (const view of [{ name: 'pc', width: 1366, height: 900, phone: false }, { name: 'phone', width: 390, height: 844, phone: true }]) {
      const context = await browser.newContext({ viewport: { width: view.width, height: view.height }, deviceScaleFactor: view.phone ? 2 : 1, hasTouch: view.phone, isMobile: view.phone })
      const page = await context.newPage()
      const errors = []
      page.on('pageerror', error => errors.push(error.message))
      const blocked = []
      await page.route('**/*', route => new URL(route.request().url()).origin === new URL(base).origin ? route.continue() : (blocked.push(route.request().url()), route.abort()))
      await page.goto(base + 'availability-test')
      const box = page.locator('[data-order-availability]')
      await box.waitFor({ timeout: 30000 })
      // Кроси приходять пізніше за прямий пошук — чекаємо, поки зʼявиться аналог.
      await page.waitForFunction(() => document.querySelector('[data-order-availability]')?.textContent?.includes('WL7168'), null, { timeout: 15000 })
      const layout = view.phone ? '[data-availability-cards]' : '[data-availability-table]'
      assert.equal(await page.locator(layout).isVisible(), true, view.name + ': потрібний вигляд')
      assert.equal(await page.locator(view.phone ? '[data-availability-table]' : '[data-availability-cards]').isVisible(), false, view.name + ': другий вигляд схований')
      if (!view.phone) {
        const head = await page.locator('[data-availability-table] thead').innerText()
        assert.match(head, /НАШ СКЛАД[\s\S]*ОМЕГА[\s\S]*GPL/i, 'колонки: наш склад, Омега, GPL')
      }
      // Порядок: сам артикул, аналог у нас, аналог у постачальників, номер без наявності — схований за «показати ще».
      const order = await page.locator(view.phone ? `${layout} > li` : `${layout} tbody > tr`).evaluateAll(nodes => nodes.map(node => node.textContent ?? '').filter(text => /W712\/95|WL7168|OC 90|H 14 W/.test(text)).map(text => (text.match(/W712\/95|WL7168|OC 90|H 14 W/) ?? [''])[0]))
      assert.deepEqual(order, ['W712/95', 'WL7168', 'OC 90'], view.name + ': порядок рядків')
      assert.match(await page.locator('[data-availability-more]').innerText(), /Показати ще 1 \(з них без наявності 1\)/)
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
      assert.ok(overflow <= 0, view.name + ': сторінка не їде вбік (' + overflow + ')')
      if (shots) await page.screenshot({ path: path.join(shots, `order-availability-${view.name}.png`), fullPage: true })

      // Натиск складу → рядок «під замовлення» з цим складом; наш залишок → картка каси.
      await page.locator(`${layout} button[data-avail-pick]`, { hasText: 'Київ 1 — 80' }).first().click()
      await page.locator(`${layout} button[data-avail-pick]`, { hasText: '14 шт' }).first().click()
      await page.locator(`${layout} button[data-avail-pick]`, { hasText: 'ПЛТВ — 6' }).first().click()
      assert.deepEqual(await page.evaluate(() => window.picks), [
        { kind: 'offer', supplier: 'Омега', warehouse: 'Київ 1' }, { kind: 'ours', id: 'p1', local: true }, { kind: 'offer', supplier: 'GPL', warehouse: 'ПЛТВ' }])
      // «ще N» складів Омеги розгортає решту.
      await page.locator(layout).getByRole('button', { name: 'ще 1' }).first().click()
      assert.equal(await page.locator(`${layout} button[data-avail-pick]`, { hasText: 'Житомир 1 — 10' }).count(), 1)
      // Стрілка вниз — наступна кнопка таблиці.
      const first = page.locator(`${layout} button[data-avail-pick]`).first()
      await first.focus(); await page.keyboard.press('ArrowDown')
      assert.notEqual(await page.evaluate(() => document.activeElement?.textContent), await first.textContent(), 'стрілка перейшла далі')
      // «шукати цей номер» підставляє аналог у пошук.
      await page.locator(layout).getByRole('button', { name: 'шукати цей номер' }).first().click()
      assert.deepEqual(await page.evaluate(() => window.searches), ['WL7168'])
      assert.deepEqual(errors, [], view.name + ': помилки сторінки')
      assert.deepEqual(blocked, [], view.name + ': жодних зовнішніх запитів')
      cases.push(view.name)
      await context.close()
    }
  } finally { await browser.close() }
} finally { await server.close() }
console.log(JSON.stringify({ passed: true, cases, liveWrites: 0, externalRequests: 0 }))
