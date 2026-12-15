// Real order pages with synthetic services, isolated browser storage and no external traffic.
/* global fixture */
import process from 'node:process'
import { createSmokeCache } from './ui-smoke-cache.mjs'
import assert from 'node:assert/strict'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { chromium } from 'playwright'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')
const require = createRequire(path.join(root, 'apps/web/package.json'))
const { createServer, transformWithEsbuild } = await import(pathToFileURL(require.resolve('vite')).href)
const { default: tailwindcss } = await import(pathToFileURL(require.resolve('@tailwindcss/vite')).href)
const mocks = {
  '@/features/orders/orderApi': 'export const orderApi=fixture.orders',
  '@/features/products/productApi': 'export const productApi={search:async()=>({data:[]})};export function requestDesktopSync(){throw Error("Unexpected sync")}',
  '@/features/customers/customerApi': 'export const customerApi=fixture.customers',
  '@/features/customers/customerVehiclesApi': 'export const customerVehiclesApi={list:async()=>{if(fixture.vehicleFail)throw Error("Garage unavailable");return{data:[]}}}',
  '@/features/suppliers/supplierApi': 'export const supplierApi={list:async()=>({data:[]})}',
  '@/features/admin/adminApi': 'export const adminApi={getSettings:async()=>({data:{quick_percents:[]}})}',
  '@/features/admin/pricingApi': 'export const pricingApi={}',
  '@/lib/api': 'export const api=fixture.api',
  '@/lib/vehicleOcr': 'export const recognizeVehicleImage=()=>{throw Error("Unexpected paid OCR")}',
  '@/stores/authStore': 'export const useAuthStore=Object.assign(select=>select(fixture.auth),{getState:()=>fixture.auth})',
  '@/components/ui/Toast': 'export const toast={error:m=>fixture.errors.push(m),warning:m=>fixture.warnings.push(m),success:m=>fixture.messages.push(m)};export function ToastContainer(){return null}',
  '@/components/Layout': 'export function Layout({children,title,actions}){return <main><h1>{title}</h1>{actions}{children}</main>}',
  '@/components/Sidebar': 'export function Sidebar(){return null}',
}
const entry = `import React from'react';import{createRoot}from'react-dom/client';import{MemoryRouter,Routes,Route,useNavigate}from'react-router-dom';import Form from'/src/features/orders/OrderFormPage.tsx';import Orders from'/src/features/orders/OrdersPage.tsx';import'/src/index.css';
import {orderMatchesListSearch} from '/src/features/orders/orderListFilter.ts';
fixture.matches=orderMatchesListSearch;
function Back(){const nav=useNavigate();return <button onClick={()=>nav(-1)}>Back</button>}
createRoot(document.getElementById('root')).render(<MemoryRouter initialEntries={[fixture.start]}><Routes><Route path='/orders/new' element={<Form/>}/><Route path='/orders' element={<Orders/>}/><Route path='/orders/:id' element={<Back/>}/><Route path='/chats' element={<Orders/>}/></Routes></MemoryRouter>);`
const bootstrap = `
window.forsageDesktop={};window.fixture={start:window.testStart,largeHistory:window.testLargeHistory??false,reads:[],pending:[],writes:[],errors:[],warnings:[],messages:[],historyFail:!window.testLargeHistory,defaultFail:window.testDefaultFail??false,auth:{offlineMode:false,session:{user:{id:'synthetic-staff',app_metadata:{role:'owner',tenant_id:'synthetic'}}}}};
fixture.customer=(id,name)=>({id,full_name:name,phone:'+380671234567',debt_balance:0});
fixture.customers={list:params=>{fixture.reads.push({kind:'customer',...params});if(!params.search){if(fixture.defaultFail)return Promise.reject(Error('Default list failed'));return Promise.resolve({data:[]})}return new Promise((resolve,reject)=>fixture.pending.push({query:params.search,resolve,reject}))},quickCreate:async(phone,name)=>{fixture.writes.push({phone,name});return{data:fixture.customer('created',name)}},get:async()=>({data:fixture.customer('existing','Існуючий клієнт')})};
fixture.order={id:'synthetic-order',order_number:123,status:'new',source:'walk_in',total_amount:10000,total_paid:0,prepayment:0,created_at:'2026-10-13T08:00:00Z',updated_at:'r1',customer:fixture.customer('existing','Існуючий клієнт'),items:Array.from({length:30},(_,index)=>({id:'item-'+index,name:'Фільтр '+index,sku:'SKU-'+index,qty:1,sell_price:1000,buy_price:500,item_status:index===29?'canceled':'pending',source_type:'supplier',is_draft_note:index===28}))};
fixture.historyRows=[...Array.from({length:230},(_,i)=>({...fixture.order,id:'unrelated-'+i,order_number:1000+i,customer_id:'other',chat_id:'other-chat',customer:fixture.customer('other','Other customer')})),...Array.from({length:14},(_,i)=>({...fixture.order,id:'chat-old-'+i,order_number:2000+i,customer_id:'existing',chat_id:'chat-a',items:[{...fixture.order.items[0],name:'Давнє замовлення чату '+i}]})),...Array.from({length:8},(_,i)=>({...fixture.order,id:'customer-old-'+i,order_number:3000+i,customer_id:'existing',chat_id:'another-chat',items:[{...fixture.order.items[0],name:'Давнє замовлення клієнта '+i}]}))];
fixture.orders={list:async(offset=0,opts={},limit=200,filters={})=>{fixture.reads.push({kind:'orders',offset,limit,...filters});if(fixture.start.startsWith('/chats')&&fixture.historyFail&&(filters.customer_id||filters.chat_id||limit===200))throw Error('History unavailable');let data=fixture.start.startsWith('/chats')?(fixture.largeHistory?fixture.historyRows:[]):[fixture.order];if(filters.customer_id)data=data.filter(o=>o.customer_id===filters.customer_id);if(filters.chat_id)data=data.filter(o=>o.chat_id===filters.chat_id);return{data:data.slice(offset,offset+limit),meta:{has_more:data.length>offset+limit,offset,per_page:limit}}}};
fixture.chat={id:'chat-a',channel_id:'channel',platform_chat_id:'test',first_name:'Історія тест',phone:null,unread_count:0,channel:{id:'channel',name:'Synthetic',platform:'telegram'},customer:fixture.customer('existing','Історія клієнта')};
if(fixture.start.includes('scrollTest')) fixture.orders.list=async()=>({data:Array.from({length:24},(_,i)=>({...fixture.order,id:'o'+i,order_number:i+1})),meta:{has_more:false,offset:0,per_page:50}});
if (fixture.start.includes('allDates')) {
  const customer={id:'sample',full_name:'СТО Маяк',phone:'+380000111222',card_barcode:'2000123400001'}
  const build=(n,status,at,who,name,sku)=>({
    ...fixture.order,id:'test-'+n,customer:who,customer_id:who?.id??null,order_number:n,status,created_at:at,updated_at:at,
    total_amount:36500, total_paid:status==='completed'||status==='archived'?36500:0,
    items:[{...fixture.order.items[0],name,sku,sell_price:36500,product_id:'part-'+n,item_status:status==='ready'?'arrived':status==='completed'||status==='archived'?'handed':'ordered'}],
  })
  const statuses=['completed','new','canceled','archived','ordered']
  const goods=[['Фільтр оливи','W75/3'],['Підшипник маточини','VKBA-1400'],['Ремінь генератора','6PK1100'],['Колодки гальмівні','GDB-1330'],['Свічка запалювання','BK5']]
  const pool=[
    ...Array.from({length:52},(_,i)=>build(5000+i,'ready','2026-10-13T08:00:00Z',{id:'b',full_name:'Тестове авто',phone:'0000000000'},'Пробка','TEST-10')),
    ...Array.from({length:56},(_,i)=>build(7000+i,statuses[i%5],new Date(Date.UTC(2026,8,29-Math.floor(i/2),10)).toISOString(),customer,...goods[i%5])),
    build(8000,'lead','2026-09-29T08:01:00Z',customer,'Чернетка','DRAFT-1'),
    build(8001,'quoted','2026-09-29T08:02:00Z',customer,'Пропозиція','DRAFT-2'),
    {...build(8002,'lead','2026-09-29T08:03:00Z',null,'',''),total_amount:0,items:[],
      vehicle_info:{vin:'TEST112',draft_contact:{name:'Андрій',phone:'000 123-45-67'},draft_list:['Шарова опора','Фільтр W11/27']}},
  ]
  fixture.orders.list=async(offset=0,opts={},limit=200,filters={})=>{
    fixture.reads.push({kind:'orders',offset,limit,...filters})
    const q=filters.search?.trim().toLowerCase()
    const rows=pool.filter(o=>(!filters.status||filters.status.split(',').includes(o.status))&&
      (!filters.date_from||o.created_at>=filters.date_from)&&(!filters.date_to||o.created_at<filters.date_to)&&
      (!q||fixture.matches(o,q)))
    if(q==='старий пошук') await new Promise(resolve=>{fixture.late=resolve})
    return{data:rows.slice(offset,offset+limit),meta:{offset,per_page:limit,has_more:rows.length>offset+limit}}
  }
}
fixture.api={get:async url=>{if(url==='/api/v1/chats')return{data:[fixture.chat]};if(url.endsWith('/messages'))return{data:[]};throw Error('Unexpected API read '+url)},post:()=>{throw Error('Unexpected API write')},patch:()=>{throw Error('Unexpected API write')}};
`
// Keep one prebundled React instance. Dependency rediscovery during navigation
// must not reload this synthetic fixture or reset its evidence counters.
const server = await createServer({ cacheDir: createSmokeCache(), configFile: false, root: path.join(root, 'apps/web'), logLevel: 'error', optimizeDeps: { entries: [], noDiscovery: true, include: ['react', 'react/jsx-runtime', 'react/jsx-dev-runtime', 'react-dom', 'react-dom/client', 'react-router-dom', 'lucide-react', 'zustand', 'zustand/middleware', 'zustand/shallow'] }, esbuild: { jsx: 'automatic' }, resolve: { dedupe: ['react', 'react-dom'], alias: { '@': path.join(root, 'apps/web/src') } }, server: { host: '127.0.0.1', port: 0, hmr: false, watch: null }, plugins: [tailwindcss(), {
  name: 'order-usability-fixtures', enforce: 'pre',
  resolveId(id) { if (id === 'virtual:order-usability.tsx' || Object.hasOwn(mocks, id)) return '\0' + id },
  async load(id) {
    if (id === '\0virtual:order-usability.tsx') return transformWithEsbuild(entry, 'fixture.tsx', { loader: 'tsx', jsx: 'automatic' })
    let source = id.startsWith('\0') ? mocks[id.slice(1)] : undefined
    for (const [name, mock] of Object.entries(mocks)) if (id.replaceAll('\\', '/').replace(/\.tsx?$/, '').endsWith('/src/' + name.slice(2))) source = mock
    if (source) return transformWithEsbuild(source, 'mock.tsx', { loader: 'tsx', jsx: 'automatic' })
  },
  configureServer(vite) { vite.middlewares.use('/order-usability-test', async (_req, res) => { res.setHeader('content-type', 'text/html; charset=utf-8'); res.end(await vite.transformIndexHtml('/order-usability-test', '<html><body><div id="root"></div><script>' + bootstrap + '</script><script type="module" src="/@id/__x00__virtual:order-usability.tsx"></script></body></html>')) }) },
}] })
let browser
try {
  await server.listen()
  browser = await chromium.launch({ headless: true })
  const base = server.resolvedUrls.local[0], errors = [], blocked = []
  const setup = async (start = '/orders/new', defaultFail = false, width = 1440, largeHistory = false) => {
    const page = await browser.newPage({ viewport: { width, height: 1000 } })
    page.setDefaultTimeout(process.env.CI ? 30000 : 10000)
    page.on('pageerror', error => { errors.push(error.message); console.error(error.message) })
    await page.route('**/*', route => new URL(route.request().url()).origin === new URL(base).origin ? route.continue() : (blocked.push(route.request().url()), route.abort()))
    await page.addInitScript(({ start, defaultFail, largeHistory }) => { window.testStart = start; window.testDefaultFail = defaultFail; window.testLargeHistory = largeHistory }, { start, defaultFail, largeHistory })
    await page.goto(base + 'order-usability-test', { timeout: 30000 })
    return page
  }
  const search = page => page.getByPlaceholder("Пошук: Ім'я, Телефон або VIN...")
  const waitQuery = (page, query, count = 1) => page.waitForFunction(({ query, count }) => fixture.pending.filter(row => row.query === query).length >= count, { query, count })

  const retry = await setup()
  await search(retry).fill('+380 (67) 123-45-67')
  await waitQuery(retry, '+380 (67) 123-45-67')
  await retry.evaluate(() => fixture.pending[0].reject(Error('Temporary outage')))
  await retry.getByRole('alert').filter({ hasText: 'Не вдалося перевірити клієнта' }).waitFor()
  assert.equal(await retry.getByText('Клієнтів не знайдено', { exact: true }).count(), 0)
  assert.equal(await retry.getByRole('button', { name: 'Створити нового клієнта', exact: true }).count(), 0)
  await retry.getByRole('button', { name: 'Повторити завантаження', exact: true }).click()
  await waitQuery(retry, '+380 (67) 123-45-67', 2)
  await retry.evaluate(() => fixture.pending[1].resolve({ data: [] }))
  await retry.getByText('Клієнтів не знайдено', { exact: true }).waitFor()
  assert.equal(await search(retry).inputValue(), '+380 (67) 123-45-67')
  await retry.getByRole('button', { name: 'Створити нового клієнта', exact: true }).click()
  assert.equal(await retry.getByLabel('Телефон клієнта', { exact: true }).inputValue(), '+380671234567')
  await retry.getByLabel('Телефон клієнта', { exact: true }).fill('+380931111111')
  await retry.getByRole('button', { name: 'Скасувати', exact: true }).click()
  await retry.getByRole('button', { name: 'Створити нового клієнта', exact: true }).click()
  assert.equal(await retry.getByLabel('Телефон клієнта', { exact: true }).inputValue(), '+380931111111', 'manual phone survives reopening')
  assert.equal(await retry.evaluate(() => fixture.writes.length), 0)
  await retry.close()

  const race = await setup()
  await search(race).fill('Старий запит')
  await waitQuery(race, 'Старий запит')
  await search(race).fill('Новий запит')
  await waitQuery(race, 'Новий запит')
  await race.evaluate(() => fixture.pending[1].resolve({ data: [fixture.customer('new', 'Новий результат')] }))
  await race.getByRole('button', { name: /Новий результат/ }).waitFor()
  await race.evaluate(() => fixture.pending[0].resolve({ data: [fixture.customer('old', 'Старий результат')] }))
  await race.waitForTimeout(100)
  assert.equal(await race.getByRole('button', { name: /Старий результат/ }).count(), 0)
  assert.equal(await search(race).inputValue(), 'Новий запит')
  await search(race).fill('Наступний запит')
  await waitQuery(race, 'Наступний запит')
  assert.equal(await race.getByRole('button', { name: 'Створити нового клієнта', exact: true }).isDisabled(), true)
  await search(race).fill('Останній запит')
  await waitQuery(race, 'Останній запит')
  await race.evaluate(() => { fixture.pending[3].resolve({ data: [] }); fixture.pending[2].reject(Error('Obsolete failed request')) })
  await race.getByText('Клієнтів не знайдено', { exact: true }).waitFor()
  assert.equal(await race.getByRole('alert').count(), 0)
  assert.equal(await search(race).inputValue(), 'Останній запит')
  await race.getByRole('button', { name: 'Створити нового клієнта', exact: true }).click()
  assert.equal(await race.getByLabel('Телефон клієнта', { exact: true }).inputValue(), '', 'name must not become phone')
  await race.close()

  const defaults = await setup('/orders/new', true)
  await defaults.getByRole('alert').waitFor()
  assert.equal(await defaults.getByText('Клієнтів не знайдено', { exact: true }).count(), 0)
  await defaults.evaluate(() => fixture.defaultFail = false)
  await defaults.getByRole('button', { name: 'Повторити завантаження', exact: true }).click()
  await defaults.getByText('Клієнтів не знайдено', { exact: true }).waitFor()
  await defaults.close()

  const garage = await setup()
  await garage.evaluate(() => fixture.vehicleFail = true)
  await search(garage).fill('Клієнт з авто')
  await waitQuery(garage, 'Клієнт з авто')
  await garage.evaluate(() => fixture.pending[0].resolve({ data: [fixture.customer('car-client', 'Клієнт з авто')] }))
  await garage.getByRole('button', { name: /Клієнт з авто/ }).click()
  await garage.getByRole('alert').filter({ hasText: 'автомобілі клієнта' }).waitFor()
  assert.equal(await garage.getByText("Немає прив'язаних автомобілів", { exact: true }).count(), 0)
  // 25.11.2026 (власник, ПК менеджера): збій списку авто не блокує додавання нового — замовлення не зупиняється.
  assert.equal(await garage.getByRole('button', { name: 'Додати новий автомобіль', exact: true }).isEnabled(), true)
  await garage.evaluate(() => fixture.vehicleFail = false)
  await garage.getByRole('button', { name: 'Повторити завантаження', exact: true }).click()
  // 05.12.2026 (огляд зручності): клієнт без авто на ПК — один рядок «У клієнта немає авто» з «Додати авто».
  await garage.locator('[data-order-no-vehicle]').waitFor()
  assert.equal(await garage.getByRole('button', { name: 'Додати авто', exact: true }).isEnabled(), true)
  await garage.close()

  for(const width of [1440,390]){
    const page=await setup('/orders?tab=ready&allDates=1',false,width)
    const input=page.locator('[data-order-list-search]')
    const rows=page.locator(width>500?'[data-order-card]':'[data-order-phone-card]')
    const pickPage=async pageNumber=>{
      const field=page.getByLabel('Номер сторінки')
      await field.fill(String(pageNumber))
      await field.press('Enter')
    }
    const readPage=async(search,offset)=>{
      await page.waitForFunction(({search,offset})=>fixture.reads.some(r=>r.kind==='orders'&&r.search===search&&r.offset===offset),{search,offset})
      const reads=await page.evaluate(query=>fixture.reads.filter(r=>r.search===query),search)
      for(const row of reads){
        assert.equal(row.date_from,undefined)
        assert.equal(row.date_to,undefined)
        assert.equal(row.status,'lead,quoted,new,in_progress,ordered,arrived,called,no_answer,ready,completed,archived,canceled')
        assert.equal(row.limit,50)
      }
    }
    await page.locator('[data-order-day]').fill('2026-10-13')
    await page.waitForFunction(()=>fixture.reads.some(r=>r.date_from&&r.date_to&&r.status.includes('ready')))
    await pickPage(2)
    await rows.first().filter({hasText:'5050'}).waitFor()
    await input.fill('СТО Маяк')
    await readPage('СТО Маяк',0)
    await rows.first().filter({hasText:'7000'}).waitFor()
    assert.equal(await rows.count(),50)
    assert.equal(await page.locator('[data-order-status-tabs], [data-order-day]').count(),0)
    assert.match(await page.locator('[data-order-search-scope]').innerText(),/Пошук за всі дні.*До видачі.*13\.10\.2026/s)
    const visible=(await rows.allInnerTexts()).join(' ')
    for(const order of ['7000','7001','7002','7003'])assert.ok(visible.includes(order))
    assert.doesNotMatch(visible,/Чернетка|Пропозиція/)
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth))
    if(process.env.ORDER_SHOTS) await page.screenshot({path:path.join(process.env.ORDER_SHOTS,'search-'+width+'.png'),animations:'disabled'})
    await pickPage(2)
    await readPage('СТО Маяк',50)
    await rows.first().filter({hasText:'7050'}).waitFor()
    assert.equal(await rows.count(),8)
    for(const id of ['8000','8001'])assert.ok((await rows.allInnerTexts()).some(text=>text.includes(id)))
    if(width>500){
      await rows.first().click()
      await page.getByRole('button',{name:'Back',exact:true}).click()
      await rows.first().filter({hasText:'7050'}).waitFor()
      assert.equal(await input.inputValue(),'СТО Маяк')
    }
    for(const query of ['Андрій','000 123 45 67','TEST112','Шарова','W1127']){
      await input.fill(query)
      await readPage(query,0)
      await rows.first().filter({hasText:'8002'}).waitFor()
      assert.equal(await rows.count(),1)
      const line=await rows.first().innerText()
      for(const value of ['Андрій','000 123-45-67','Шарова'])assert.ok(line.includes(value),line)
    }
    await input.fill('Старий пошук')
    await page.waitForFunction(()=>!!fixture.late)
    await input.fill('№7002')
    await readPage('№7002',0)
    await rows.first().filter({hasText:'7002'}).waitFor()
    await page.evaluate(()=>fixture.late())
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
    assert.equal(await rows.count(),1)
    await input.fill('GDB 1330')
    await readPage('GDB 1330',0)
    await rows.first().filter({hasText:'7003'}).waitFor()
    await input.fill('000 111 22 2')
    await readPage('000 111 22 2',0)
    await rows.first().filter({hasText:'7000'}).waitFor()
    if(width>500)await input.press('Escape')
    else await page.getByRole('button',{name:'Очистити пошук'}).click()
    await rows.first().filter({hasText:'5050'}).waitFor()
    assert.equal(await page.locator('[data-order-day]').inputValue(),'2026-10-13')
    assert.equal(await page.locator('[data-order-status-tabs]').inputValue(),'ready')
    assert.equal(await page.getByLabel('Номер сторінки').inputValue(),'2')
    const last=await page.evaluate(()=>fixture.reads.filter(r=>r.kind==='orders').at(-1))
    assert.ok(last.date_from&&last.date_to&&!last.search&&last.offset===50&&last.status.includes('ready')&&!last.status.includes('completed'))
    assert.equal(await page.evaluate(()=>fixture.writes.length),0)
    const statusFilter=page.locator('[data-order-status-tabs]')
    await statusFilter.selectOption('drafts')
    const draftCards=page.locator('[data-draft-card]')
    await draftCards.nth(1).waitFor()
    assert.equal(await draftCards.count(),3)
    const draftSearch=page.getByRole('textbox').first()
    await draftSearch.fill('DRAFT-2')
    await page.waitForFunction(()=>fixture.reads.some(r=>r.search==='DRAFT-2'&&r.status==='lead,quoted'&&!r.date_from&&!r.date_to))
    await draftCards.filter({hasText:'8001'}).waitFor()
    assert.equal(await draftCards.count(),1)
    if(process.env.ORDER_SHOTS) await page.screenshot({path:path.join(process.env.ORDER_SHOTS,'drafts-'+width+'.png'),animations:'disabled'})
    await statusFilter.selectOption('ready')
    await rows.first().filter({hasText:'5000'}).waitFor()
    assert.equal(await input.inputValue(),'')
    assert.equal(await page.locator('[data-order-day]').inputValue(),'2026-10-13')
    await page.close()
  }
  console.log('PASS: all-date order search, 58 matches on 2 pages, handwritten draft contact and parts, phone, customer, order number, SKU, stale read, restored day/status/page on desktop and phone')
  for (const width of [1440, 390]) {
    const scrollPage = await setup('/orders?scrollTest=1', false, width)
    const cards = scrollPage.locator(width > 500 ? '[data-order-card]' : '[data-order-phone-card]')
    const panel = scrollPage.locator('[data-order-list-scroll]')
    await cards.nth(23).waitFor()
    const before = await panel.evaluate(element => {element.scrollTop=element.scrollHeight; return element.scrollTop})
    assert.ok(before > 100)
    await cards.nth(23).evaluate(element => element.click())
    await scrollPage.getByRole('button', {name:'Back',exact:true}).click()
    await cards.nth(23).waitFor()
    assert.equal(await panel.evaluate(element=>element.scrollTop),before)
    await scrollPage.close()
    const preview = await setup('/orders?search=SKU-29', false, width)
    await preview.locator('[data-order-more-items]:visible').first().waitFor()
    // 06.12.2026: список на ПК — картки замовлень (OrdersDesktopList.tsx), а не рядки таблиці.
    const content = preview.locator(width > 500 ? '[data-order-card]' : '[data-order-phone-card]').first()
    const text = await content.innerText()
    // 12.12.2026 (власник: «каталожные номера немного крупнее и чтоб копировалось по нажатию»): на ПК номер біля
    // запчастини знову видно — крупніший і копіюється натиском; знайдена за номером позиція й далі стоїть першою.
    if (width > 500) {
      assert.match(text, /Фільтр 29\s+(Скасовано\s+)?SKU-29/)
      if (process.env.ORDER_SHOTS) await preview.screenshot({ path: `${process.env.ORDER_SHOTS}/orders-list-page-${width}.png` })
      await preview.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(base).origin })
      await content.locator('[data-order-item-sku]').first().click()
      await preview.waitForFunction(() => fixture.messages.includes('Номер скопійовано'))
      assert.equal(await preview.evaluate(() => navigator.clipboard.readText()), 'SKU-29')
      // Замовлення по днях: заголовок дня, «Нові зверху» за замовчуванням і день у запиті списку.
      await preview.locator('[data-orders-list] [data-order-day-header]').first().waitFor()
      assert.equal(await preview.locator('[data-order-sort]').inputValue(), 'created_desc')
      assert.ok((await preview.evaluate(() => fixture.reads)).some(read => read.kind === 'orders' && read.sort === 'created_desc'))
      assert.equal(await preview.locator('[data-order-day]').count(),0)
      await preview.locator('[data-order-search-scope]').waitFor()
      // Стан у рядку — кнопка з діями для цього замовлення (без запису: лише відкрити й закрити меню).
      await preview.locator('[data-order-stage-button]:visible').first().click()
      assert.match(await preview.locator('[data-order-stage-menu]').innerText(), /Замовлено постачальнику · 28 поз\./)
      await preview.mouse.click(5, 5)
      await preview.locator('[data-order-stage-menu]').waitFor({ state: 'detached' })
    } else assert.match(text, /Фільтр 29[\s·]+SKU-29/)
    if (process.env.ORDER_SHOTS) await content.screenshot({ path: `${process.env.ORDER_SHOTS}/orders-list-row-${width}.png` })
    assert.match(text, /Скасовано/)
    const rest=content.locator('[data-order-more-items]')
    assert.match(await rest.innerText(),width>500?/Ще 27 із 29/:/\+27/)
    await rest.click()
    assert.ok((await content.innerText()).includes('Фільтр 25'))
    assert.equal((await content.innerText()).includes('Фільтр 28'),false)
    await rest.click()
    assert.equal((await content.innerText()).includes('Фільтр 25'),false)
    assert.ok(text.indexOf('Фільтр 29') < text.indexOf('Фільтр 0'), 'matching final item is first')
    assert.doesNotMatch(text, /Фільтр 28/, 'draft note is not a product position')
    assert.equal(await preview.evaluate(() => fixture.writes.length), 0)
    await preview.close()
  }

  const history = await setup('/chats?chat_id=chat-a')
  await history.getByRole('alert').filter({ hasText: 'історію замовлень' }).waitFor()
  assert.equal(await history.getByText(/Замовлень до цього чату ще немає/).count(), 0)
  await history.evaluate(() => fixture.historyFail = false)
  await history.getByRole('alert').filter({ hasText: 'історію замовлень' }).getByRole('button', { name: 'Повторити завантаження' }).click()
  await history.getByText(/Замовлень до цього чату ще немає/).waitFor()
  assert.equal(await history.evaluate(() => fixture.writes.length), 0)
  await history.close()
  const oldHistory = await setup('/chats?chat_id=chat-a', false, 1440, true)
  await oldHistory.getByText('Давнє замовлення чату 0', { exact: true }).first().waitFor()
  await oldHistory.getByText('Давнє замовлення клієнта 0', { exact: true }).waitFor()
  const historyReads = await oldHistory.evaluate(() => fixture.reads.filter(read => read.kind === 'orders'))
  assert.ok(historyReads.some(read => read.chat_id === 'chat-a'), 'chat history must be scoped before paging')
  assert.ok(historyReads.some(read => read.customer_id === 'existing'), 'customer history must be scoped before paging')
  assert.equal(await oldHistory.getByText('Other customer', { exact: true }).count(), 0)
  assert.equal(await oldHistory.evaluate(() => fixture.writes.length), 0)
  await oldHistory.close()
  // Use a synthetic order writer and a fake chat transport. No real customer messages.
  const quick = await setup('/chats?chat_id=chat-a', false, 1440, true)
  await quick.getByRole('button', { name: 'Ще одне замовлення', exact: true }).click()
  await quick.evaluate(() => {
    fixture.orders.create = async body => {
      fixture.writes.push(body)
      await new Promise(resolve => setTimeout(resolve, 150))
      return { data: { id: 'lan-local', lan_sync: { state: 'pending', message: 'Очікує передавання' } } }
    }
    fixture.messagesSent = []
    fixture.api.post = async (url, data) => { fixture.messagesSent.push({url, data}); throw Error('Chat delivery unavailable') }
  })
  const submit = quick.getByRole('button', { name: /Створити замовлення/ }).last()
  await quick.getByLabel('Назва деталі 1').fill('Комплект фільтрів')
  await quick.getByLabel('Кількість 1').fill('0')
  await quick.getByLabel('Ціна продажу 1').fill('1 200,50')
  await submit.click()
  assert.equal(await quick.evaluate(() => fixture.writes.length), 0)
  const shots = process.argv[2]
  if (shots) await quick.screenshot({ path: path.join(shots, 'chat-invalid.png') })
  await quick.getByLabel('Кількість 1').fill('1,5')
  await quick.getByLabel('Ціна продажу 1').fill('12,345')
  await submit.click()
  assert.equal(await quick.evaluate(() => fixture.writes.length), 0)
  await quick.getByLabel('Ціна продажу 1').fill('1 200,50')
  if (shots) await quick.screenshot({ path: path.join(shots, 'chat-order.png') })
  await submit.evaluate(el => { el.click(); el.click() })
  await quick.waitForFunction(() => fixture.warnings.some(m => m.includes('Ціни клієнту не надіслано')))
  const firstWrite = await quick.evaluate(() => ({ rows: fixture.writes, sent: fixture.messagesSent }))
  assert.equal(firstWrite.rows.length, 1)
  assert.equal(firstWrite.rows[0].chat_id, 'chat-a')
  assert.equal(firstWrite.rows[0].items[0].qty, 1.5)
  assert.equal(firstWrite.rows[0].items[0].sell_price, 120050)
  assert.equal(firstWrite.sent.length, 0)
  await quick.getByRole('button', { name: 'Ще одне замовлення', exact: true }).click()
  await quick.evaluate(() => {
    fixture.orders.create = async body => {
      fixture.writes.push(body)
      return { data: { id: 'local-ready', order_number: 42, total_amount: 10000 } }
    }
  })
  await quick.getByLabel('Назва деталі 1').fill('Фільтр')
  await quick.getByLabel('Ціна продажу 1').fill('100')
  await submit.click()
  await quick.waitForFunction(() => fixture.warnings.some(m => m.includes('Надсилання цін не підтверджено')))
  assert.deepEqual(await quick.evaluate(() => [fixture.writes.length, fixture.messagesSent.length]), [2, 1])
  await quick.close()
  console.log('PASS: zero quantity and invalid cents rejected, comma and grouped amount retained, double click creates one draft, no pending chat delivery, rejected delivery shown separately')
  assert.deepEqual(errors, [])
  assert.deepEqual(blocked, [])
  console.log('PASS: real order form failure/retry/current query; valid phone prefill/manual preservation/name exclusion; stale success and stale failure suppressed; create disabled during lookup; default-list failure; garage failure/retry; desktop/mobile long order preview and canceled/draft distinction; chat history failure/retry. Synthetic only, zero writes, no live services or DB.')
} finally { await browser?.close(); await server.close() }
