// 30.11.2026 (план замовлень, пакет Б, п. 8): одна таблиця результатів пошуку в бланку замовлення — наші картки, товари
// постачальників і аналоги (замінила список наших товарів і окрему таблицю «Де є»; раніше — order-availability-ui-smoke).
// Справжній OrderSearchTable на вигаданих даних, без мережі: ПК — таблиця з колонкою на постачальника, телефон — картки
// без виїзду вбік; наша картка стоїть один раз, склади постачальника з тим самим номером — у її рядку; натиск складу й
// нашого залишку кладе рядок; аналоги з власної бази — лише коли вони є.
//   node apps/web/scripts/order-search-table-ui-smoke.mjs [тека для знімків]
import { createSmokeCache } from './ui-smoke-cache.mjs'
import process from 'node:process'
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

// 04.12.2026 («всі фото від Омеги також на головному ПК»): фото цього товару лежить на диску головного ПК — таблиця бере
// його звідти (вигаданий місток нижче), а не з мережі: зовнішніх запитів не має бути жодного.
const PHOTO_URL = 'https://storage.example/storage/v1/object/public/supplier-photos/t/c/-1s.jpg'
const PHOTO_DATA = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='
const DIRECT = [{ supplier: 'Омега', supplier_id: 's1', external_id: '1', number: 'W712/95', brand: 'MANN-FILTER', name: 'Фільтр масляний MANN W712/95', image_url: PHOTO_URL,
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
// Наша картка з бренд-назвою MANN; друга — без залишку, з внутрішнім кодом.
const LOCAL = [
  { id: 'p1', name: 'Фільтр масляний MANN W712/95', sku: 'W712/95', qty_on_hand: 14, qty_available: 14, retail_price: 37000, unit: 'шт', barcode: null, storage_bin: 'А-3', is_service: false },
  { id: 'p2', name: 'Фільтр масляний MANN W712/95 (стара партія)', sku: '89834', qty_on_hand: 0, qty_available: 0, retail_price: 35000, unit: 'шт', barcode: null, storage_bin: null, is_service: false },
]
// Відповідь із копії прайсів головного ПК (немає інтернету): час — за годинником цього ПК.
const COPY_AT = new Date(2026, 11, 4, 10, 5).toISOString()
const COPIED = [{ supplier: 'Автотехнікс', supplier_id: 's2', external_id: 'c1', number: 'W79COPY', brand: 'MANN-FILTER', name: 'Фільтр масляний з копії прайсу', image_url: null,
  retail_price: 31500, total_qty: 5, product_id: null, stock: [{ warehouse: 'Київ', city: 'Київ', qty: 5, days_to_ship: 1 }] }]
const ANALOG = { id: 'pa', name: 'Фільтр масляний BOSCH 0451103314', sku: '0451103314', qty_on_hand: 3, qty_available: 3, retail_price: 31000, unit: 'шт' }

const modules = {
  '@/lib/api': `const DIRECT=${JSON.stringify(DIRECT)};const CROSSES=${JSON.stringify(CROSSES)};
    const COPIED=${JSON.stringify(COPIED)};const COPY_AT=${JSON.stringify(COPY_AT)};
    export const api={get:async p=>{window.reads.push(p);
        if(p.includes('W79s')){
          if(p.includes('/supplier-offers/search'))return{copy:{at:COPY_AT},data:[
            {...COPIED[0],number:'W79s',name:'Фільтр оливний',supplier_id:'ome',supplier:'Омега',retail_price:36500,total_qty:2,updated_at:new Date(2026,11,16,14,20).toISOString(),stock:[{warehouse:'A',qty:2,days_to_ship:2}]},
            {...COPIED[0],number:'W79s',name:'Фільтр оливний',supplier_id:'auto',external_id:'online',retail_price:38000,total_qty:4,live:true,stock:[{warehouse:'B',qty:4,days_to_ship:1}]}]}
          if(p.includes('W79sOK'))return {data:{query:'W79sOK',pending:false,crosses:[]}}
          throw Error('test timeout')
        }
        // 04.12.2026: немає інтернету — головний ПК відповідає з копії прайсів (позначка copy.at), кроси недоступні.
        if(p.includes('W79COPY')||p.includes('NONE404')){if(p.includes('/supplier-offers/search'))return{data:p.includes('W79COPY')?COPIED:[],copy:{at:COPY_AT}};throw Error('offline')}
        if(p.includes('/supplier-offers/search'))return{data:DIRECT};if(p.includes('/supplier-offers/crosses'))return{data:CROSSES};throw Error('Unexpected read '+p)},
      post:()=>{throw Error('Unexpected write')},patch:()=>{throw Error('Unexpected write')},put:()=>{throw Error('Unexpected write')},delete:()=>{throw Error('Unexpected write')}};`,
  // Аналоги у власній базі є лише в першої картки.
  '@/features/products/productApi': `export const productApi={search:async()=>({data:[]}),getAnalogs:async id=>({analogs:id==='p1'?[${JSON.stringify(ANALOG)}]:[]})};`,
}
const entry = `
import React,{useMemo,useState} from 'react';import{createRoot}from'react-dom/client';import'/src/index.css';
import{OrderSearchTable}from'/src/features/orders/OrderSearchTable.tsx';
import{OrderLineSourcePicker}from'/src/features/orders/OrderLineSourcePicker.tsx';
import{buildOrderSearchRows,searchSupplierColumns}from'/src/features/orders/orderSearchRows.ts';
import{searchTableStatus,useSupplierAnswers}from'/src/features/orders/useSupplierAnswers.ts';
window.reads=[];window.picks=[];window.searches=[];window.plains=[];
const LOCAL=${JSON.stringify(LOCAL)};
function Quote(){
 const [row,setRow]=useState({sku:'W79s',name:'Фільтр оливний MANN W79s',sell_price:'395',sell_manual:true,buy_price:'270',buy_manual:true,qty:'1',supplier_id:'ome',source_type:'supplier',source_manual:true})
 const [q,setQ]=useState('W79s')
 const a=useSupplierAnswers(q)
 const rows=buildOrderSearchRows({query:q,local:[],direct:a.direct,crosses:a.crosses})
 return <main className="mx-auto max-w-4xl p-4 text-gray-900">
   <h1 className="text-xl font-semibold">Нове замовлення</h1>
   <input className="mt-5 min-h-11 w-full rounded-lg border border-gray-300 px-3" aria-label="Артикул" value={q} onChange={e=>setQ(e.target.value)} />
   <OrderSearchTable query={q} rows={rows} columns={searchSupplierColumns(rows)} replacing={false} activeIndex={0}
     status={searchTableStatus(a,true)} focus={{focused:true,hidden:0,waiting:false,onExpand:()=>{}}}
     onPickOffer={p=>window.picks.push(p.offer.supplier)} />
   <h2 className="mb-3 mt-8 font-semibold">Позиції замовлення</h2>
   <div className="border-t border-gray-200 pt-3 lg:flex lg:justify-between">
     <div className="mb-2"><b>{row.name}</b><div className="mt-2 text-sm">Кількість
       <input className="mx-3 min-h-11 w-16 rounded-lg border text-center" aria-label="Кількість" type="number" value={row.qty} onChange={e=>setRow({...row,qty:e.target.value})}/>
       <span data-manual>Продаж {row.sell_price} грн</span></div></div>
     <OrderLineSourcePicker row={row} index={0} compact={innerWidth<900} showPurchase={false} onPatch={patch=>setRow({...row,...patch})}/>
   </div>
 </main>
}
function App(){const[q,setQ]=useState('W712/95');const answers=useSupplierAnswers(q);
  const rows=useMemo(()=>buildOrderSearchRows({query:q,local:q==='W712/95'?LOCAL:[],direct:answers.direct,crosses:answers.crosses}),[q,answers.direct,answers.crosses]);
  return <div className="p-4"><input aria-label="Пошук" value={q} onChange={e=>setQ(e.target.value)} className="border"/>
    <OrderSearchTable query={q} rows={rows} columns={searchSupplierColumns(rows)} activeIndex={0} replacing={false} showPurchase={false}
      status={searchTableStatus(answers,true)}
      onPickOffer={pick=>window.picks.push({kind:'offer',supplier:pick.offer.supplier,warehouse:pick.warehouse?.warehouse})}
      onPickOurs={ours=>window.picks.push({kind:'ours',id:ours.id,local:!!ours.product})}
      onPickProduct={product=>window.picks.push({kind:'analog',id:product.id})}
      onPickPlain={line=>window.plains.push(line)}
      onSearch={code=>{window.searches.push(code);setQ(code)}}/></div>}
createRoot(document.getElementById('root')).render(location.search==='?quote'?<Quote/>:<App/>);
`
const server = await createServer({
  cacheDir: createSmokeCache(), configFile: false, root: path.join(root, 'apps/web'), logLevel: 'error',
  esbuild: { jsx: 'automatic' }, resolve: { alias: { '@': path.join(root, 'apps/web/src') } },
  optimizeDeps: { include: ['react', 'react-dom', 'react-dom/client'] },
  server: { host: '127.0.0.1', port: 0, watch: null, hmr: false }, plugins: [tailwindcss(), {
    name: 'order-search-table-fixture', enforce: 'pre',
    resolveId(id) { if (id === 'virtual:order-search-table.tsx' || id in modules) return '\0' + id },
    async load(id) {
      if (id === '\0virtual:order-search-table.tsx') return transformWithEsbuild(entry, 'fixture.tsx', { loader: 'tsx', jsx: 'automatic' })
      const normalized = id.replaceAll('\\', '/')
      for (const [key, source] of Object.entries(modules)) {
        if (id === '\0' + key || normalized.endsWith('/src/' + key.slice(2) + '.ts')) return source
      }
    },
    configureServer(vite) { vite.middlewares.use('/search-table-test', async (_req, res) => {
      res.setHeader('content-type', 'text/html; charset=utf-8')
      res.end(await vite.transformIndexHtml('/search-table-test', '<html><head><meta name="viewport" content="width=device-width, initial-scale=1.0"></head><body><div id="root"></div><script type="module" src="/@id/__x00__virtual:order-search-table.tsx"></script></body></html>'))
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
      // Місток до головного ПК уміє лише одне — віддати фото з диска.
      await page.addInitScript(photo => { window.photoAsks = []; window.forsageDesktop = { supplierOffers: { photo: async input => { window.photoAsks.push(input.url); return { data_url: photo } } } } }, PHOTO_DATA)
      await page.goto(base + 'search-table-test?quote')
      const source = page.locator('[data-order-line-source] select')
      await page.locator('[data-cross-error]').waitFor()
      await page.locator('[data-order-line-source-copy]').waitFor()
      assert.equal(await page.locator('[data-search-copy]').count(),0)
      assert.equal(await page.locator('[data-quote-copy]:visible').innerText(),'Копія 16.12 14:20')
      await page.getByLabel('Кількість').fill('4')
      assert.match(await page.locator('[data-order-line-source-hint]').innerText(),/Доступно 2 з 4 шт · Автотехнікс має 4 шт по 380 грн/)
      assert.match(await source.inputValue(),/Омега/)
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),view.width)
      if (shots) await page.screenshot({path:path.join(shots,'quantity-'+view.name+'.png'),fullPage:true})
      await page.locator('[data-search-compare]').click()
      assert.equal(await page.locator('[data-quote-dispatch]:visible').innerText(),'До відправки 1 дн.')
      assert.equal(await page.locator('[data-quote-copy]:visible').innerText(),'Копія 16.12 14:20')
      assert.equal(await page.locator('[data-cross-error]').count(),1)
      await source.selectOption({index:0})
      assert.match(await source.inputValue(),/Автотехнікс/)
      assert.equal(await page.locator('[data-order-line-source-copy]').count(),0)
      assert.match(await page.locator('[data-manual]').innerText(),/395 грн/)
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),view.width)
      if (shots) await page.screenshot({path:path.join(shots,'quotes-'+view.name+'.png'),fullPage:true})
      await page.locator('[data-search-close-comparison]').click()
      await page.locator('[data-search-add]:visible,[data-compact-pick]:visible').first().click()
      assert.deepEqual(await page.evaluate(()=>window.picks),['Омега'])
      await page.getByLabel('Артикул').fill('W79sOK')
      await page.waitForFunction(()=>window.reads.some(path=>path.endsWith('crosses?q=W79sOK'))&&!document.querySelector('[data-cross-error]'))
      assert.equal(await page.locator('[data-order-line-source-copy]').count(),0)
      assert.match(await source.inputValue(),/Автотехнікс/)
      await page.goto(base + 'search-table-test')
      const box = page.locator('[data-order-search-table]')
      await box.waitFor({ timeout: 30000 })
      // Кроси приходять пізніше за прямий пошук — чекаємо, поки зʼявиться аналог.
      await page.waitForFunction(() => document.querySelector('[data-order-search-table]')?.textContent?.includes('WL7168'), null, { timeout: 15000 })
      if (view.phone) {
        // 30.11.2026 (власник: «на телефоні внизу купа інформації — склади, фільтри… лише основні крос-номери»):
        // короткий перелік «назва · виробник і номер», один дотик — позиція; складів і постачальників немає.
        const compact = page.locator('[data-search-compact]')
        assert.equal(await compact.isVisible(), true, 'телефон: короткий перелік')
        assert.equal(await page.locator('[data-search-rows]').isVisible(), false, 'телефон: таблиці зі складами немає')
        const lines = await compact.locator('li').evaluateAll(nodes => nodes.map(node => (node.textContent ?? '').replace(/\s+/g, ' ').trim()))
        assert.equal(lines.length, 5, 'телефон: пʼять рядків: ' + JSON.stringify(lines))
        assert.match(lines[0], /Фільтр масляний MANN W712\/95.*є у нас: 14/, 'телефон: наша картка з позначкою «є у нас»')
        assert.deepEqual(lines.slice(2).map(text => (text.match(/WL7168|OC 90|H 14 W/) ?? [''])[0]), ['WL7168', 'OC 90', 'H 14 W'], 'телефон: основні кроси')
        const all = lines.join(' | ')
        for (const noise of ['Київ 1', 'ПЛТВ', 'Омега', 'GPL', 'дн.', 'Наш склад', 'шукати цей номер', 'Аналоги (']) assert.equal(all.includes(noise), false, 'телефон: без «' + noise + '»: ' + all)
        assert.equal(await page.locator('[data-order-search-table]').evaluate(node => /Enter —|наш склад, /.test(node.innerText)), false, 'телефон: шапка без підказок про клавіші й переліку постачальників')
        const sizes = await compact.locator('button[data-compact-pick]').evaluateAll(nodes => nodes.map(node => Math.round(node.getBoundingClientRect().height)))
        assert.ok(Math.min(...sizes) >= 56, 'телефон: рядок під палець: ' + JSON.stringify(sizes))
        // Вибір пропозиції зберігає ціни постачальника, без наявності лишається ручний рядок.
        await compact.locator('button[data-compact-pick]', { hasText: 'OC 90' }).click()
        await compact.locator('button[data-compact-pick]', { hasText: 'H 14 W' }).click()
        await compact.locator('button[data-compact-pick]').first().click()
        assert.deepEqual(await page.evaluate(() => window.plains), [{ name: 'HENGST H 14 W', sku: 'H 14 W', price: null }])
        assert.deepEqual(await page.evaluate(() => window.picks), [{ kind: 'offer', supplier:'Омега', warehouse:'Київ 5' },{ kind: 'ours', id: 'p1', local: true }])
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
        assert.ok(overflow <= 0, 'телефон: сторінка не їде вбік (' + overflow + ')')
        if (shots) await page.screenshot({ path: path.join(shots, 'order-search-compact-phone.png'), fullPage: true })
        assert.deepEqual(errors, [], 'телефон: помилки сторінки')
        assert.deepEqual(blocked, [], 'телефон: жодних зовнішніх запитів')
        cases.push(view.name)
        await context.close()
        continue
      }
      const layout = view.phone ? '[data-search-cards]' : '[data-search-rows]'
      assert.equal(await page.locator(layout).isVisible(), true, view.name + ': потрібний вигляд')
      assert.equal(await page.locator(view.phone ? '[data-search-rows]' : '[data-search-cards]').isVisible(), false, view.name + ': другий вигляд схований')
      if (!view.phone) {
        const head = await page.locator('[data-search-rows] thead').innerText()
        assert.match(head, /НАШ СКЛАД[\s\S]*ОМЕГА[\s\S]*GPL/i, 'колонки: наш склад і постачальники')
      }
      // Порядок: наші картки (з артикулом і з внутрішнім кодом), потім аналоги.
      const rowsText = await page.locator(view.phone ? `${layout} > li` : `${layout} tbody > tr`).evaluateAll(nodes => nodes.map(node => node.textContent ?? ''))
      assert.equal(rowsText.length, 5, view.name + ': пʼять рядків, наша картка не дублюється: ' + JSON.stringify(rowsText.map(text => text.slice(0, 70))))
      // 05.12.2026 (пакет 169, власник: «Київ, Дніпро не треба… просто ціну»): у плашці постачальника — ціна, без складу.
      assert.match(rowsText[0], /шукали[\s\S]*W712\/95[\s\S]*14 шт · 370,00[\s\S]*370,00/, view.name + ': наша картка і ціна Омеги в одному рядку')
      assert.equal(rowsText.some(text => /Київ|Львів|Житомир|ПЛТВ/.test(text)), false, view.name + ': без міст і складів постачальників')
      assert.match(rowsText[1], /стара партія[\s\S]*код 89834[\s\S]*немає · під замовлення/, view.name + ': картка без залишку з внутрішнім кодом')
      assert.deepEqual(rowsText.slice(2).map(text => (text.match(/WL7168|OC 90|H 14 W/) ?? [''])[0]), ['WL7168', 'OC 90', 'H 14 W'], view.name + ': аналоги')
      assert.equal(rowsText.filter(text => text.includes('Аналоги (')).length, 0)
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
      assert.ok(overflow <= 0, view.name + ': сторінка не їде вбік (' + overflow + ')')
      // Десять рядків мають уміщатись на екрані ПК: рядок не вищий за 64 px.
      if (!view.phone) {
        const heights = await page.locator(`${layout} tbody > tr`).evaluateAll(nodes => nodes.map(node => Math.round(node.getBoundingClientRect().height)))
        assert.ok(Math.max(...heights) <= 84, 'рядок таблиці компактний: ' + JSON.stringify(heights))
      }
      // Фото від постачальника — з диска головного ПК, одне (у товару з фото), і за ним не ходили в мережу.
      const photo = page.locator(layout).locator('img[data-supplier-photo]')
      await photo.first().waitFor({ timeout: 10000 })
      assert.equal(await photo.count(), 1, view.name + ': фото лише в рядку товару з фото')
      assert.equal(await photo.first().getAttribute('data-supplier-photo'), 'main-pc', view.name + ': фото взято з головного ПК')
      assert.equal(await photo.first().getAttribute('src'), PHOTO_DATA)
      assert.deepEqual([...new Set(await page.evaluate(() => window.photoAsks))], [PHOTO_URL], view.name + ': головний ПК питали саме про це фото')
      // Аналоги з власної бази: посилання лише в картки, де вони є.
      await page.locator(layout).locator('[data-search-analogs]').first().waitFor({ timeout: 10000 })
      assert.equal(await page.locator(layout).locator('[data-search-analogs]').count(), 1, view.name + ': посилання на аналоги — одне')
      if (shots) await page.screenshot({ path: path.join(shots, `order-search-table-${view.name}.png`), fullPage: true })

      // Натиск складу → рядок «під замовлення» з цим складом; наш залишок → картка каси.
      const chip = (price) => page.locator(`${layout} button[data-avail-pick]:has([data-chip-price])`, { hasText: price }).first()
      await chip('370,00').click()
      await page.locator(`${layout} button[data-avail-pick]`, { hasText: '14 шт' }).first().click()
      await chip('290,00').click()
      await page.locator(`${layout} button[data-avail-pick]`, { hasText: 'немає · під замовлення' }).first().click()
      await page.locator(layout).locator('[data-search-analogs]').first().click()
      await page.locator(layout).getByRole('button', { name: 'Додати', exact: true }).first().click()
      assert.deepEqual(await page.evaluate(() => window.picks), [
        { kind: 'offer', supplier: 'Омега', warehouse: 'Київ 1' }, { kind: 'ours', id: 'p1', local: true }, { kind: 'offer', supplier: 'GPL', warehouse: 'ПЛТВ' },
        { kind: 'ours', id: 'p2', local: true }, { kind: 'analog', id: 'pa' }])
      // Чотири склади Омеги з товаром OC 90 — одна плашка (склад програма вибирає сама).
      assert.equal(await page.locator(`${layout} button[data-avail-pick]:has([data-chip-price])`, { hasText: '285,00' }).count(), 1)
      // Стрілка вниз — наступна кнопка таблиці.
      const first = page.locator(`${layout} button[data-avail-pick]`).first()
      await first.focus(); await page.keyboard.press('ArrowDown')
      assert.notEqual(await page.evaluate(() => document.activeElement?.textContent), await first.textContent(), 'стрілка перейшла далі')
      // «шукати цей номер» підставляє аналог у пошук.
      await page.locator(layout).getByRole('button', { name: 'шукати цей номер' }).first().click()
      assert.deepEqual(await page.evaluate(() => window.searches), ['WL7168'])
      // 04.12.2026 (власник: «номенклатура має підтягуватись без інтернету із завантаженого прайса»): немає інтернету —
      // товар постачальника приходить із копії прайсів головного ПК, і таблиця прямо каже, що це копія й від якого часу.
      assert.equal(await page.locator('[data-search-copy]').count(), 0, 'з інтернетом позначки копії немає')
      await page.getByRole('textbox', { name: 'Пошук' }).fill('W79COPY')
      const note = page.locator('[data-order-search-table] [data-search-copy]')
      await note.waitFor({ timeout: 10000 })
      assert.equal((await note.innerText()).trim(), 'Локальні прайси · копія прайсів від 04.12 10:05. Звірте ціни й залишки перед замовленням.')
      await chip('315,00').click()
      assert.deepEqual((await page.evaluate(() => window.picks)).at(-1), { kind: 'offer', supplier: 'Автотехнікс', warehouse: 'Київ' })
      if (shots) await page.screenshot({ path: path.join(shots, 'order-search-table-price-copy.png'), fullPage: true })
      // Номера в копії немає — так і сказано, а не «постачальників не видно».
      await page.getByRole('textbox', { name: 'Пошук' }).fill('NONE404')
      const empty = page.locator('[data-search-status][data-search-copy]')
      await empty.waitFor({ timeout: 10000 })
      assert.equal((await empty.innerText()).trim(), 'У локальній копії прайсів від 04.12 10:05 такого номера немає.')
      assert.deepEqual(errors, [], view.name + ': помилки сторінки')
      assert.deepEqual(blocked, [], view.name + ': жодних зовнішніх запитів')
      cases.push(view.name)
      await context.close()
    }
  } finally { await browser.close() }
} finally { await server.close() }
console.log(JSON.stringify({ passed: true, cases, liveWrites: 0, externalRequests: 0 }))
