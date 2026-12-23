// 10.12.2026: одне замовлення на кілька авто — справжній бланк, вигадані служби, без мережі й без бази.
// Власник: «внизу, де додати товар, кнопка «ще додати авто»; замовлення ділиться на половини; для Вайбера зверху загальне
// (VIN, модель, запчастини, наступна машина — VIN, модель, запчастини) і під кожним авто окреме копіювання».
/* global fixture */
import process from 'node:process'
import { createSmokeCache } from './ui-smoke-cache.mjs'
import assert from 'node:assert/strict'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createRequire } from 'node:module'
import { chromium } from 'playwright'
const shots = process.argv[2] ? path.resolve(process.argv[2]) : null
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')
const require = createRequire(path.join(root, 'apps/web/package.json'))
const { createServer, transformWithEsbuild } = await import(pathToFileURL(require.resolve('vite')).href)
const { default: tailwindcss } = await import(pathToFileURL(require.resolve('@tailwindcss/vite')).href)
const mocks = {
  '@/features/orders/orderApi': 'export const orderApi=window.fixture.orders',
  '@/features/products/productApi': 'export const productApi={search:async(q,limit)=>{fixture.queries.push([q,limit]);return{data:structuredClone(fixture.parts.slice(0,limit))}},getAnalogs:async()=>({analogs:[]})}',
  '@/features/customers/customerApi': 'export const customerApi=window.fixture.customers',
  '@/features/customers/customerVehiclesApi': 'export const customerVehiclesApi={list:async()=>({data:window.fixture.garage}),create:async(customer,body)=>{window.fixture.created.push({customer,body});return{data:{id:"new-car",customer_id:customer,...body}}}}',
  '@/features/suppliers/supplierApi': 'export const supplierApi={list:async()=>({data:[]})}',
  '@/features/admin/adminApi': 'export const adminApi={getSettings:async()=>({data:{quick_percents:[]}})}',
  '@/features/admin/pricingApi': 'export const pricingApi={autoRetail:async()=>({data:null})}',
  '@/lib/api': 'export const api={get:p=>String(p).includes("/supplier-offers/crosses")?Promise.resolve({data:{query:"",pending:false,crosses:[]}}):Promise.resolve({data:[]})}',
  '@/lib/vehicleOcr': 'export const recognizeVehicleImage=async()=>{if(fixture.mode!=="garage")throw Error("Unexpected paid OCR");fixture.scans++;return{vin:"WVWZZZ3CZ8E000777",make:"Volkswagen",model:"Passat",year:2008}}',
  '@/stores/authStore': 'export const useAuthStore=select=>select({session:{user:{id:fixture.staff,app_metadata:{tenant_id:"test"}}}})',
  '@/components/ui/Toast': 'export const toast=Object.assign((m,_type,action)=>{fixture.messages.push(m);fixture.action=action},{error:m=>fixture.errors.push(m),warning:m=>fixture.warnings.push(m),success:(m,action)=>{fixture.messages.push(m);fixture.action=action}});export function ToastContainer(){return null}',
  '@/components/Layout': 'export function Layout({children,title}){return <main id="app-main-scroll" style={{height:"100vh",overflowY:"auto"}}><h1>{title}</h1>{children}</main>}',
}
const entry = `import React from 'react';import{createRoot}from'react-dom/client';import{MemoryRouter,Routes,Route,useLocation,useNavigate}from'react-router-dom';import Form from '/src/features/orders/OrderFormPage.tsx';import '/src/index.css';function Location(){fixture.go=useNavigate();return <div hidden data-testid="location">{useLocation().pathname}</div>}createRoot(document.getElementById('root')).render(<MemoryRouter initialEntries={['/orders/order/edit']}><Location/><Routes><Route path='/orders/:id/edit' element={<Form/>}/><Route path='/orders/new' element={<Form/>}/><Route path='*' element={<p>Saved destination</p>}/></Routes></MemoryRouter>);`
const bootstrap = `
window.forsageDesktop={};window.fixture={errors:[],warnings:[],messages:[],writes:[],copied:[],mode:window.testMode??'one'};
fixture.staff='staff';fixture.created=[];fixture.scans=0;fixture.garage=fixture.mode==='garage'?[{id:'g1',customer_id:'a',brand:'Renault',model:'Megane',year:2012,vin:'VF1ABC'},{id:'g2',customer_id:'a',brand:'Skoda',model:'Fabia s',year:2010,vin:'TMBZZZ5JZA3000111'}]:[];fixture.queries=[];fixture.parts=[];
Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async text=>{fixture.copied.push(text)}}});
const a={id:'a',full_name:'Клієнт на два авто',phone:'0671234567',debt_balance:0};
const filter={id:'line1',name:'Фільтр оливи s W79',sku:'W79',qty:1,sell_price:36500,buy_price:25000,source_type:'supplier',item_status:'pending',item_type:'product'};
const pads={id:'line2',name:'Колодки гальмівні s TRW',sku:'',qty:1,sell_price:98500,buy_price:70000,source_type:'supplier',item_status:'pending',item_type:'product'};
fixture.base={id:'order',status:'new',updated_at:'r1',customer_id:'a',customer:a,total_amount:36500,total_paid:0,prepayment:0,
  vehicle_info:{make:'Renault',model:'Megane',year:2012,vin:'VF1ABC'},items:[filter]};
if(fixture.mode==='two'){fixture.base.vehicle_info.cars=[{key:'car-2',vin:'WVWZZZ1KZSW000123',car:'VW Golf 2008',item_ids:['line2']}];fixture.base.items=[filter,pads];fixture.base.total_amount=135000}
fixture.customers={list:async()=>({data:[a]}),get:async()=>({data:a})};
fixture.orders={get:async()=>({data:structuredClone(fixture.base)}),create:async()=>{throw Error('Unexpected create')},update:async(id,body)=>{fixture.writes.push({id,body});return{data:{...fixture.base,...body,id,updated_at:'r2'}}},updateStatus:async()=>{throw Error('Unexpected activation')},getSaveResult:async()=>null};
`
const server = await createServer({ cacheDir: createSmokeCache(), configFile: false, root: path.join(root, 'apps/web'), logLevel: 'error', esbuild: { jsx: 'automatic' }, resolve: { alias: { '@': path.join(root, 'apps/web/src') } }, server: { host: '127.0.0.1', port: 0 }, plugins: [tailwindcss(), {
  name: 'order-two-cars-fixture', enforce: 'pre',
  resolveId(id) { if (id === 'virtual:order-two-cars.tsx' || Object.hasOwn(mocks, id)) return '\0' + id },
  async load(id) {
    if (id === '\0virtual:order-two-cars.tsx') return transformWithEsbuild(entry, 'fixture.tsx', { loader: 'tsx', jsx: 'automatic' })
    let source = id.startsWith('\0') ? mocks[id.slice(1)] : undefined
    for (const [name, mock] of Object.entries(mocks)) if (id.replaceAll('\\', '/').replace(/\.tsx?$/, '').endsWith('/src/' + name.slice(2))) source = mock
    if (source) return transformWithEsbuild(source, 'mock.tsx', { loader: 'tsx', jsx: 'automatic' })
  },
  configureServer(vite) { vite.middlewares.use('/order-two-cars-test', async (_req, res) => { res.setHeader('content-type', 'text/html; charset=utf-8'); res.end(await vite.transformIndexHtml('/order-two-cars-test', '<html><body><div id="root"></div><script>' + bootstrap + '</script><script type="module" src="/@id/__x00__virtual:order-two-cars.tsx"></script></body></html>')) }) },
}] })
let browser
try {
  await server.listen()
  browser = await chromium.launch({ headless: true })
  const base = server.resolvedUrls.local[0], errors = [], blocked = []
  const setup = async (mode, width = 1400) => {
    const page = await browser.newPage({ viewport: { width, height: 1000 } })
    page.setDefaultTimeout(process.env.CI ? 30000 : 10000)
    page.on('pageerror', error => { errors.push(error.message); console.error(error.message) })
    await page.route('**/*', r => new URL(r.request().url()).origin === new URL(base).origin ? r.continue() : (blocked.push(r.request().url()), r.abort()))
    await page.addInitScript(mode => { window.testMode = mode }, mode)
    await page.goto(base + 'order-two-cars-test')
    await page.getByLabel('Кількість', { exact: true }).first().waitFor()
    return page
  }
  const car = (page, number) => page.locator(`[data-order-car="${number}"]`)
  const copied = page => page.evaluate(() => fixture.copied.at(-1))

  // 1. Звичайне замовлення на одне авто — як було, плюс «Ще додати авто» біля «Новий рядок».
  const one = await setup('one')
  assert.equal(await one.locator('[data-order-cars]').count(), 0)
  assert.equal(await one.locator('[data-order-car-viber]').count(), 0)
  await one.locator('[data-order-add-car]').click()
  await one.getByRole('button', { name: 'Додати авто', exact: true }).click()
  assert.deepEqual(await one.evaluate(() => fixture.errors), ['Вкажіть VIN або марку й модель авто'], 'an empty car is not added')
  await one.getByLabel('VIN', { exact: true }).fill('wvwzzz1kz8p000123')
  // 12.12.2026: з VIN — марка, модель (код платформи VW) і рік; підказки марки й моделі під час введення.
  const carField = one.getByLabel('Марка, модель, рік', { exact: true })
  // Поле заповнюється після введення VIN (ефект) — чекаємо, а не читаємо одразу (на раннері GitHub повільніше).
  await one.waitForFunction(() => document.querySelector('[data-order-car-form] input[role=combobox]')?.value === 'Volkswagen Golf 2008')
  assert.equal(await carField.inputValue(), 'Volkswagen Golf 2008', 'VIN fills brand, model and year')
  await one.getByLabel('VIN', { exact: true }).fill('wvwzzz1kzsw000123')
  await one.waitForFunction(() => document.querySelector('[data-order-car-form] input[role=combobox]')?.value === 'Volkswagen 2025')
  assert.equal(await carField.inputValue(), 'Volkswagen 2025', 'an ambiguous series clears the previous model')
  await carField.fill('')
  await carField.pressSequentially('volksw')
  await one.waitForFunction(() => document.querySelectorAll('[data-car-suggest-item]').length === 1, null, { timeout: 5000 }).catch(() => {})
  assert.deepEqual(await one.locator('[data-car-suggest-item]').allInnerTexts(), ['Volkswagen'])
  await carField.press('Enter')
  assert.equal(await carField.inputValue(), 'Volkswagen ')
  assert.equal(await one.locator('[data-order-car-form]').count(), 1, 'Enter on a suggestion does not save the car')
  await carField.pressSequentially('пас')
  await one.waitForFunction(() => document.querySelectorAll('[data-car-suggest-item]').length === 2, null, { timeout: 5000 }).catch(() => {})
  assert.deepEqual(await one.locator('[data-car-suggest-item]').allInnerTexts(), ['Volkswagen Passat', 'Volkswagen Passat CC'])
  if (process.env.ORDER_SHOTS) await one.locator('[data-order-car-form]').screenshot({ path: process.env.ORDER_SHOTS + '/order-car-suggest.png' })
  await one.locator('[data-car-suggest-item]').first().click()
  assert.equal(await carField.inputValue(), 'Volkswagen Passat ')
  await carField.fill('VW Golf 2008')
  await one.getByRole('button', { name: 'Додати авто', exact: true }).click()
  await car(one, 2).waitFor()
  assert.match(await car(one, 1).innerText(), /Авто 1: Renault Megane \(2012\)\s*VF1ABC/)
  assert.match(await car(one, 2).innerText(), /Авто 2: VW Golf 2008\s*WVWZZZ1KZSW000123/)
  assert.equal(await car(one, 2).locator('[data-order-car-active]').count(), 1, 'new goods go to the car just added')
  assert.equal(await car(one, 2).locator('[data-order-car-viber]').isDisabled(), true, 'no parts yet — nothing to copy')

  // Новий рядок іде до авто 2, курсор — у його назві.
  await one.getByRole('button', { name: 'Новий рядок', exact: true }).click()
  await one.keyboard.type('Колодки гальмівні s TRW')
  await car(one, 2).getByLabel('Продаж, грн', { exact: true }).fill('985')
  assert.equal(await car(one, 2).getByLabel('Кількість', { exact: true }).count(), 1)
  // Повернулись до авто 1 — новий рядок там.
  await car(one, 1).locator('[data-order-car-choose]').click()
  await one.getByRole('button', { name: 'Новий рядок', exact: true }).click()
  await one.keyboard.type('Свічка s NGK')
  await car(one, 1).getByLabel('Продаж, грн', { exact: true }).last().fill('50')
  await car(one, 1).getByLabel('Продаж, грн', { exact: true }).last().press('Tab')
  const lineNames = section => section.locator('input[data-order-line-name]').evaluateAll(inputs => inputs.map(input => input.value))
  assert.deepEqual(await lineNames(car(one, 1)), ['Фільтр оливи s W79', 'Свічка s NGK'])
  assert.deepEqual(await lineNames(car(one, 2)), ['Колодки гальмівні s TRW'])
  // Номери позицій — згори донизу: у авто 2 — третя, хоча додана другою.
  assert.equal(await car(one, 2).getByRole('button', { name: 'Видалити позицію 3', exact: true }).count(), 1)
  assert.equal(await car(one, 1).getByRole('button', { name: 'Видалити позицію 2', exact: true }).count(), 1)

  await car(one, 2).locator('[data-order-car-viber]').click()
  assert.equal(await copied(one), 'VIN: WVWZZZ1KZSW000123\nVW Golf 2008\nКолодки гальмівні s TRW — 985 грн\nСума: 985 грн')
  await car(one, 1).locator('[data-order-car-viber]').click()
  assert.equal(await copied(one), 'VIN: VF1ABC\nRenault Megane 2012\nФільтр оливи s — 365 грн\nСвічка s NGK — 50 грн\nСума: 415 грн')
  await one.locator('[data-order-viber-copy]').first().click()
  assert.equal(await copied(one), 'VIN: VF1ABC\nRenault Megane 2012\nФільтр оливи s — 365 грн\nСвічка s NGK — 50 грн\n\nVIN: WVWZZZ1KZSW000123\nVW Golf 2008\nКолодки гальмівні s TRW — 985 грн\n\nСума: 1 400 грн')
  if (shots) await one.screenshot({ path: path.join(shots, 'order-two-cars-pc.png'), fullPage: true })

  // Збереження: перше авто як було, друге — у vehicle_info.cars із номером своєї позиції.
  await one.getByRole('button', { name: /^Зберегти зміни$/ }).click()
  await one.waitForFunction(() => fixture.writes.length === 1)
  const body = await one.evaluate(() => fixture.writes[0].body)
  const [saved] = body.vehicle_info.cars
  assert.deepEqual({ ...body.vehicle_info, cars: undefined }, { make: 'Renault', model: 'Megane', year: 2012, vin: 'VF1ABC', cars: undefined })
  assert.equal(saved.vin, 'WVWZZZ1KZSW000123')
  assert.equal(saved.car, 'VW Golf 2008')
  const pads = body.items.find(item => item.name === 'Колодки гальмівні s TRW')
  assert.match(pads.id, /^[0-9a-f-]{36}$/, 'a new line of car 2 carries its own number')
  assert.deepEqual(saved.item_ids, [pads.id])
  assert.equal(body.items.find(item => item.name === 'Фільтр оливи s W79').id, 'line1')
  assert.equal(body.items.find(item => item.name === 'Свічка s NGK').id, undefined, 'a new line of car 1 gets its number on the till, as before')
  await one.close()

  // 2. Збережене замовлення на два авто відкривається по авто; прибрати авто — позиції переходять до авто 1.
  const two = await setup('two')
  await car(two, 2).waitFor()
  const names = section => section.locator('input[data-order-line-name]').evaluateAll(inputs => inputs.map(input => input.value))
  assert.deepEqual(await names(car(two, 2)), ['Колодки гальмівні s TRW'])
  assert.deepEqual(await names(car(two, 1)), ['Фільтр оливи s W79'])
  assert.equal(await car(two, 1).locator('[data-order-car-active]').count(), 1, 'an opened order adds to car 1 until another is chosen')
  // 10.12.2026: позицію, додану не до того авто, переносимо вибором авто в рядку — без видалення й нового пошуку.
  const lineCar = number => two.locator(`select[aria-label="Авто позиції ${number}"]:visible`)
  assert.deepEqual(await lineCar(1).locator('option').allInnerTexts(), ['Авто 1: Renault Megane (2012)', 'Авто 2: VW Golf 2008'])
  await lineCar(1).selectOption('car-2')
  assert.deepEqual((await names(car(two, 2))).sort(), ['Колодки гальмівні s TRW', 'Фільтр оливи s W79'])
  assert.deepEqual(await names(car(two, 1)), [])
  if (shots) await two.screenshot({ path: path.join(shots, 'order-line-moved-to-car-2-pc.png'), fullPage: true })
  await lineCar(1).selectOption('')
  assert.deepEqual(await names(car(two, 1)), ['Фільтр оливи s W79'])
  assert.deepEqual(await names(car(two, 2)), ['Колодки гальмівні s TRW'])
  // Змінити VIN другого авто.
  await car(two, 2).getByRole('button', { name: /Авто 2:/ }).click()
  await two.getByLabel('VIN', { exact: true }).fill('WVWZZZ1KZSW000999')
  await two.getByRole('button', { name: 'Зберегти', exact: true }).click()
  assert.match(await car(two, 2).innerText(), /WVWZZZ1KZSW000999/)
  for (const width of [320, 390, 768, 1024, 1366]) {
    await two.setViewportSize({width,height:900})
    await two.waitForFunction(()=>[...document.querySelectorAll('[data-order-line]')].every(el=>{
      const input=el.querySelector('input[data-order-line-name]')
      return !input || !!el.querySelector('[data-order-line-full-name]') === (input.scrollWidth>input.clientWidth+1)
    }))
    assert.ok(await two.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1), 'no horizontal scroll at '+width)
  }
  await two.setViewportSize({ width: 390, height: 900 })
  if (shots) await two.screenshot({ path: path.join(shots, 'order-two-cars-phone.png'), fullPage: true })
  // 23.12.2026: авто прибирається лише після «так».
  two.once('dialog', dialog => void dialog.dismiss())
  await car(two, 2).locator('[data-order-car-remove]').click()
  assert.equal(await two.locator('[data-order-cars]').count(), 1, 'the car stays after «no»')
  two.once('dialog', dialog => void dialog.accept())
  await car(two, 2).locator('[data-order-car-remove]').click()
  assert.equal(await two.locator('[data-order-cars]').count(), 0)
  assert.equal(await two.getByLabel('Кількість', { exact: true }).count(), 2, 'the lines of the removed car stay in the order')
  await two.close()

  // 23.12.2026 (пакет 252): збережене авто клієнта, знімок VIN у форму, незбережена форма, повернення рядка.
  const garage = await setup('garage')
  await garage.locator('[data-order-add-car]').click()
  assert.equal(await garage.locator('[data-order-saved-car]').count(), 1, 'only the car that is not in the order yet')
  await garage.locator('[data-order-saved-car="g2"]').click()
  assert.match(await car(garage, 2).innerText(), /Skoda Fabia s 2010\s*TMBZZZ5JZA3000111/)
  assert.deepEqual(await garage.evaluate(() => fixture.created), [], 'a car already saved is not saved twice')
  await car(garage, 2).locator('[data-copy-value="VIN"]').click()
  assert.equal(await copied(garage), 'TMBZZZ5JZA3000111')
  await garage.locator('[data-order-add-car]').click()
  await garage.getByLabel('VIN', { exact: true }).evaluate(input => {
    const data = new DataTransfer(); data.items.add(new File(['x'], 'vin.png', { type: 'image/png' }))
    input.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
  })
  await garage.waitForFunction(() => document.querySelector('[data-order-car-form] input[role=combobox]')?.value === 'Volkswagen Passat 2008')
  assert.equal(await garage.evaluate(() => fixture.scans), 1)
  assert.equal(await garage.getByLabel('VIN', { exact: true }).inputValue(), 'WVWZZZ3CZ8E000777')
  if (shots) await garage.screenshot({ path: path.join(shots, 'order-car-form-saved.png') })
  await garage.getByRole('button', { name: /^Зберегти/ }).first().click()
  assert.match((await garage.evaluate(() => fixture.errors)).at(-1), /не додане/)
  assert.equal(await garage.evaluate(() => fixture.writes.length), 0, 'an order without the typed car is not saved')
  await garage.getByRole('button', { name: 'Додати авто', exact: true }).click()
  await garage.waitForFunction(() => fixture.created.length === 1)
  assert.deepEqual(await garage.evaluate(() => fixture.created[0]), { customer: 'a', body: { brand: 'Volkswagen', model: 'Passat', year: 2008, vin: 'WVWZZZ3CZ8E000777' } })
  await garage.getByRole('button', { name: 'Видалити позицію 1', exact: true }).click()
  assert.equal(await garage.getByLabel('Кількість', { exact: true }).count(), 0)
  await garage.evaluate(() => fixture.action.onClick())
  await garage.getByLabel('Кількість', { exact: true }).waitFor()
  const qty = garage.getByLabel('Кількість', { exact: true })
  await qty.click(); await garage.keyboard.type('4')
  assert.equal(await qty.inputValue(), '4', 'typing replaces the old quantity')
  await garage.keyboard.press('Tab')
  assert.equal(await garage.evaluate(() => document.activeElement?.matches('[data-order-line-buy], [data-order-line-buy-block] input')), true, 'Tab goes from quantity to purchase price')
  await garage.close()

  const back=async(page,target,staff='staff')=>{
    await page.evaluate(({target,staff})=>{fixture.staff=staff;fixture.go(target)},{target,staff})
    await page.waitForFunction(t=>document.querySelector('[data-testid=location]').textContent===t,target)
  }
  const query=page=>page.getByLabel('Пошук товару',{exact:true})
  const generate=page=>page.evaluate(()=>{
    fixture.parts=Array.from({length:65},(_,i)=>({id:'part'+i,sku:'W'+(70+i),name:'Фільтр MANN W'+(70+i),
      qty_on_hand:3,qty_available:3,purchase_price:25000,retail_price:36500,unit:'шт',is_active:true}))
  })
  const resumed=await setup('two')
  await generate(resumed)
  await car(resumed,2).locator('[data-order-car-choose]').click()
  await car(resumed,2).locator('[data-order-line-sell]').fill('350')
  await back(resumed,'/orders/other/edit')
  await car(resumed,2).waitFor()
  await back(resumed,'/orders/order/edit')
  const manual=car(resumed,2).locator('[data-order-line-sell]')
  await manual.waitFor()
  assert.equal(await manual.evaluate(el=>document.activeElement===el),true,'restore field in correct car')
  await query(resumed).fill('Фільтр')
  const more=resumed.locator('[data-search-more]')
  await more.waitFor()
  await more.scrollIntoViewIfNeeded()
  await more.click()
  await resumed.waitForFunction(()=>fixture.queries.at(-1)?.[1]===100,null,{timeout:5000}).catch(async error=>{
    console.error(await resumed.evaluate(()=>({queries:fixture.queries,errors:fixture.errors,more:document.querySelector('[data-search-more]')?.textContent})))
    throw error
  })
  const anchor=resumed.locator('[data-order-result-key="p:part34"]:visible')
  await anchor.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}))
  await resumed.waitForTimeout(220)
  await back(resumed,'/orders')
  await back(resumed,'/orders/order/edit')
  await anchor.waitFor()
  await resumed.waitForFunction(()=>{
    const row=Array.from(document.querySelectorAll('[data-order-result-key="p:part34"]')).find(el=>el.offsetParent)
    const rect=row?.getBoundingClientRect()
    return rect && rect.top<innerHeight/2 && rect.bottom>innerHeight/2
  },null,{timeout:4000})
  const choice=resumed.locator('[data-order-result-key="p:part13"]:visible')
  await choice.waitFor()
  for(let i=0;i<13;i++)await query(resumed).press('ArrowDown')
  assert.equal(await choice.getAttribute('data-search-active'),'true')
  // Let the debounced scroll observer run. A visible neighbour must never replace an explicit choice.
  await resumed.waitForTimeout(180)
  await back(resumed,'/orders/other/edit')
  assert.equal(await query(resumed).inputValue(),'')
  await resumed.evaluate(()=>{fixture.parts[13].retail_price=38800;fixture.parts.reverse()})
  await back(resumed,'/orders/order/edit','other-manager')
  assert.equal(await query(resumed).inputValue(),'','another employee starts without search')
  await back(resumed,'/orders')
  await back(resumed,'/orders/order/edit')
  await choice.waitFor()
  assert.equal(await choice.getAttribute('data-search-active'),'true','position follows product id')
  assert.equal(await resumed.evaluate(()=>fixture.queries.at(-1)[1]),100)
  assert.equal(await query(resumed).inputValue(),'Фільтр')
  assert.match(await choice.innerText(),/388/)
  assert.equal(Number(await manual.inputValue()),350)
  assert.equal(await car(resumed,2).locator('[data-order-car-active]').count(),1)
  await resumed.waitForFunction(()=>{const rect=document.querySelector('[data-search-active=true][data-search-row]')?.getBoundingClientRect()
    return rect?.top>0 && rect.bottom<=document.querySelector('[data-order-form-actions]').getBoundingClientRect().top})
  const primaryColor=button=>button.evaluate(el=>getComputedStyle(el).backgroundColor)
  assert.equal(await primaryColor(resumed.getByRole('button',{name:'Зберегти зміни',exact:true})),'rgb(255, 208, 0)')
  if(shots)await resumed.screenshot({path:path.join(shots,'resume-search-pc.png')})
  await back(resumed,'/orders')
  await resumed.evaluate(()=>{fixture.parts=fixture.parts.filter(item=>item.id!=='part13')})
  await back(resumed,'/orders/order/edit')
  await resumed.getByText(/Попередньої позиції немає/).waitFor()
  await query(resumed).press('Enter')
  assert.equal(await resumed.locator('[data-order-line]').count(),2,'never pick another item')
  await query(resumed).press('ArrowDown')
  await query(resumed).press('Enter')
  assert.equal(await car(resumed,2).locator('[data-order-line]').count(),2)
  await resumed.close()

  const autosave=await setup('two',390)
  await generate(autosave)
  await autosave.evaluate(()=>{
    fixture.orders.create=async body=>{
      fixture.writes.push({body})
      fixture.base={...fixture.base,...body,id:'draft',status:'lead',updated_at:'d1',items:body.items.map(i=>({...i,item_status:'pending'})).reverse()}
      return {data:structuredClone(fixture.base)}
    }
    sessionStorage.setItem('duplicate_order_payload',JSON.stringify({
      customer_id:'a',vehicle_info:fixture.base.vehicle_info,
      items:['Фільтр оливи','Наконечник тяги','Колодки','Втулка'].map((name,i)=>({
        name,sku:'',buy_price:'150',sell_price:'350',qty:'1',supplier_id:'',source_type:'supplier',
        local_key:'old'+i,car_key:i%2?'car-2':undefined
      }))
    }))
  })
  await back(autosave,'/orders/new')
  await car(autosave,2).locator('[data-order-car-choose]').click()
  await query(autosave).fill('Фільтр')
  await autosave.locator('[data-search-compact]').waitFor()
  await back(autosave,'/orders')
  await autosave.waitForFunction(()=>fixture.writes.length===1)
  await back(autosave,'/orders/draft/edit')
  await autosave.locator('[data-search-compact]').waitFor()
  assert.equal(await autosave.evaluate(()=>document.activeElement instanceof HTMLInputElement),false,'no phone keyboard')
  assert.equal(await query(autosave).inputValue(),'Фільтр')
  assert.equal(await car(autosave,2).locator('[data-order-car-active]').count(),1)
  await query(autosave).fill('')
  assert.deepEqual(await names(car(autosave,1)),['Колодки','Фільтр оливи'])
  assert.deepEqual(await names(car(autosave,2)),['Втулка','Наконечник тяги'])
  assert.ok(await autosave.evaluate(()=>fixture.writes.length===1 && fixture.writes[0].body.initial_status===undefined &&
    fixture.base.items.every(i=>!i.id.startsWith('old'))))
  assert.equal(await primaryColor(autosave.locator('[data-order-product-footer] button').last()),'rgb(255, 208, 0)')
  await autosave.setViewportSize({width:390,height:1460})
  if(shots)await autosave.screenshot({path:path.join(shots,'resume-two-cars-phone.png')})
  await autosave.setViewportSize({width:1366,height:900})
  if(shots)await autosave.screenshot({path:path.join(shots,'resume-two-cars-pc.png')})
  await autosave.close()

  assert.deepEqual(errors, [])
  assert.deepEqual(blocked, [])
  console.log('PASS: «Ще додати авто» splits one order by cars; new lines go to the chosen car (cursor in its new line); per-car and common Viber texts; saved as vehicle_info.cars with the numbers of their lines (car 1 unchanged); a saved two-car order reopens by cars, a car can be renamed or removed without losing lines; no live services or DB.')
} finally {
  await browser?.close()
  await server.close()
}
