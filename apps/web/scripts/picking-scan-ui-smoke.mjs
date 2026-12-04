// 30.11.2026 (власник: «мені все подобається з цього списку»): збірка одного замовлення сканером і на планшеті.
// Справжній екран WarehousePicking на вигаданих даних, без мережі й без бази:
//  - штрихкод з упаковки (не артикул!) знаходить позицію через картку товару;
//  - кожен скан — одна штука: 3 шт треба відсканувати тричі, і лише тоді позиція «зібрана»;
//  - чужий код нічого не відмічає; уже зібраний товар так і названо;
//  - фото товару в рядку, значок камери біля поля, «зібрати все» питає вікном програми;
//  - на телефоні кнопка «Взято зі складу» — під палець, сторінка не їде вбік.
//   node apps/web/scripts/picking-scan-ui-smoke.mjs [тека для знімків]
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

const PHOTO = 'data:image/svg+xml;utf8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="#f59e0b"/></svg>')
const ORDER = { id: 'o1', order_number: 41, status: 'new', created_at: '2026-11-30T08:00:00Z', pickup_cell: null, comment: '', customer: { full_name: 'Тестовий клієнт', phone: '0500000000' },
  items: [
    { id: 'i1', order_id: 'o1', name: 'Фільтр оливний MANN W79', sku: 'W79', product_id: 'p1', supplier_id: null, source_type: 'warehouse', item_status: 'pending', buy_price: 0, sell_price: 31500, qty: 1, expected_date: null, storage_bin: 'А-5' },
    { id: 'i2', order_id: 'o1', name: 'Свічка запалювання NGK BKR6E дуже довга назва для перевірки вузького екрана', sku: 'BKR6E', product_id: 'p2', supplier_id: null, source_type: 'warehouse', item_status: 'pending', buy_price: 0, sell_price: 12000, qty: 3, expected_date: null, storage_bin: 'Б-2' },
    { id: 'i3', order_id: 'o1', name: 'Колодки під замовлення', sku: 'SUP-1', product_id: null, supplier_id: 's1', source_type: 'supplier', item_status: 'ordered', buy_price: 0, sell_price: 90000, qty: 1, expected_date: null, storage_bin: null },
  ] }
const CARDS = [{ id: 'p1', sku: 'W79', barcode: '4011558700508', additional_barcodes: [], photo_url: PHOTO }, { id: 'p2', sku: 'BKR6E', barcode: '0087295122655', additional_barcodes: ['2000998780791'], photo_url: null }]

const modules = {
  '@/components/Layout': `import React from 'react';export function Layout({title,actions,children}){return <div><header className="flex flex-wrap items-center gap-2 p-3"><h1 data-title className="text-lg font-bold">{title}</h1>{actions}</header><main id="app-main-scroll" className="p-3">{children}</main></div>}`,
  '@/components/ui/Toast': `export const toast=Object.assign(m=>window.fx.messages.push(m),{error:m=>window.fx.errors.push(m),warning:m=>window.fx.warnings.push(m),success:m=>window.fx.messages.push(m)});export function ToastContainer(){return null}`,
  '@/components/LiveCameraButton': `import React from 'react';export function LiveCameraButton({className,label}){return <button type="button" data-live-camera aria-label={label} className={className}>cam</button>}`,
  '@/lib/audioService': `export const playSuccessBeep=()=>window.fx.sounds.push('ok');export const playWarning=()=>window.fx.sounds.push('warn');export const playErrorTone=()=>window.fx.sounds.push('error');`,
  '@/features/orders/PickingListPrint': `export const printPickingList=()=>{window.fx.prints.push('list')}`,
  '@/features/labels/LabelDesigner': `export const DEFAULT_BIN_LABEL={};export const loadProductLabelSettings=async()=>({});export const printLabels=async()=>{window.fx.prints.push('label')}`,
  '@/features/products/productApi': `const CARDS=${JSON.stringify(CARDS)};const key=v=>String(v??'').toUpperCase().replace(/[^A-Z0-9]/g,'');
    export const productApi={search:async q=>{window.fx.searches.push(q);await new Promise(done=>setTimeout(done,150));return{data:CARDS.filter(c=>[c.sku,c.barcode,...c.additional_barcodes].some(v=>key(v).includes(key(q))))}},
      get:async id=>({data:CARDS.find(c=>c.id===id)??null}),
      update:async(id,patch)=>{window.fx.updates.push([id,patch]);return{data:{}}},addCrossNumbers:async(id,numbers)=>{window.fx.updates.push([id,numbers]);return{data:[]}}};export const requestDesktopSync=()=>{}`,
  '@/features/inventory/pickingApi': `export const PICKING_STATUSES=['new'];export const inPickingQueue=()=>true;
    const clone=()=>JSON.parse(JSON.stringify(window.fx.order));
    export const pickingApi={listOrders:async()=>({data:[clone()]}),getOrderDetails:async()=>({data:clone()}),
      pickItem:async(id,status)=>{window.fx.picks.push([id,status]);window.fx.order.items.find(i=>i.id===id).item_status=status;return{data:{success:true}}},
      updatePickupCell:async(id,cell)=>{window.fx.cells.push(cell);window.fx.order.pickup_cell=cell;return{data:{success:true}}}};`,
}
const entry = `
import React from 'react';import{createRoot}from'react-dom/client';import{MemoryRouter}from'react-router-dom';import'/src/index.css';
window.fx={order:${JSON.stringify(ORDER)},picks:[],cells:[],messages:[],warnings:[],errors:[],sounds:[],prints:[],searches:[],updates:[]};
const{default:WarehousePicking}=await import('/src/features/inventory/WarehousePicking.tsx');
createRoot(document.getElementById('root')).render(<MemoryRouter initialEntries={['/inventory/picking?orderId=o1']}><WarehousePicking/></MemoryRouter>);
`
const server = await createServer({
  cacheDir: createSmokeCache(), configFile: false, root: path.join(root, 'apps/web'), logLevel: 'error',
  esbuild: { jsx: 'automatic' }, resolve: { alias: { '@': path.join(root, 'apps/web/src') } },
  optimizeDeps: { include: ['react', 'react-dom', 'react-dom/client', 'react-router-dom', 'lucide-react'] },
  server: { host: '127.0.0.1', port: 0 }, plugins: [tailwindcss(), {
    name: 'picking-scan-fixture', enforce: 'pre',
    resolveId(id) { if (id === 'virtual:picking-scan.tsx' || id in modules) return '\0' + id },
    async load(id) {
      if (id === '\0virtual:picking-scan.tsx') return transformWithEsbuild(entry, 'fixture.tsx', { loader: 'tsx', jsx: 'automatic' })
      const normalized = id.replaceAll('\\', '/')
      for (const [key, source] of Object.entries(modules)) {
        const file = '/src/' + key.slice(2)
        if (id === '\0' + key || normalized.endsWith(file + '.ts') || normalized.endsWith(file + '.tsx')) return transformWithEsbuild(source, 'mock.tsx', { loader: 'tsx', jsx: 'automatic' })
      }
    },
    configureServer(vite) { vite.middlewares.use('/picking-scan-test', async (_req, res) => {
      res.setHeader('content-type', 'text/html; charset=utf-8')
      res.end(await vite.transformIndexHtml('/picking-scan-test', '<html><head><meta name="viewport" content="width=device-width, initial-scale=1.0"></head><body><div id="root"></div><script type="module" src="/@id/__x00__virtual:picking-scan.tsx"></script></body></html>'))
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
      // 04.12.2026: заводський код, якого немає в картках, програма питає в сервера (база постачальників) — тут
      // вигадана відповідь; будь-який інший зовнішній запит — помилка.
      const barcodeAsked = []
      await page.route('**/*', route => {
        const url = route.request().url()
        if (url.startsWith('data:') || new URL(url).origin === new URL(base).origin) return route.continue()
        const asked = /\/api\/v1\/supplier-offers\/by-barcode\?q=(\d+)$/.exec(url)
        if (asked) {
          barcodeAsked.push(asked[1])
          const articles = asked[1] === '5900000000017' ? [{ number: 'BKR 6E', number_code: 'BKR6E', brand: 'NGK', name: 'Свічка запалювання', supplier: 'Автотехнікс' }] : []
          return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: { barcode: asked[1], articles, product_ids: [] } }) })
        }
        blocked.push(url); return route.abort()
      })
      await page.goto(base + 'picking-scan-test')
      const scan = page.locator('input[data-picking-scan]')
      await scan.waitFor({ timeout: 30000 })
      const line = id => page.locator(`[data-picking-item="${id}"]`)
      const fx = () => page.evaluate(() => window.fx)
      const send = async code => { await scan.fill(code); await scan.press('Enter') }

      // Поле сканера — те саме, куди «курок» камери кладе код; значок камери поруч.
      assert.notEqual(await scan.getAttribute('data-scan-field'), null, view.name + ': поле позначене для камери')
      assert.equal(await page.locator('[data-live-camera]').count(), 1, view.name + ': значок камери біля поля')
      // Позиції — за комірками; фото є в картки з фото, без фото — заглушка.
      assert.deepEqual(await page.locator('[data-picking-item]').evaluateAll(nodes => nodes.map(node => node.getAttribute('data-picking-item'))), ['i1', 'i2'])
      await line('i1').locator('img[data-picking-photo]').waitFor({ timeout: 10000 })
      assert.equal(await line('i2').locator('img[data-picking-photo]').count(), 0)
      assert.match(await line('i1').innerText(), /Комірка: А-5/)

      // 1. Чужий код: нічого не відмічено, звук помилки.
      await send('4820000000001')
      await page.waitForFunction(() => window.fx.errors.length === 1)
      assert.deepEqual((await fx()).picks, [], view.name + ': чужий код нічого не відмічає')

      // 2. Штрихкод з упаковки (з артикулом W79 не збігається) → позицію зібрано.
      await send('4011558700508')
      await page.waitForFunction(() => document.querySelector('[data-picking-item="i1"]')?.getAttribute('data-picked') === 'yes')
      assert.deepEqual((await fx()).picks, [['i1', 'arrived']], view.name + ': зібрано за штрихкодом')
      assert.equal(await scan.inputValue(), '', view.name + ': поле очищене для наступного скану')

      // 3. Три штуки: перший і другий скан лише рахують, третій — «зібрано». Додатковий штрихкод картки теж годиться.
      // Два коди поспіль, не чекаючи відповіді (пошук картки тут навмисно повільний, 150 мс): жоден не губиться.
      await send('0087295122655'); await send('2000998780791')
      await line('i2').locator('[data-picking-progress]').waitFor({ timeout: 10000 })
      await page.waitForFunction(() => document.querySelector('[data-picking-item="i2"] [data-picking-progress]')?.textContent === 'Відскановано 2 з 3')
      assert.equal((await fx()).picks.length, 1, view.name + ': дві штуки з трьох — позиція ще не зібрана')
      assert.equal(await line('i2').getAttribute('data-picked'), 'no')

      // «Зібрати все» питає вікном програми; «Скасувати» нічого не змінює.
      let nativeDialogs = 0
      page.on('dialog', dialog => { nativeDialogs += 1; void dialog.dismiss() })
      await page.locator('[data-picking-all]').click()
      const dialog = page.getByRole('dialog')
      await dialog.waitFor({ timeout: 10000 })
      assert.match(await dialog.innerText(), /Позначити всі як зібрані\?[\s\S]*\(1\)/)
      await dialog.getByRole('button', { name: 'Скасувати' }).click()
      await dialog.waitFor({ state: 'detached', timeout: 10000 })
      assert.equal(nativeDialogs, 0, view.name + ': системного вікна браузера немає')
      assert.equal((await fx()).picks.length, 1)

      if (view.phone) {
        // Кнопка під палець і на всю ширину рядка; сторінка не їде вбік.
        const box = await line('i2').evaluate(node => { const row = node.getBoundingClientRect(), b = node.querySelector('[data-picking-take]').getBoundingClientRect(); return { row: Math.round(row.width), width: Math.round(b.width), height: Math.round(b.height) } })
        assert.ok(box.height >= 48 && box.width >= box.row * 0.8, 'кнопка «Взято зі складу» під палець: ' + JSON.stringify(box))
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
        assert.ok(overflow <= 0, 'сторінка не їде вбік (' + overflow + ')')
      }
      if (shots) await page.screenshot({ path: path.join(shots, `picking-scan-${view.name}.png`), fullPage: true })

      await scan.focus()
      await send('BKR-6E')
      await page.waitForFunction(() => document.querySelector('[data-picking-item="i2"]')?.getAttribute('data-picked') === 'yes')
      assert.deepEqual((await fx()).picks, [['i1', 'arrived'], ['i2', 'arrived']], view.name + ': третя штука (за артикулом) — зібрано')
      // 4. Той самий товар ще раз — «уже зібрано», нічого не відмічається вдруге.
      await send('4011558700508')
      await page.waitForFunction(() => window.fx.warnings.some(text => text.startsWith('Уже зібрано')))
      assert.equal((await fx()).picks.length, 2)
      // 5. «Скасувати» повертає позицію, і рахунок штук починається заново.
      await line('i2').getByRole('button', { name: /скасувати/ }).click()
      await page.waitForFunction(() => document.querySelector('[data-picking-item="i2"]')?.getAttribute('data-picked') === 'no')
      assert.equal(await line('i2').locator('[data-picking-progress]').count(), 0)
      // 6. Заводський код з коробки, якого немає в картці (у ній інший заводський), — через базу постачальників
      // знаходиться артикул BKR 6E і рахується штука. Справжній артикул і код картки не перезаписуються.
      await send('5900000000017')
      await page.waitForFunction(() => document.querySelector('[data-picking-item="i2"] [data-picking-progress]')?.textContent === 'Відскановано 1 з 3')
      assert.deepEqual(barcodeAsked, ['4820000000001', '5900000000017'], view.name + ': сервер питали лише про коди, яких немає в картках')
      await page.waitForTimeout(300)
      assert.deepEqual((await fx()).updates, [], view.name + ': справжній артикул і код картки лишились')

      assert.deepEqual(errors, [], view.name + ': помилки сторінки')
      assert.deepEqual(blocked, [], view.name + ': жодних зовнішніх запитів')
      cases.push(view.name)
      await context.close()
    }
  } finally { await browser.close() }
} finally { await server.close() }
console.log(JSON.stringify({ passed: true, cases, liveWrites: 0, externalRequests: 0 }))
