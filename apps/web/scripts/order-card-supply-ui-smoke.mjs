// 11.12.2026 (слово власника: «якщо замовлення прийшло із сайту, я маю бачити, якого постачальника це товар, картка товару
// має бути доступна»; потім «роби ще тести»). Справжня картка замовлення програми (створеного із сайту) з касою-заглушкою.
// Перевіряє: назва позиції з карткою відкриває картку товару; «Купували» — для всіх товарів одним запитом;
// «У постачальників зараз» — лише для позицій, що ще чекають товар, і лише за артикулом виробника; у закритому
// замовленні постачальників не питаємо взагалі; закупку бачить лише той, кому дозволено. Жодних живих даних і мережі.
/* global fixture */
import process from 'node:process'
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
  '@/lib/desktopBridge': 'export const desktopBridge=()=>fixture.bridge;export const isDesktopRuntime=()=>!fixture.web',
  '@/stores/authStore': 'export const useAuthStore=Object.assign(select=>select(fixture.auth),{getState:()=>fixture.auth})',
  '@/components/ui/Toast': 'export const toast={error:m=>fixture.errors.push(m),warning(){},success(){},info(){}};export function ToastContainer(){return null}',
}
const entry = `
import React from'react';import{createRoot}from'react-dom/client';import{MemoryRouter,Routes,Route,useParams}from'react-router-dom';
import {setRemoteBridgeSlot} from'/src/lib/remoteDesktop/slot.ts';
import {OrderInlineView} from'/src/features/orders/OrderInlineView.tsx';
import {InlineOrderIssue} from '/src/features/orders/InlineOrderIssue.tsx';
import {CustomerActiveOrders} from'/src/features/customers/CustomerActiveOrders.tsx';
if (fixture.web) setRemoteBridgeSlot(fixture.bridge)
fixture.disconnect=()=>{fixture.bridge=null;setRemoteBridgeSlot(null)}
function TestCard(){
  const [,reload] = React.useReducer(n=>n+1,0)
  if(fixture.issue) {
    fixture.reload=reload
    return <div style={{padding:12,width:'100%',maxWidth:420}}><InlineOrderIssue order={structuredClone(fixture.order)} disabled={false}
      onRefresh={async()=>{fixture.calls.refresh.push(fixture.order.id);if(!fixture.calls.issued.length)reload()}}
      onBusy={busy=>fixture.calls.busy.push(busy)} onIssued={result=>fixture.calls.issued.push(result)}/></div>
  }
  if(fixture.inline) return <OrderInlineView order={fixture.order} now={new Date()} onHandedOver={reload} onPay={()=>{throw Error('Unexpected POS navigation')}}/>
  if(fixture.compact) return <CustomerActiveOrders orders={[fixture.order]} payment={{customerId:fixture.order.customer_id,refresh:id=>{fixture.calls.refresh.push(id);reload()}}} open={()=>{}}/>
  return <Order/>
}
import Order from'/src/features/orders/OrderDetailPage.tsx';import'/src/index.css';
function Card(){const{id}=useParams();return <div data-product-page={id}>Картка товару {id}</div>}
createRoot(document.getElementById('root')).render(<MemoryRouter initialEntries={['/orders/order-a']}><Routes>
<Route path='/orders/:id' element={<TestCard/>}/><Route path='/products/:id' element={<Card/>}/><Route path='*' element={<p>інша сторінка</p>}/></Routes></MemoryRouter>);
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
if(MODE.has('cancelLine')){
  fixture.order.prepayment=fixture.order.total_paid=MODE.has('overpaid')?120000:20000
  fixture.orders.updateItemStatus=async(id,line,status,options)=>{
    if(options.expected_updated_at!==fixture.order.updated_at || id!=='order-a'||line!=='i1'||status!=='canceled')throw Error('Невідома дія')
    fixture.calls.canceled=(fixture.calls.canceled??0)+1
    fixture.order={...fixture.order,updated_at:'v2',total_amount:109500,items:fixture.order.items.map(i=>i.id===line?{...i,item_status:status}:i)}
  }
}
if(MODE.has('links')){
  const source={...fixture.order,status:'completed',sale_id:'receipt-a',total_paid:109500,total_amount:109500,
    items:fixture.order.items.slice(0,3).map(i=>({...i,item_status:'handed'})),
    split_rest:{id:'order-b',order_number:252,status:'ordered'}}
  const rest={...fixture.order,id:'order-b',order_number:252,total_amount:36500,status:'ordered',
    items:[{...fixture.order.items[3],item_status:'ordered',name:'Свічка запалювання'}],
    split_origin:{id:'order-a',order_number:251,status:'completed'}}
  fixture.orders.get=async id=>({data:id==='order-b'?rest:source})
}
if(MODE.has('notice')){
  fixture.order.items.slice(0,3).forEach(i=>i.item_status='arrived')
  fixture.order.prepayment=fixture.order.total_paid=20000
}
fixture.api={get:async url=>{if(url.includes('/supplier-offers/search')){fixture.calls.search.push(decodeURIComponent(url.split('q=')[1]));return{data:${JSON.stringify(offers)}}}return{data:[]}},post:()=>{throw Error('Unexpected API write')},put:()=>{throw Error('Unexpected API write')},delete:()=>{throw Error('Unexpected API write')}};
const BOUGHT=[{product_id:'p-maker',supplier_id:'s1',supplier_name:'Автокомфорт',purchase_price:27000,received_at:'2026-12-04T10:00:00Z'},{product_id:'p-arrived',supplier_id:'s2',supplier_name:'Технікс',purchase_price:90000,received_at:'2026-11-22T10:00:00Z'}];
fixture.bridge={purchases:{productSuppliers:async ids=>{fixture.calls.bought.push(ids);return BOUGHT.filter(row=>ids.includes(row.product_id))}},catalog:{}};
fixture.web=MODE.has('web')
fixture.inline=MODE.has('inline')
fixture.issue=MODE.has('issue')
fixture.compact=MODE.has('compact')
if(MODE.has('manager') || MODE.has('role')){
  const role=MODE.get('role')||'manager'
  fixture.auth.session.user={id:role+'-1',app_metadata:{role}}
  const paid=MODE.has('paid')?146000:MODE.has('advance')?20000:0
  fixture.order.customer_id='customer-a'
  fixture.order.total_paid=paid
  fixture.order.prepayment=paid
  fixture.order.customer={...fixture.order.customer,debt_balance:50000,debt_terms:{balance:50000,limit:150000}}
  if (MODE.has('funds')) Object.assign(fixture.order.customer,{deposit_balance:145000,bonus_balance:127000})
  if (MODE.has('ready')) {
    fixture.order.status='ready'
    fixture.order.items=fixture.order.items.map(i=>({...i,product_id:i.product_id||'p-last',item_status:'arrived'}))
    fixture.order.items[3].name='Свічка запалювання'
    if (MODE.has('shelf')) fixture.order.items[0].item_status='pending'
    if (MODE.has('oneLine')) fixture.order.items=[{...fixture.order.items[0],qty:4}]
    if (MODE.has('partialReceipt')) {
      fixture.order.status='ordered'
      fixture.order.items=[{...fixture.order.items[0],source_type:'supplier',item_status:'ordered',qty:4,partial_received_qty:3}]
    }
    if (MODE.has('none')) fixture.order.items=fixture.order.items.map(i=>({...i,item_status:'pending'}))
  }
  if (MODE.has('cached')) fixture.order.lan_sync={state:'cached',message:'Без зв’язку'}
  if (MODE.has('resume')) {
    const pending=sessionStorage.getItem('readback')
    if (pending) fixture.order=JSON.parse(pending)
  }
  fixture.bridge.staff={myRights:async()=>role==='manager'?({order_issue_preflight:true,order_payments:!MODE.has('noPay'),order_debt:!MODE.has('depositOnly'),order_issue:!MODE.has('depositOnly')}):{order_issue_preflight:true}}
  fixture.shiftOpen=!MODE.has('noShift')
  fixture.bridge.pos={getOpenShift:async cashier_id=>fixture.shiftOpen?({id:role+'-shift',cashier_id:MODE.has('foreign')?'another':cashier_id,status:'open'}):null,
    openShift:async body=>{fixture.calls.shifts.push(body);fixture.shiftOpen=true},
    payDebt:async body=>{
      fixture.calls.debt.push(body)
      const customer=fixture.order.customer
      const balance=customer.debt_balance-body.amount
      fixture.order={...fixture.order,customer:{...customer,debt_balance:balance,debt_terms:{...customer.debt_terms,balance}}}
      return {data:{balance}}
    },
    getCustomer:async()=>structuredClone(fixture.order.customer), getCustomerDeposit:async()=>({balance:0}),
    getSale:async id=>({id,sale_number:'L-920',customer_id:'customer-a'})}
  const finish=debt=>{
    const balance=fixture.order.customer.debt_balance+debt
    fixture.order={...fixture.order,updated_at:'v3',status:'completed',customer:{...fixture.order.customer,debt_balance:balance,debt_terms:{balance,limit:150000}},
      items:fixture.order.items.map(i=>({...i,item_status:'handed'}))}
  }
  fixture.bridge.orders={get:async id=>id===fixture.order.id?structuredClone(fixture.order):null,
    addPayment:async(id,body)=>{
      if (MODE.has('repeat') && !body.confirm_repeat) throw Error('Такий самий платіж за це замовлення вже внесено щойно')
      fixture.calls.payments.push({id,...body})
      fixture.order={...fixture.order,updated_at:'v2',total_paid:fixture.order.total_paid+body.amount}
      if (MODE.has('resume')) sessionStorage.setItem('readback',JSON.stringify(fixture.order))
      if (MODE.has('lost')) throw Error('Втрачено відповідь')
      return {order:fixture.order}
    },
    complete:async(id,body)=>{
      fixture.calls.completed.push({id,...body});if(MODE.has("fail"))throw Error("Немає залишку")
      finish(0)
      if(MODE.has("lostReceipt")){
        fixture.order.sale_id='sale-1'
        sessionStorage.setItem('readback',JSON.stringify(fixture.order))
        throw Error('Втрачено відповідь про видачу')
      }
      return {data:{sale_id:'sale-1',success:true}}
    },
    handOver:async(id,lines,approval)=>{
      if (MODE.has('failHandover') && !fixture.retried) {fixture.retried=true;throw Error('Затримка видачі')}
      fixture.calls.handOver.push({id,lines,approval})
      finish(approval.amount)
      return {data:{sale_id:'sale-1',success:true,debt_amount:approval.amount}}
    },
    partialIssue:async(id,body)=>{
      fixture.calls.partial.push({id,...body})
      const paid=fixture.order.total_paid
      const plan={token:'preview-3-of-4',total:109500,discount:0,paid,due:109500-paid,currentDebt:50000,debtLimit:150000,surplus:0,rest:36500,restCount:1,bonus:0,deposit:0}
      if(body.action==='preview')return {plan}
      fixture.order={...fixture.order,items:fixture.order.items.slice(0,3),total_paid:paid+body.amount,total_amount:plan.total}
      finish(plan.due-body.amount)
      return {plan,receipt:{sale_id:'sale-1',rest_order_id:'rest-1',rest_order_number:252}}
    }}
  Object.assign(fixture.calls,{payments:[],refresh:[],busy:[],issued:[],debt:[],completed:[],handOver:[],partial:[],shifts:[]})
  fixture.orders.listPayments=async()=>({data:fixture.calls.payments.map(p=>({...p,id:p.payment_id,created_at:'2026-12-14T09:00:00Z'}))})
}
`
const server = await createServer({ cacheDir: createSmokeCache(), configFile: false, root: path.join(root, 'apps/web'), logLevel: 'error',
  optimizeDeps: { entries: [], include: ['react', 'react-dom', 'react-dom/client', 'react-router-dom', 'zustand', 'lucide-react'] }, esbuild: { jsx: 'automatic' },
  resolve: { alias: { '@': path.join(root, 'apps/web/src') } }, server: { host: '127.0.0.1', port: 0, hmr:false, watch:null }, plugins: [tailwindcss(), {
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
  if(!process.env.ISSUE_ONLY)for(const width of [1366,390]){
    const page=await browser.newPage({viewport:{width,height:width===390?844:900}})
    const errors=[]
    page.on('pageerror',e=>errors.push(e.message))
    page.setDefaultTimeout(15000)
    await page.route('**/*',route=>route.request().url().startsWith(base)?route.continue():route.abort())
    for(const overpaid of [false,true]){
      await page.goto(base+'order-card-supply-test?cancelLine=1'+(overpaid?'&overpaid=1':''))
      await page.locator('[data-order-item-more]').first().click()
      await page.getByRole('menuitem',{name:'Скасувати позицію'}).click()
      const summary=page.locator('[data-line-cancellation]')
      await summary.waitFor()
      assert.match(await summary.innerText(),overpaid?/Переплата 105,00/:/Залишиться сплатити\s*895,00/)
      const doCancel=summary.getByRole('button',{name:'Скасувати позицію'})
      assert.equal(await doCancel.count(),overpaid?0:1)
      if(shots)await page.screenshot({animations:'disabled',path:path.join(shots,'cancel-'+(overpaid?'excess-':'advance-')+width+'.png')})
      if(overpaid)await summary.getByRole('button',{name:'Назад'}).click()
      else await doCancel.click()
      await summary.waitFor({state:'detached'})
      assert.equal(await page.evaluate(()=>fixture.calls.canceled??0),overpaid?0:1)
    }
    await page.goto(base+'order-card-supply-test?links=1')
    const link=page.locator('[data-split-links] a')
    const child=page.getByRole('link',{name:'Залишок №252',exact:true})
    await child.waitFor()
    assert.equal(await link.count(),1)
    if(shots)await page.screenshot({animations:'disabled',path:path.join(shots,'split-origin-'+width+'.png')})
    await child.click()
    const parent=page.getByRole('link',{name:'З замовлення №251',exact:true})
    await parent.waitFor()
    assert.equal(await link.getAttribute('href'),'/orders/order-a')
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
    if(shots)await page.screenshot({animations:'disabled',path:path.join(shots,'split-rest-'+width+'.png')})
    await parent.click()
    await child.waitFor()
    await page.goto(base+'order-card-supply-test?notice=1')
    await page.getByRole('button',{name:'Клієнту',exact:true}).click()
    const menu=page.locator('[data-order-arrival-actions]')
    const text=await menu.locator('p').textContent()
    assert.match(text,/Готово 3 з 4 поз\./)
    assert.match(text,/За готові позиції — 1 095 грн/)
    assert.match(text,/До сплати зараз — 895 грн/)
    assert.ok(!text.includes('270'))
    const sms=await menu.locator('a[href^="sms:"]').getAttribute('href')
    assert.equal(decodeURIComponent(sms.split('?body=')[1]),text)
    if(shots)await page.screenshot({animations:'disabled',path:path.join(shots,'notice-'+width+'.png')})
    await page.keyboard.press('Escape')
    await menu.waitFor({state:'detached'})
    await page.evaluate(()=>{fixture.orders.get=async()=>({data:{...fixture.order,total_paid:60000}})})
    await page.getByRole('button',{name:'Клієнту',exact:true}).click()
    assert.match(await menu.locator('p').textContent(),/До сплати зараз — 495 грн/)
    await page.keyboard.press('Escape')
    await menu.waitFor({state:'detached'})
    await page.evaluate(()=>{fixture.orders.get=async()=>({data:{...fixture.order,customer_id:'other'}})})
    await page.getByRole('button',{name:'Клієнту',exact:true}).click()
    await page.getByText('Оновіть замовлення і звірте клієнта та суму.').waitFor()
    assert.equal(await menu.count(),0)
    assert.deepEqual(errors,[])
    await page.close()
  }
  for (const item of process.env.ISSUE_ONLY ? [] : CASES) {
    const context = await browser.newContext({ viewport: { width: item.width, height: item.height }, hasTouch: !!item.phone, isMobile: !!item.phone })
    const page = await context.newPage(); page.setDefaultTimeout(process.env.CI ? 30000 : 15000)
    const errors = []; page.on('pageerror', error => errors.push(error.message)); page.on('dialog', dialog => dialog.accept())
    await page.goto(base + 'order-card-supply-test' + item.query)
    const label = item.name
    const row = name => page.locator('[data-order-line]', { has: page.getByText(name, { exact: true }) }).first()
    await row('Фільтр масляний MANN W79s').locator('[data-product-supply-part="bought"]').waitFor()
    if (!item.closed) {
      assert.match(await page.locator('[data-order-progress]').innerText(), /Зібрано зі складу 0\/2.*Приїхало від постачальників 1\/2/)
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
    assert.equal(await page.locator('[data-order-totals]').count(), 1)
    const prices = await page.locator('[data-order-line-price]').evaluateAll(nodes => nodes.map(node => Math.round(node.getBoundingClientRect().right)))
    assert.equal(prices.length, 4)
    assert.equal(new Set(prices).size, 1, label + ': ціни вирівняні праворуч')
    if (shots) await page.screenshot({animations:'disabled',  path: path.join(shots, `order-card-${item.name}.png`), fullPage: true })

    if (item.phone) {
      const docs = page.locator('[data-order-documents-menu]')
      await page.getByRole('button', { name: 'Документи', exact: true }).click()
      await docs.waitFor()
      assert.ok(await docs.evaluate(el => el.getBoundingClientRect().left >= 0 && el.getBoundingClientRect().right <= window.innerWidth))
      await page.getByRole('button', { name: 'Дії', exact: true }).click()
      const actions = page.locator('[data-order-actions-menu]')
      await actions.waitFor()
      assert.equal(await docs.count(), 0)
      assert.ok(await actions.evaluate(el => el.getBoundingClientRect().left >= 0 && el.getBoundingClientRect().right <= window.innerWidth))
      await page.keyboard.press('Escape')
      await actions.waitFor({state:'detached'})
      await page.evaluate(() => {
        Object.defineProperty(navigator, 'clipboard', { value: { writeText: async text => { fixture.copied = text } }, configurable: true })
      })
      const messages = page.getByRole('button', { name: 'Клієнту', exact: true })
      await messages.click()
      const menu = page.locator('[data-order-arrival-actions]')
      const sms = await menu.locator('a[href^="sms:"]').getAttribute('href')
      assert.match(decodeURIComponent(sms), /Частина вашого замовлення № 251 прибула/)
      assert.equal(await menu.locator('a[href^="viber:"]').count(), 1)
      await menu.getByRole('button', { name: 'Скопіювати текст про часткове прибуття' }).click()
      // 23.12.2026: після копіювання вікно лишається — поруч «Відкрити чат у Viber».
      await page.waitForFunction(text => fixture.copied === text, decodeURIComponent(sms.split('?body=')[1]))
      assert.equal(await menu.count(), 1)
      await menu.locator('[data-order-viber-copy]').click()
      await page.waitForFunction(text => fixture.copied !== text, decodeURIComponent(sms.split('?body=')[1]))
      await page.keyboard.press('Escape')
      await menu.waitFor({state:'detached'})
      assert.match(await page.evaluate(() => fixture.copied), /365 грн/)
    }

    if (item.manager) {
      const button = name => page.getByRole('button', { name, exact: true })
      assert.equal(await page.locator('[data-order-hand-over]').count(), 0)
      const actions = page.locator('[data-order-settlement]')
      await actions.getByRole('button', {name:'Передоплата'}).click()
      await page.getByRole('dialog', {name:/Передоплата/}).waitFor()
      assert.equal(await page.getByRole('dialog').count(), 1)
      assert.equal(await button('Змінити').count(), 0)
      await page.evaluate(() => window.dispatchEvent(new CustomEvent('forsage:pos-customer-scanned', {detail:{id:'wrong',phone:'123'}})))
      await page.waitForFunction(() => document.activeElement?.matches('input[type=number]'))
      await page.locator('input[type=number]').fill('1460.01')
      await page.getByRole('alert').filter({ hasText: 'Сума перевищує залишок до сплати' }).waitFor()
      assert.equal(await button('Внести передоплату').isDisabled(), true)
      await page.locator('input[type=number]').fill('200')
      const cashGiven = page.getByLabel('Отримано готівкою')
      // 23.12.2026: спершу вибрано «Переказ» — готівку вибирають самі.
      assert.equal(await page.getByRole('dialog').getByRole('button',{name:'Переказ',exact:true}).getAttribute('aria-pressed'),'true')
      await page.getByRole('dialog').getByRole('button',{name:'Готівка',exact:true}).click()
      await cashGiven.fill('100')
      assert.ok(await page.locator('[data-confirm-order-payment]').isDisabled())
      await cashGiven.fill('500')
      assert.match(await page.locator('[data-order-change]').innerText(),/Решта\s*300,00/)
      if (shots) await page.screenshot({animations:'disabled',  path: path.join(shots, 'manager-deposit.png') })
      await page.getByRole('button',{name:/Внести передоплату.*200,00/}).evaluate(el => { el.click(); el.click() })
      await page.getByRole('cell', { name: /200,00/ }).waitFor()
      const paid = await page.evaluate(() => fixture.calls.payments)
      assert.equal(paid.length, 1)
      assert.equal(paid[0].id, 'order-a')
      assert.equal(paid[0].expected_order.customer_id, 'customer-a')
      assert.equal(paid[0].shift_id, 'manager-shift')
      assert.equal(paid[0].amount, 20000)
      assert.equal(paid[0].user_id, 'manager-1')
      await actions.getByRole('button', {name:'Повна оплата'}).click()
      await page.getByRole('dialog', {name:/Лише оплата/}).waitFor()
      await page.getByRole('dialog').getByRole('button',{name:'Готівка',exact:true}).click()
      assert.equal(await cashGiven.inputValue(), '')
      await button('Скасувати').last().click()
      await page.getByRole('dialog').waitFor({state:'detached'})
      assert.equal((await page.evaluate(()=>fixture.calls.payments)).length,1)
    }
    // Натискання на назву відкриває картку саме цього товару.
    await page.locator('[data-order-item-product-link]').nth(1).click()
    await page.locator('[data-product-page="p-arrived"]').waitFor()
    assert.deepEqual(errors, [], label)
    passed.push(label)
    await context.close()
  }
  const actions = [
    ['order-contact', 'manager&ready'],
    ['manager-partial','manager&advance'],
    ['manager-invoice','manager&advance&ready&partialReceipt'],
    ['manager-partial-debt','manager&advance&web'],
    ['owner-credit','owner&ready&advance'],
    ['cashier-shelf','cashier&ready&paid&shelf'],
    ['admin-previous-debt','admin&ready&advance'],
    ['cashier-full','cashier&ready&advance&inline'],
    ['manager-shift','manager&noShift&depositOnly&web'],
    ['manager-compact','manager&compact&advance'],
    ['manager-compact-payment','manager&compact&advance'],
    ['manager-compact-error','manager&compact&advance&ready&fail'],
    ['manager-issue-failed','manager&ready&advance&fail'],
    ['manager-partial-cancel','manager&advance'],
    ['manager-no-pay','manager&noPay'],
    ['manager-foreign-shift','manager&foreign'],
    ['manager-cached','manager&cached'],
    ['manager-web-offline','manager&web'],
    ['storekeeper','storekeeper'],
  ]
  for (const [name, query] of process.env.ISSUE_ONLY ? [] : actions) {
    const mobile = query.includes('&web')
    const viewport = mobile ? { width: 375, height: 720 } : { width: 1280, height: 880 }
    const context = await browser.newContext({ viewport, hasTouch: mobile, isMobile: mobile })
    const page = await context.newPage()
    page.setDefaultTimeout(12000)
    const errors = [], confirmations = []
    page.on('pageerror',e=>errors.push(e.message))
    page.on('dialog', d=>{
      confirmations.push(d.message())
      return name==='cashier-shelf' && confirmations.length===1 ? d.dismiss() : d.accept()
    })
    const receipt = async () => page.evaluate(()=>fixture.calls)
    const block = page.locator('[data-order-settlement]')
    const action = label => block.getByRole('button',{name:label,exact:true})
    const snapshot = async label => {
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth <= window.innerWidth), name+' horizontal overflow')
      if (shots) await page.screenshot({animations:'disabled', path:path.join(shots,label+'.png')})
    }
    await page.goto(base+'order-card-supply-test?role='+query)
    if (name === 'order-contact') {
      const selector = page.locator('[data-order-contact]')
      await selector.waitFor()
      assert.equal(await selector.count(), 1)
      assert.deepEqual(await selector.locator('option').allInnerTexts(), ['До видачі', 'Дозвін', 'Недозвін'])
      await page.evaluate(() => {
        fixture.orders.updateStatus = async (id, status) => {
          if (fixture.refuse) return { data: fixture.order }
          fixture.order = { ...fixture.order, status }
          return { data: { id, status } }
        }
      })
      for (const outcome of ['no_answer', 'called']) {
        await selector.selectOption(outcome)
        await page.waitForFunction(state => {
          const select = document.querySelector('[data-order-contact]')
          return !select?.disabled && select?.value === state && fixture.order.status === state
        }, outcome)
      }
      await page.evaluate(() => { fixture.refuse = true })
      await selector.selectOption('no_answer')
      await page.waitForFunction(() => fixture.errors.length === 1)
      assert.match(await page.evaluate(() => fixture.errors.shift()), /результат дзвінка/)
      assert.equal(await selector.inputValue(), 'called')
      await page.getByRole('button', { name: 'Клієнту', exact: true }).click()
      const messages = page.locator('[data-order-arrival-actions]')
      assert.match(await messages.innerText(), /Можна забирати/)
      assert.doesNotMatch(await messages.innerText(), /Частина вашого замовлення/)
    } else if (name === 'manager-compact-payment' || name==='manager-compact-error') {
      const summary=page.locator('[aria-label="Активні замовлення"]')
      const button=summary.getByRole('button',{name:'Оплата й видача'})
      await button.waitFor()
      if(shots) await summary.screenshot({animations:'disabled',path:path.join(shots,'customer-active-orders.png')})
      await button.click()
      const chooser=page.locator('[data-settlement-orders]')
      await chooser.getByRole('button',{name:'Передоплата'}).waitFor()
      if (name==='manager-compact-payment') {
        await snapshot('customer-order-payment')
        await chooser.getByRole('button',{name:'Передоплата'}).click()
        await page.locator('input[type=number]').fill('350')
        await page.getByRole('button',{name:'Внести передоплату'}).click()
        await summary.getByText(/До сплати 910,00/).waitFor()
        assert.equal((await receipt()).payments[0].amount,35000)
        assert.equal(await page.getByRole('dialog').count(),0)
      } else {
        await chooser.getByRole('button',{name:'Лише оплата'}).click()
        const panel=page.getByRole('dialog',{name:/Лише оплата|Оплата й видача/})
        await panel.getByRole('checkbox',{name:/одразу видати/}).check()
        await panel.getByRole('button',{name:'Оплатити і видати товар'}).click()
        await summary.getByText('Сплачено',{exact:true}).waitFor()
        await chooser.getByRole('alert').filter({hasText:'Оплату збережено, але замовлення НЕ видано'}).waitFor()
        assert.equal(await chooser.getByRole('button',{name:'Лише оплата'}).count(),0)
        assert.equal((await receipt()).payments[0].amount,126000)
      }
      assert.deepEqual((await receipt()).refresh,['order-a'])
      assert.equal((await receipt()).payments.length,1)
    } else if (name === 'manager-compact') {
      // A long order must scroll inside the item list, without hiding payment actions.
      await page.evaluate(() => {
        const original = fixture.bridge.orders.get
        fixture.bridge.orders.get = async id => {
          const order = await original(id)
          return { ...order, items: [...order.items, ...Array.from({ length: 12 }, (_, i) =>
            ({ ...order.items[0], id: 'extra-' + i, sell_price: 0 }))] }
        }
      })
      const panel = page.locator('[data-settlement-orders]')
      const button = label => page.getByRole('button',{name:label,exact:true})
      await page.getByRole('button',{name:'Оплата й видача'}).click()
      await panel.waitFor()
      assert.equal(await page.locator('[data-settlement-tab]').count(),2)
      assert.equal(await page.getByRole('dialog',{name:/Передоплата/}).count(),0)
      const deposit = panel.getByRole('button', {name:'Передоплата'})
      await deposit.waitFor()
      for (const [width, height] of [[1280, 720], [375, 667], [320, 568]]) {
        await page.setViewportSize({ width, height })
        const items = page.locator('[data-manager-items]')
        assert.ok(await items.evaluate(el => el.clientHeight > 30 && el.clientHeight < el.scrollHeight))
        const before = await deposit.boundingBox()
        assert.ok(before.y > 0 && before.y + before.height <= height)
        await items.evaluate(el => { el.scrollTop = el.scrollHeight })
        assert.equal((await deposit.boundingBox()).y, before.y)
      }
      await page.setViewportSize(viewport)
      await button('Загальний борг').click()
      await page.getByLabel('Сума погашення, грн').fill('500.01')
      await page.getByRole('alert').filter({ hasText: 'Сума перевищує борг' }).waitFor()
      assert.equal(await button('Погасити борг').isDisabled(), true)
      await button('Це замовлення').click()
      await panel.getByRole('button', {name:'Лише оплата'}).click()
      await page.getByRole('dialog', { name: /Лише оплата/ }).getByText(/1\s?260,00/).first().waitFor()
      await button('Скасувати').last().click()
      await button('Готово').click()
    } else if (['manager-cached','storekeeper'].includes(name)) {
      await page.locator('[data-order-detail]').waitFor()
      assert.equal(await block.count(),0)
    } else if (name==='cashier-shelf') {
      await action('Видати товар').waitFor()
      assert.equal(await action('Передоплата').count(),0)
      assert.match(await block.innerText(),/Візьміть зі складу 1 поз/)
      await action('Видати товар').click()
      const confirm=page.locator('[data-hand-over-confirm]')
      await confirm.click()
      assert.equal(confirmations.length,1)
      assert.match(confirmations[0],/з полиці та звірили кількість/)
      assert.equal((await receipt()).handOver.length,0)
      await confirm.click()
      await page.waitForFunction(()=>fixture.calls.handOver.length===1)
      assert.equal(confirmations.length,2)
      assert.equal((await receipt()).handOver[0].approval.amount,0)
    } else if (name==='manager-no-pay') {
      await block.waitFor()
      assert.equal(await action('Передоплата').count(),0)
      assert.equal(await action('Повна оплата').count(),0)
      assert.equal(await block.locator('[data-order-hand-over]').count(),1)
    } else {
      await action('Передоплата').waitFor()
      assert.equal(await page.getByText(/Оплата . видача .*кас/).count(),0)
      if (name==='admin-previous-debt') {
        await page.getByRole('button',{name:/Борг клієнта.*500,00/}).click()
        assert.equal(await page.locator('[data-settlement-orders]').count(),0)
        await page.getByText('Загальний борг клієнта').waitFor()
        await page.getByLabel('Сума погашення, грн').fill('200,00')
        await page.getByText(/Після оплати залишиться 300,00/).waitFor()
        await page.getByLabel('Отримано готівкою').fill('500')
        assert.match(await page.locator('[data-order-change]').innerText(),/Решта\s*300,00/)
        await snapshot('admin-debt')
        await page.getByRole('button',{name:'Переказ',exact:true}).click()
        assert.equal(await page.getByLabel('Отримано готівкою').count(),0)
        await snapshot('admin-debt-transfer')
        await page.getByRole('button',{name:/Погасити.*200,00/}).evaluate(el=>{el.click();el.click()})
        await page.getByRole('button',{name:/Борг клієнта.*300,00/}).waitFor()
        const calls=await receipt()
        assert.equal(calls.debt.length,1)
        const [debt] = calls.debt
        assert.equal(debt.customer_id,'customer-a')
        assert.equal(debt.user_id,'admin-1')
        assert.equal(debt.shift_id,'admin-shift')
        assert.equal(debt.expected_debt,50000)
        assert.equal(debt.amount,20000)
        assert.equal(debt.method,'transfer')
        assert.ok(debt.operation_id)
        assert.equal(await page.evaluate(()=>fixture.order.total_paid),20000)
        await page.getByText(/Залишок: 1\s?260,00/).first().waitFor()
      } else if (name === 'manager-issue-failed') {
        await action('Повна оплата').click()
        const panel = page.getByRole('dialog',{name:/Лише оплата|Оплата й видача/})
        await panel.getByRole('checkbox',{name:/одразу видати/}).check()
        await panel.getByRole('button',{name:'Оплатити і видати товар'}).click()
        const warning=page.getByRole('alert').filter({hasText:'Оплату збережено, але замовлення НЕ видано'})
        await warning.waitFor()
        await page.getByRole('cell',{name:/1\s?260,00/}).waitFor()
        assert.match(await warning.innerText(),/Немає залишку/)
        assert.equal(await action('Повна оплата').count(),0)
        assert.equal((await receipt()).payments.length,1)
        assert.equal((await receipt()).completed.length,1)
        await snapshot('manager-issue-failed')
        await page.getByRole('button',{name:'До замовлення'}).click()
        await action('Видати товар').waitFor()
      } else if(name==='manager-partial-cancel') {
        await action('Видати частину').click()
        await page.locator('[data-partial-issue]').getByText(/У нове замовлення/).waitFor()
        await page.keyboard.press('Escape')
        await page.getByRole('dialog').waitFor({state:'detached'})
        assert.deepEqual((await receipt()).partial.map(p=>p.action),['preview'])
      } else if (name==='manager-invoice') {
        assert.match(await block.innerText(), /Приїхало 3 з 4 шт/)
        assert.equal(await page.getByRole('button',{name:'Звірити товар'}).count(),0)
        await action('Видати частину').click()
        const panel = page.locator('[data-partial-issue]')
        await panel.getByText(/Звірте 3 з 4 шт/).waitFor()
        assert.equal(await panel.locator('input:checked').count(),0)
        assert.deepEqual((await receipt()).partial,[])
        await panel.getByRole('checkbox').first().check()
        const field=panel.getByRole('spinbutton',{name:/Кількість/})
        assert.equal(await field.inputValue(),'3')
        await field.fill('4')
        await panel.getByText(/Перевірте кількість/).waitFor()
        await field.fill('3')
        await panel.getByText(/У нове замовлення · 1 поз. на 365,00/).waitFor()
        await snapshot(name)
        await panel.locator('[data-issue-part-confirm]').evaluate(el=>{el.click();el.click()})
        await page.getByRole('link',{name:'Залишок · №252'}).waitFor()
        const calls=await receipt()
        assert.deepEqual(calls.partial.filter(p=>p.action==='issue').map(p=>[p.amount,p.lines]),[[89500,[{id:'i1',qty:3,verified_received:3}]]])
        assert.equal(calls.payments.length,0)
      } else if (name.startsWith('manager-partial')) {
        assert.match(await block.innerText(), /Можна видати 3 із 4 поз. Візьміть зі складу 2 поз/)
        assert.equal(await action('Видати в борг').count(),0)
        const credit = name.endsWith('debt')
        await snapshot(credit?'manager-online-phone':'manager-ready-3-of-4')
        await action('Видати частину').click()
        const panel = page.locator('[data-partial-issue]')
        const confirm = panel.locator('[data-issue-part-confirm]')
        await panel.getByText(/У нове замовлення · 1 поз. на 365,00/).waitFor()
        assert.equal(await panel.locator('input:checked').count(),3)
        assert.ok(await panel.getByRole('checkbox',{name:'Деталь без картки'}).isDisabled())
        assert.match(await panel.innerText(), /895,00/)
        if (credit) {
          await panel.getByRole('checkbox',{name:/Залишок за видане/}).check()
          await panel.getByLabel('Прийняти зараз, грн').fill('395')
          await panel.getByText(/Загальний борг стане/).scrollIntoViewIfNeeded()
          assert.match(await panel.innerText(), /У борг 500,00/)
        }
        await snapshot(name)
        const preview = await receipt()
        assert.equal(preview.partial.length,1)
        assert.equal(preview.partial[0].action,'preview')
        await confirm.evaluate(el=>{el.click();el.click()})
        await page.getByRole('link',{name:'Залишок · №252'}).waitFor()
        await page.getByRole('button',{name:credit?/Борг клієнта.*1\s?000,00/:/Борг клієнта.*500,00/}).waitFor()
        assert.match(await page.getByRole('button',{name:/Борг клієнта/}).innerText(),credit?/1\s?000,00/:/500,00/)
        const calls = await receipt()
        assert.equal(calls.partial.length,2)
        const issue = calls.partial[1]
        assert.deepEqual(issue.lines,['i1','i2','i3'].map(id=>({id,qty:1})))
        assert.equal(issue.shift_id,'manager-shift')
        assert.equal(issue.action,'issue')
        assert.equal(issue.token,'preview-3-of-4')
        assert.equal(issue.amount,credit?39500:89500)
        assert.equal(issue.on_debt,credit)
        assert.ok(issue.operation_id)
        assert.equal(calls.payments.length,0)
        assert.equal(calls.handOver.length,0)
        assert.equal(confirmations.length,1)
        assert.match(confirmations[0],/з полиці та звірили кількість/)
        // 23.12.2026: борг видно у вікні; окремо питаємо лише понад ліміт.
        if(credit) assert.doesNotMatch(confirmations[0],/борг/)
      } else if (name==='owner-credit') {
        await snapshot('order-ready-credit')
        await action('Видати в борг').click()
        const dialog=page.locator('[data-hand-over-dialog]')
        await dialog.waitFor()
        assert.equal((await receipt()).handOver.length,0)
        await dialog.locator('[data-hand-over-debt-after]').filter({hasText:/1\s?760,00/}).waitFor()
        await snapshot('owner-debt-preview')
        await dialog.locator('[data-hand-over-confirm]').click()
        await page.getByRole('button',{name:/Борг клієнта.*1\s?760,00/}).waitFor()
        await snapshot('issued-on-credit')
        assert.equal(confirmations.length,1)
        assert.match(confirmations[0],/понад ліміт/)
        const calls = await receipt()
        assert.equal(calls.handOver.length,1)
        assert.deepEqual(calls.handOver[0].approval,{customerId:'customer-a',amount:126000,balance:50000,limit:150000,confirmed:true,expected_updated_at:'v1'})
        assert.equal(calls.payments.length,0)
        await page.getByRole('button',{name:/Борг клієнта зараз.*1\s?760,00/}).click()
        await page.getByLabel('Отримано готівкою').fill('1800')
        assert.match(await page.locator('[data-order-change]').innerText(),/Решта\s*40,00/)
        await page.locator('[data-confirm-debt]').click()
        await page.getByText('Боргу немає',{exact:true}).waitFor()
        const history=page.locator('[data-order-totals]').getByText(/Видано в борг.*1\s?260,00/)
        await history.waitFor()
        assert.doesNotMatch(await history.getAttribute('class'),/text-red/)
        assert.deepEqual((await receipt()).debt.map(x=>[x.amount,x.method]),[[176000,'cash']])
        if(shots)await page.locator('[data-order-totals]').locator('xpath=../..').screenshot({path:path.join(shots,'historical-total.png')})
        await snapshot('debt-cleared')
      } else if (name==='cashier-full') {
        await snapshot('cashier-inline')
        await action('Повна оплата').click()
        const panel = page.getByRole('dialog',{name:/Лише оплата|Оплата й видача/})
        await panel.getByRole('button',{name:'Термінал'}).click()
        await panel.getByRole('checkbox',{name:/одразу видати/}).check()
        assert.equal((await receipt()).payments.length,0)
        await snapshot('cashier-full')
        await panel.getByRole('button',{name:'Оплатити і видати товар'}).click()
        await page.waitForFunction(()=>fixture.calls.completed.length===1)
        const calls=await receipt()
        assert.equal(calls.payments.length,1)
        assert.equal(calls.payments[0].amount,126000)
        assert.equal(calls.payments[0].method,'card')
        assert.equal(calls.payments[0].user_id,'cashier-1')
        assert.equal(calls.payments[0].issue_after_payment,true)
        assert.equal(calls.completed[0].shift_id,'cashier-shift')
        assert.equal(calls.completed[0].expected_updated_at,'v2')
        assert.equal(calls.completed[0].user_id,'cashier-1')
      } else if (name==='manager-shift') {
        await action('Передоплата').click()
        const open=page.getByRole('dialog',{name:'Відкрити свою зміну'})
        await open.getByRole('textbox').fill('100,01')
        assert.equal((await receipt()).shifts.length,0)
        await open.getByRole('button',{name:'Відкрити зміну'}).click()
        await page.getByRole('dialog',{name:/Передоплата/}).waitFor()
        assert.deepEqual((await receipt()).shifts,[{cashier_id:'manager-1',opening_cash:10001}])
        assert.equal(await page.locator('[data-issue-part]').count(),0)
        assert.equal(await page.locator('[data-settlement-tab=debt]').count(),0)
      } else if (name==='manager-foreign-shift') {
        await action('Повна оплата').click()
        await page.waitForFunction(()=>fixture.errors.length===1)
        assert.match(await page.evaluate(()=>fixture.errors.shift()),/вашу зміну/)
        assert.equal(await page.getByRole('dialog').count(),0)
      } else if (name==='manager-web-offline') {
        await page.evaluate(()=>fixture.disconnect())
        await block.waitFor({state:'detached'})
        assert.equal(await page.getByRole('button',{name:'Передоплата'}).count(),0)
      }
    }
    assert.deepEqual(errors,[],name)
    assert.deepEqual(await page.evaluate(()=>fixture.errors),[],name)
    if(!['cashier-full','manager-issue-failed','manager-compact-payment','manager-compact-error'].includes(name)) assert.equal((await receipt()).payments.length,0)
    passed.push(name)
    await context.close()
  }
  // Inline issue is intentionally tested apart from the picking table. No browser dialog is allowed.
  for (const [name,options] of [
    ['full','cashier'],['partial','manager&shelf&web'],['partial-qty','admin&oneLine'],
    ['debt','owner'],['some-now','manager'],['paid','cashier&paid'],['recovery','manager&fail'],
    ['shift','cashier&noShift'],['stale','manager'],['unpicked','manager&none'],
    ['restricted','manager&depositOnly'],['repeat','cashier&repeat'],
    ['recover-debt','manager&failHandover'],
    ['lost','manager&lost'],
    ['account','manager&funds'],['bonus','cashier&funds'],['balance-changed','manager&funds'],
  ]) {
    const context=await browser.newContext({viewport:{width:375,height:730}})
    const page=await context.newPage()
    page.setDefaultTimeout(10000)
    const errors=[]
    page.on('pageerror',e=>errors.push(e.message))
    page.on('dialog',d=>{errors.push(d.message());return d.dismiss()})
    await page.goto(base+'order-card-supply-test?issue&advance&ready&role='+options)
    await page.waitForFunction(()=>!!fixture.reload)
    const get=field=>page.locator('[data-inline-issue-'+field+']')
    const confirm=get('confirm')
    const calls=()=>page.evaluate(()=>fixture.calls)
    const snap=async()=>{
      if (shots) await page.screenshot({path:path.join(shots,'inline-'+name+'.png'),animations:'disabled'})
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
    }
    if (name==='unpicked') {
      assert.equal(await confirm.count(),0)
    } else {
      if (name==='shift') {
        await get('cash').fill('123,45')
        await get('open-shift').click()
        await confirm.waitFor()
        assert.deepEqual((await calls()).shifts,[{cashier_id:'cashier-1',opening_cash:12345}])
        assert.equal((await calls()).payments.length,0)
      }
      await confirm.waitFor()
      if (name==='stale') {
        await page.evaluate(()=>{fixture.order.items[0].item_status='pending'})
      } else if (['restricted','debt','some-now','recover-debt','lost'].includes(name)) {
        if(name==='restricted') {
          assert.ok(await confirm.isDisabled())
          assert.equal(await get('method').count(),0)
        }
        await get('credit').check()
        await get('limit').waitFor()
        assert.ok(await confirm.isDisabled())
        if(name==='some-now' || name==='recover-debt' || name==='lost') {
          await get('amount').fill('760')
          await get('limit').waitFor({state:'detached'})
        } else await get('limit').check()
      } else if (name==='partial' || name==='partial-qty') {
        if(name==='partial-qty') {
          await get('lines').locator('summary').click()
          await get('qty').fill('3')
          await page.evaluate(()=>fixture.reload())
          assert.equal(await get('qty').inputValue(),'3')
        }
        await page.getByText(/За вибране до сплати/).waitFor()
        if (name==='partial') {
          await get('credit').check()
          await get('amount').fill('395')
        }
      } else if(name==='full') await get('method').selectOption('card')
      else if(name==='account' || name==='bonus') await get('method').selectOption(name)
      else if(name==='balance-changed') {
        await get('method').selectOption('account')
        await page.evaluate(()=>{fixture.order.customer.deposit_balance=1000})
      }
      await snap()
      assert.equal(await page.getByRole('dialog').count(),0)
      assert.equal((await calls()).payments.length,0)
      assert.equal((await calls()).issued.length,0)
      assert.ok(await confirm.isEnabled(),name)
      await confirm.evaluate(el=>{el.click();el.click()})
      if (name==='repeat') {
        await get('repeat').waitFor()
        assert.ok(await confirm.isDisabled())
        await get('repeat').check()
        await confirm.click()
      } else if(name==='lost') {
        await get('review').waitFor()
        assert.equal(await get('amount').inputValue(),'0')
        assert.ok(await confirm.isDisabled())
        await get('review').check()
        await confirm.filter({hasText:'Видати в борг'}).click()
      } else if(name==='recover-debt') {
        await get('error').filter({hasText:/Повторюйте лише видачу/}).waitFor()
        await confirm.filter({hasText:'Видати в борг'}).click()
      } else if(name==='recovery') {
        await get('error').filter({hasText:/Повторюйте лише видачу/}).waitFor()
        await confirm.filter({hasText:'Видати'}).click()
      }
      if(name==='stale' || name==='balance-changed') {
        await get('error').filter({hasText:name==='stale'?/змінилися/:/доступний баланс/}).waitFor()
        assert.equal((await calls()).payments.length,0)
        assert.equal((await calls()).issued.length,0)
      } else {
        await get('success').waitFor().catch(async error=>{
          console.error(name,await page.locator('body').innerText(),errors,await calls())
          throw error
        })
        const c=await calls()
        assert.equal(c.issued.length,1,name)
        assert.equal(c.busy.at(-1),false,name)
        if(name.startsWith('partial')) {
          const issues=c.partial.filter(p=>p.action==='issue')
          assert.equal(issues.length,1)
          assert.equal(issues[0].expected_picked_at,'v1')
          assert.deepEqual(issues[0].lines,name==='partial' ? ['i2','i3','i4'].map(id=>({id,qty:1})) : [{id:'i1',qty:3}])
          assert.equal(issues[0].amount,name==='partial'?39500:89500)
          assert.equal(issues[0].on_debt,name==='partial')
          assert.deepEqual(c.issued[0].rest,{id:'rest-1',number:252})
        } else if(['debt','restricted','some-now','recover-debt','paid','lost'].includes(name)) {
          assert.equal(c.handOver.length,1)
          const a=c.handOver[0].approval
          const mixed=['some-now','recover-debt','lost'].includes(name)
          assert.equal(a.amount,name==='paid'?0:mixed?50000:126000)
          assert.equal(a.expected_picked_at,mixed?'v2':'v1')
          if(a.amount>0) assert.equal(a.confirmed,!mixed)
        } else {
          assert.equal(c.completed.length,1)
          assert.equal(c.completed[0].expected_picked_at,'v2')
        }
        assert.equal(c.payments.length,['debt','restricted','paid','partial','partial-qty'].includes(name)?0:1,name)
        if(c.payments.length) assert.equal(c.payments[0].amount,['some-now','recover-debt','lost'].includes(name)?76000:126000)
        if(name==='full') {
          assert.equal(c.payments[0].method,'card')
          assert.equal(c.payments[0].issue_after_payment,true)
        }
        if(name==='account' || name==='bonus') assert.equal(c.payments[0].method,name)
        if(name==='repeat') assert.equal(c.payments[0].confirm_repeat,true)
      }
    }
    assert.deepEqual(errors,[],name)
    assert.equal(await page.getByRole('dialog').count(),0)
    passed.push('inline-'+name)
    await context.close()
  }
  for (const what of ['two-tills','saved-payment','saved-receipt','missing-reply']) {
    const ctx=await browser.newContext({viewport:{width:390,height:844}})
    const page=await ctx.newPage()
    page.setDefaultTimeout(8000)
    const errors=[]
    page.on('pageerror',e=>errors.push(e.message))
    const card=base+'order-card-supply-test?advance&ready&role=manager&resume'
    const confirm=page.locator('[data-inline-issue-confirm]')
    const shot=async name=>{if(shots)await page.screenshot({path:path.join(shots,'review-'+name+'.png'),animations:'disabled'})}
    await page.goto(card+'&issue&'+(what==='two-tills'?'shelf':what==='saved-receipt'?'lostReceipt':'lost'))
    await confirm.waitFor()
    if(what==='two-tills'){
      assert.match(await confirm.innerText(),/895/)
      await page.evaluate(()=>{fixture.order={...fixture.order,total_paid:60000,updated_at:'v2'};fixture.reload()})
      await page.locator('[data-inline-issue-review]').waitFor()
      await page.locator('[data-inline-issue-error]').filter({hasText:/400.*895.*495/}).waitFor()
      assert.match(await confirm.innerText(),/495/)
      assert.ok(await confirm.isDisabled())
      await shot(what)
      await page.locator('[data-inline-issue-review]').check()
      await confirm.click()
      await page.waitForFunction(()=>fixture.calls.issued.length===1)
      assert.equal(await page.evaluate(()=>fixture.calls.partial.filter(p=>p.action==='issue'&&p.amount===49500).length),1)
    }else{
      if(what==='missing-reply')await page.evaluate(()=>{
        fixture.bridge.orders.addPayment=async()=>{fixture.bridge.orders.get=async()=>{throw Error('offline')};throw Error('offline')}
      })
      await confirm.click()
      if(what==='missing-reply'){
        await page.getByRole('button',{name:'Звірити з касою'}).click()
        await page.getByText(/Немає підтвердження/).waitFor()
        assert.equal(await confirm.count(),0)
      }else{
        if(what==='saved-receipt')await page.locator('[data-inline-issue-success]').filter({hasText:'L-920'}).waitFor()
        else await page.locator('[data-inline-issue-review]').waitFor()
        assert.equal(await page.evaluate(()=>fixture.calls.payments.length),1)
        await page.goto(card)
        await page.reload()
        await page.getByText(what==='saved-receipt'?/Видано, чек №L-920/:/Залишилося видати товар/).first().waitFor()
        assert.equal(await page.getByRole('button',{name:/Передоплата|Повна оплата/}).count(),0)
        await shot(what)
      }
      assert.equal(await page.evaluate(()=>fixture.calls.payments.length),0)
    }
    assert.deepEqual(errors,[])
    await ctx.close()
    passed.push(what)
  }
  console.log(JSON.stringify({ passed: true, checked: passed.length, cases: passed }))
} finally { await browser?.close(); await server.close() }
