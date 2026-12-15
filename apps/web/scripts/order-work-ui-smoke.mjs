// Збірка та видача в справжньому списку замовлень. Каса й каталог замінені тестовими даними.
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
  '@/features/products/productApi': 'export const productApi=fixture.products;export function requestDesktopSync(){}',
  '@/features/pos/shiftApi': 'export const shiftApi={current:async()=>({data:null})}',
  '@/lib/api': 'export const api=fixture.api',
  '@/lib/staffRights': 'export function useStaffRights(){return{purchase_prices:fixture.purchase}}',
  '@/lib/desktopBridge': 'export const desktopBridge=()=>fixture.bridge;export const isDesktopRuntime=()=>!fixture.web',
  '@/stores/authStore': 'export const useAuthStore=Object.assign(select=>select(fixture.auth),{getState:()=>fixture.auth})',
  '@/components/ui/Toast': 'export const toast={error:m=>fixture.errors.push(m),warning(){},success(){},info(){}};export function ToastContainer(){return null}',
}
const entry = `
import React,{useState} from 'react'
import {createRoot} from 'react-dom/client'
import {MemoryRouter,Routes,Route,useNavigate} from 'react-router-dom'
import {OrdersTable} from '/src/features/orders/OrdersTable.tsx'
import {OrderArrivalModal} from '/src/features/orders/OrderArrivalModal.tsx'
import Order from '/src/features/orders/OrderDetailPage.tsx'
import '/src/index.css'
function List() {
  const [rows,setRows]=useState(()=>structuredClone(fixture.rows))
  const [search,setSearch]=useState('')
  const go=useNavigate()
  const noop=()=>{}
  fixture.reload=()=>setRows(structuredClone(fixture.rows.filter(o=>o.id!==fixture.leftPage)))
  return <main className="flex h-dvh flex-col">
    <h1 className="border-b border-gray-200 bg-white px-5 py-3 text-xl font-bold">Замовлення</h1>
    <OrdersTable orders={rows.filter(o=>String(o.order_number).includes(search))} onReload={fixture.reload}
      onContactStatus={async(id,status)=>{await fixture.orders.updateStatus(id,status);fixture.reload()}}
      search={search} verifiedSearch={search==='224'?'225':search} setSearch={setSearch} loading={false}
      offset={0} hasMore={false} statusTab="all" sort="updated_desc" day="" onSort={noop} onDay={noop}
      onQuickView={o=>go('/orders/'+o.id)} onStatusTab={noop} onQuickOrder={noop} onDelete={noop} canDelete={false}/>
  </main>
}
createRoot(document.getElementById('root')).render(<MemoryRouter initialEntries={['/orders']}>
  <OrderArrivalModal/>
  <Routes><Route path="/orders" element={<List/>}/><Route path="/orders/:id" element={<Order/>}/></Routes>
</MemoryRouter>)
`
const bootstrap = `
const customer={id:'example',full_name:'СТО «Приклад»',phone:'000 000 00 00',debt_balance:0,debt_terms:{balance:0,limit:500000}}
const item=(id,name,sku,qty,sell_price,shelf,status='pending')=>({id,name,sku,qty,sell_price,product_id:'p'+id,storage_bin:shelf,
  source_type:shelf?'warehouse':'supplier',item_status:status,item_type:'product',buy_price:0})
function order(id,number,items,paid=0) {
  return {id,order_number:number,status:'in_progress',customer,customer_id:customer.id,updated_at:'v1',created_at:'2026-12-15T08:00:00Z',
    items:items.map(i=>({...i,order_id:id})),payments:[],prepayment:paid,total_paid:paid,discount_amount:0,
    total_amount:items.reduce((sum,i)=>sum+i.qty*i.sell_price,0)}
}
const a=item('a','Свічка запалювання','K20TT',2,15000,'Б-12')
const b=item('b','Фільтр оливи','W79',1,28000,'А-04')
const c=item('c','Фільтр повітряний','C21014',1,42000,null,'arrived')
const d=item('d','Комплект гальмівних колодок','GDB1550',1,75000,null,'ordered')
const main=order('main',225,[a,b,c,d],20000)
const second=order('second',224,[{...b,item_status:'arrived'}])
second.customer={...customer,full_name:'Клієнт 2'}
const stale=order('stale',223,[a])
const group=order('group',222,[d,{...c,item_status:'ordered'}])
const rows=[main,second,stale,group,...Array.from({length:14},(_,i)=>({...order('ord'+i,221-i,[i%3===0?d:i%3===1?a:{...b,item_status:'arrived'}]),customer:{...customer,full_name:'Клієнт '+(i+4)}}))]
let v=1
function get(id){const row=rows.find(o=>o.id===id);if(!row)throw Error('unexpected id');return structuredClone(row)}
function update(id,version,write) {
  const row=get(id)
  if(!version || version!==row.updated_at)throw Error('Замовлення змінилося. Звірте позиції.')
  write(row)
  row.updated_at='v'+(++v)
  rows.splice(rows.findIndex(o=>o.id===id),1)
  rows.unshift(row)
  return structuredClone(row)
}
window.fixture={rows,errors:[],auth:{session:{user:{id:'manager-test',app_metadata:{role:'manager',tenant_id:'demo'}}}},
  api:{get:async()=>({data:[]})},orders:{get:async id=>({data:get(id)}),listPayments:async()=>({data:[]}),list:async()=>({data:[],meta:{has_more:false}}),updateStatus:async(id,status)=>({data:await fixture.bridge.orders.updateStatus(id,status)})},order:main,
  products:{get:async()=>({data:{storage_bin:null}}),search:async sku=>({data:[a,b,c,d].filter(i=>i.sku===sku).map(i=>({id:i.product_id,sku}))})},
  calls:[],contactCalls:[],bridge:{catalog:{},purchases:{productSuppliers:async()=>[]},
    staff:{myRights:async()=>({order_picking:!fixture.old,order_payments:true,order_issue:true,order_debt:true})},
    pos:{getCustomer:async()=>customer,getCustomerDeposit:async()=>({balance:0}),getOpenShift:async cashier_id=>({id:'shift',cashier_id,status:'open'})},
    orders:{get:async id=>get(id),
      updateStatus:async(id,status)=>update(id,get(id).updated_at,o=>{
        if(!['arrived','ready','called','no_answer'].includes(o.status)||!['called','no_answer'].includes(status))throw Error('Невірний стан дзвінка')
        o.status=status;fixture.contactCalls.push({id,status})
      }),
      updateItemStatus:async(id,line,status,_,version)=>update(id,version,o=>{
        fixture.calls.push({line,status}); Object.assign(o.items.find(i=>i.id===line),{item_status:status,can_undo_arrival:status==='arrived'})
      }),
      bulkArrival:async(ids,_,guard)=>{
        const {order_id,expected_updated_at}=guard
        update(order_id,expected_updated_at,o=>{
          for(const line of ids){
            const i=o.items.find(i=>i.id===line)
            if(i.source_type!=='supplier'||i.item_status!=='ordered')throw Error('Неправильна позиція')
            Object.assign(i,{item_status:'arrived',can_undo_arrival:true})
          }
          fixture.calls.push({group:ids,guard})
        })
        return {updated:ids.length}
      },
      setPickupCell:async(id,cell,version)=>update(id,version,o=>{o.pickup_cell=cell;o.status='ready';fixture.calls.push({cell})}),
      partialIssue:async(id,body)=>{
        const original=get(id)
        if(!body.updated_at || body.expected_picked_at!==original.updated_at) throw Error('Несвіжа версія')
        const total=body.lines.reduce((sum,line)=>sum+original.items.find(i=>i.id===line.id).sell_price*line.qty,0)
        const rest=original.items.filter(i=>!body.lines.some(l=>l.id===i.id))
        const plan={token:'part-'+original.updated_at,paid:original.total_paid,total,due:total-original.total_paid,surplus:0,
          currentDebt:0,debtLimit:500000,rest:original.total_amount-total,restCount:rest.length,bonus:0,deposit:0,discount:0}
        if(body.action==='preview')return {plan}
        if(body.token!==plan.token || !body.operation_id)throw Error('Видача без розрахунку')
        fixture.calls.push(body)
        rows.splice(rows.findIndex(o=>o.id===id),1,order('rest',226,rest))
        return {plan,receipt:{sale_id:'sample',rest_order_id:'rest',rest_order_number:226}}
      }
    }
  }
}
`
const server = await createServer({ cacheDir: createSmokeCache(), configFile: false, root: path.join(root, 'apps/web'), logLevel: 'error',
  optimizeDeps: { entries: [], include: ['react', 'react-dom', 'react-dom/client', 'react-router-dom', 'zustand', 'lucide-react'] }, esbuild: { jsx: 'automatic' },
  resolve: { alias: { '@': path.join(root, 'apps/web/src') } }, server: { host: '127.0.0.1', port: 0 }, plugins: [tailwindcss(), {
    name: 'order-work-fixtures', enforce: 'pre',
    resolveId(id) { if (id === 'virtual:order-work.tsx' || Object.hasOwn(mocks, id)) return '\0' + id },
    async load(id) {
      if (id === '\0virtual:order-work.tsx') return transformWithEsbuild(entry, 'fixture.tsx', { loader: 'tsx', jsx: 'automatic' })
      let source = id.startsWith('\0') ? mocks[id.slice(1)] : undefined
      for (const [name, mock] of Object.entries(mocks)) if (id.replaceAll('\\', '/').replace(/\.tsx?$/, '').endsWith('/src/' + name.slice(2))) source = mock
      if (source) return transformWithEsbuild(source, 'mock.tsx', { loader: 'tsx', jsx: 'automatic' })
    },
    configureServer(vite) { vite.middlewares.use('/order-work-test', async (_req, res) => {
      res.setHeader('content-type', 'text/html; charset=utf-8')
      res.end(await vite.transformIndexHtml('/order-work-test', '<html><head><meta name="viewport" content="width=device-width, initial-scale=1.0"></head><body><div id="root"></div><script>' + bootstrap + '</script><script type="module" src="/@id/__x00__virtual:order-work.tsx"></script></body></html>'))
    }) },
  }] })

const shots = process.env.WORK_SHOTS
const errors = []
let browser, page
try {
  await server.listen()
  const base=server.resolvedUrls.local[0]
  browser=await chromium.launch({headless:true})
  page=await browser.newPage({viewport:{width:1366,height:860}})
  page.setDefaultTimeout(process.env.CI ? 30000 : 12000)
  page.setDefaultNavigationTimeout(45000)
  page.on('pageerror',e=>{errors.push(e.message);console.log(e.message)})
  page.on('dialog',d=>{errors.push(d.message());return d.dismiss()})
  await page.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort())
  const toggle=id=>page.locator('[data-order-work-toggle="'+id+'"]:visible')
  const row=id=>page.locator('[data-work-row="'+id+'"]')
  const waitPicked=(id,yes='yes')=>page.locator('[data-picking-item="'+id+'"][data-picked="'+yes+'"]').waitFor()
  const confirm=page.locator('[data-inline-issue-confirm]')
  const scan=page.locator('[data-picking-scan]')
  const snap=async(name)=>{
    await page.evaluate(()=>document.fonts.ready)
    if(shots)await page.screenshot({path:path.join(shots,name+'.png'),animations:'disabled'})
    assert.ok(await page.locator('[data-order-list-scroll]').evaluate(el=>el.scrollWidth<=el.clientWidth+1),name+' table overflow')
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),name+' screen overflow')
    assert.equal(await page.locator('[role=dialog]').count(),0)
  }
  await page.goto(base+'order-work-test')
  await toggle('main').waitFor()
  assert.match(await toggle('main').innerText(),/Зібрати/)
  await snap('list')
  await page.setViewportSize({width:390,height:844})
  const quick=row('main').locator('[data-order-more]')
  await quick.click()
  await page.locator('[data-order-menu] button').filter({hasText:'Повторити'}).waitFor()
  await page.keyboard.press('Escape')
  assert.equal(await page.locator('[data-order-menu]').count(),0)
  await quick.click()
  await page.locator('[data-order-menu] button').filter({hasText:'Вибрати'}).click()
  await page.locator('[data-orders-bulk]').waitFor()
  const tick=row('second').locator('[data-order-phone-card] input[type=checkbox]')
  await tick.check()
  assert.equal(await page.locator('[data-order-phone-card] input:checked').count(),2)
  await page.locator('[data-orders-bulk] button').filter({hasText:'Зняти вибір'}).click()
  assert.equal(await page.locator('[data-orders-bulk]').count(),0)
  assert.deepEqual(await page.evaluate(()=>fixture.calls),[])
  await page.setViewportSize({width:1366,height:860})
  await toggle('main').click()
  await scan.waitFor()
  await confirm.waitFor()
  assert.equal(await page.locator('[data-order-work]').count(),1)
  assert.equal(await page.locator('[data-picking-bin]').count(),2)
  assert.equal(await scan.evaluate(e=>e===document.activeElement),true)
  await snap('pick')
  for(const width of [1280,1024,768,375,320,1366]) {
    await page.setViewportSize({width,height:width<500?812:860})
    await snap('open-'+width)
    assert.equal(await page.locator('[data-order-work]').count(),1)
    if (width<1024) assert.equal(await page.locator('[data-work-context]:visible').count(),1)
    assert.equal(await toggle('main').getAttribute('aria-expanded'),'true')
  }
  await page.locator('[data-inline-issue-credit]').check()
  await page.locator('[data-inline-issue-amount]').fill('100')
  await page.locator('[data-inline-issue-method]').selectOption('card')
  await scan.fill('K20TT')
  await scan.press('Enter')
  await page.locator('[data-picking-progress]').waitFor()
  assert.equal(await page.evaluate(()=>fixture.calls.length),0)
  await scan.fill('K20TT')
  await scan.press('Tab')
  await waitPicked('a')
  await confirm.waitFor()
  const review=page.locator('[data-inline-issue-review]')
  assert.equal(await page.locator('[data-inline-issue-credit]').isChecked(),true)
  assert.equal(await page.locator('[data-inline-issue-amount]').inputValue(),'100')
  assert.equal(await page.locator('[data-inline-issue-method]').inputValue(),'card')
  assert.ok(await confirm.isDisabled())
  await review.check()
  assert.ok(await confirm.isEnabled())
  await page.locator('[data-picking-toggle="b"]').check()
  await waitPicked('b')
  await confirm.waitFor()
  assert.equal(await scan.evaluate(el=>el===document.activeElement),true)
  assert.ok(await confirm.isDisabled())
  assert.ok(!await review.isChecked())
  await page.locator('[data-inline-issue-credit]').uncheck()
  await page.locator('[data-inline-issue-method]').selectOption('card')
  await snap('three')
  await page.setViewportSize({width:375,height:812})
  await confirm.scrollIntoViewIfNeeded()
  await snap('phone-three')
  await page.locator('[data-inline-issue-credit]').check()
  await page.locator('[data-inline-issue-amount]').fill('300')
  await confirm.scrollIntoViewIfNeeded()
  await snap('phone-debt')
  await page.locator('[data-inline-issue-credit]').uncheck()
  await page.locator('[data-inline-issue-method]').selectOption('card')
  await confirm.click()
  await page.locator('[data-work-receipt]').waitFor()
  assert.match(await page.locator('[data-work-receipt]').innerText(),/№226/)
  assert.equal(await page.locator('[data-order-work]').count(),0)
  const calls=await page.evaluate(()=>fixture.calls)
  assert.equal(calls.length,3)
  assert.deepEqual(calls.slice(0,2),[{line:'a',status:'arrived'},{line:'b',status:'arrived'}])
  assert.deepEqual(calls[2].lines,[{id:'a',qty:2},{id:'b',qty:1},{id:'c',qty:1}])
  assert.equal(calls[2].amount,80000)
  assert.equal(calls[2].method,'card')
  assert.equal(calls[2].on_debt,false)
  await snap('phone-done')
  await page.setViewportSize({width:1366,height:860})
  await snap('done')
  await toggle('rest').click()
  await page.locator('[data-picking-arrival="d"]').click()
  await waitPicked('d')
  const cell=page.locator('[data-picking-cell]')
  await cell.fill('В-07')
  await cell.press('Enter')
  await page.waitForFunction(()=>fixture.calls.length===5)
  await confirm.waitFor()
  await snap('cell')
  await toggle('rest').click()
  await page.evaluate(()=>{fixture.old=true})
  await toggle('stale').click()
  await page.getByText(/Оновіть програму на головному ПК/).waitFor()
  assert.equal(await scan.count(),0)
  await page.evaluate(()=>{fixture.old=false})
  await page.locator('[data-order-work] button').click()
  await scan.waitFor()
  await page.evaluate(()=>{fixture.rows.find(o=>o.id==='stale').updated_at='concurrent'})
  await page.locator('[data-picking-toggle="a"]').click()
  await page.locator('[data-picking-message]').waitFor()
  await waitPicked('a','no')
  assert.equal(await page.evaluate(()=>fixture.calls.length),5)
  await toggle('ord9').click()
  await page.locator('[data-picking-arrival="d"]').waitFor()
  const index=()=>row('ord9').evaluate(el=>[...el.parentNode.children].indexOf(el))
  const before=await index()
  await page.locator('[data-picking-arrival="d"]').click()
  await waitPicked('d')
  assert.equal(await index(),before)
  await page.evaluate(()=>{fixture.leftPage='ord9';fixture.reload()})
  await row('ord9').locator('[data-order-card] input:disabled').waitFor()
  assert.equal(await index(),before)
  await waitPicked('d')
  assert.ok(await page.locator('[data-order-list-scroll]').evaluate(el=>el.scrollTop>100))
  await toggle('ord9').click()
  await row('ord9').waitFor({state:'detached'})
  await row('stale').locator('[data-order-card]').click()
  await page.locator('[data-order-pick]').click()
  await scan.waitFor()
  assert.equal(await page.locator('[data-order-work]').count(),1)
  await page.locator('[data-order-pick]').click()
  await page.locator('[data-order-work]').waitFor({state:'detached'})
  await page.reload()
  const all=page.locator('[data-order-arrival="group"]:visible')
  await all.waitFor()
  assert.match(await all.innerText(),/Прийняти 2 поз/)
  await all.evaluate(button=>{button.click();button.click()})
  await toggle('group').filter({hasText:'До видачі'}).waitFor()
  assert.deepEqual(await page.evaluate(()=>fixture.calls),[{group:['d','c'],guard:{order_id:'group',expected_updated_at:'v1'}}])
  await row('group').locator('[data-order-card]').click()
  const arrived=(id,on)=>page.locator('[data-picking-arrival="'+id+'"][aria-checked="'+on+'"]')
  await arrived('d',true).click()
  await arrived('d',false).waitFor()
  await arrived('c',true).waitFor()
  await page.setViewportSize({width:390,height:844})
  await arrived('d',false).scrollIntoViewIfNeeded()
  if (shots) await page.screenshot({path:path.join(shots,'card-switch.png')})
  await arrived('d',false).click()
  await arrived('d',true).waitFor()
  assert.deepEqual(await page.evaluate(()=>fixture.calls.slice(1)),[{line:'d',status:'ordered'},{line:'d',status:'arrived'}])
  await page.reload()
  await all.waitFor()
  await toggle('group').click()
  await arrived('c',false).click()
  await arrived('c',true).waitFor()
  await arrived('d',false).waitFor()
  await confirm.waitFor()
  await snap('phone-arrival')
  await toggle('group').click()
  await all.click()
  await toggle('group').filter({hasText:'До видачі'}).waitFor()
  assert.deepEqual(await page.evaluate(()=>fixture.calls[1].group),['d'])
  // A single confirmed match opens picking. Enter must never receive products or take money.
  await page.setViewportSize({width:1366,height:860})
  await page.reload()
  const search=page.locator('[data-order-list-search]')
  for (const value of ['22','224']) {
    await search.fill(value)
    await search.press('Enter')
    assert.equal(await page.locator('[data-order-work]').count(),0)
  }
  await search.fill('225')
  await search.press('Enter')
  await scan.waitFor()
  await confirm.waitFor()
  assert.equal(await scan.evaluate(e=>e===document.activeElement),true)
  assert.deepEqual(await page.evaluate(()=>fixture.calls),[])
  await page.locator('[data-picking-toggle="a"]').check()
  await waitPicked('a')
  await page.locator('[data-picking-toggle="b"]').check()
  await waitPicked('b')
  const details=page.locator('button[data-inline-issue-lines]')
  await details.click()
  assert.equal(await page.locator('[data-picking-item="a"] [data-inline-issue-qty="a"]').count(),1)
  assert.equal(await page.locator('[data-inline-issue] [data-inline-issue-line]').count(),0)
  await page.locator('[data-inline-issue-qty="a"]').fill('1')
  await details.click()
  await confirm.filter({hasText:'650,00'}).waitFor()
  assert.match(await page.locator('[data-inline-issue-rest]').innerText(),/1 з 2 шт. · залишиться 1/)
  await page.locator('[data-inline-issue-credit]').check()
  await page.locator('[data-inline-issue-amount]').fill('300')
  await page.locator('[data-inline-issue-method]').selectOption('transfer')
  await arrived('d',false).click()
  await arrived('d',true).waitFor()
  await review.waitFor()
  assert.ok(await confirm.isDisabled())
  assert.equal(await page.locator('[data-inline-issue-amount]').inputValue(),'300')
  assert.match(await confirm.innerText(),/300,00.*видати/s)
  assert.match(await page.locator('[data-inline-issue-debt]').innerText(),/350,00/)
  await review.check()
  // A prepayment on another PC invalidates just the approval, not the tender.
  await page.evaluate(()=>{
    const order=fixture.rows.find(o=>o.id==='main')
    Object.assign(order,{updated_at:'other-pc',total_paid:25000})
    fixture.reload()
  })
  await page.locator('[data-inline-issue-debt]').filter({hasText:'300,00'}).waitFor()
  assert.match(await confirm.innerText(),/300,00.*видати/s)
  assert.ok(!await review.isChecked())
  assert.ok(await confirm.isDisabled())
  await review.check()
  await confirm.click()
  await page.locator('[data-work-receipt]').waitFor()
  const issues=await page.evaluate(()=>fixture.calls.filter(c=>c.action==='issue'))
  assert.equal(issues.length,1)
  assert.equal(issues[0].method,'transfer')
  assert.equal(issues[0].amount,30000)
  assert.equal(issues[0].on_debt,true)
  assert.deepEqual(issues[0].lines,[{id:'a',qty:1},{id:'b',qty:1},{id:'c',qty:1}])
  // Contact result is written to the order, not just retained by a browser control.
  await page.reload()
  await page.waitForFunction(()=>typeof fixture.reload==='function')
  await page.evaluate(()=>{fixture.rows.find(o=>o.id==='second').status='ready';fixture.reload()})
  const contact=()=>row('second').locator('[data-order-contact]:visible')
  await contact().waitFor()
  await snap('contact-ready')
  await contact().selectOption('no_answer')
  await page.waitForFunction(()=>fixture.rows.find(o=>o.id==='second').status==='no_answer')
  await page.waitForFunction(()=>Array.from(document.querySelectorAll('[data-work-row="second"] [data-order-contact]')).some(el=>el.offsetParent!==null&&!el.disabled&&el.value==='no_answer'))
  assert.equal(await contact().inputValue(),'no_answer')
  assert.equal(await row('main').locator('[data-order-contact]').count(),0)
  await page.setViewportSize({width:390,height:844})
  await snap('contact-retry')
  await contact().selectOption('called')
  await page.waitForFunction(()=>fixture.rows.find(o=>o.id==='second').status==='called')
  await page.waitForFunction(()=>Array.from(document.querySelectorAll('[data-work-row="second"] [data-order-contact]')).some(el=>el.offsetParent!==null&&!el.disabled&&el.value==='called'))
  assert.equal(await contact().inputValue(),'called')
  assert.deepEqual(await page.evaluate(()=>fixture.contactCalls),[{id:'second',status:'no_answer'},{id:'second',status:'called'}])
  assert.equal(await page.evaluate(()=>fixture.calls.length),0)
  await row('second').getByRole('button',{name:'Відкрити #224'}).click()
  await page.locator('[data-order-detail] [data-order-contact]').waitFor()
  assert.equal(await page.locator('[data-order-detail] [data-order-contact]').inputValue(),'called')
  // A receipt can contain both complete and incomplete orders. Only a complete
  // one has a result selector, and an unconfirmed write must not change it.
  await page.setViewportSize({width:320,height:720})
  await page.evaluate(()=>{
    const order={order_id:'second',order_number:224,complete:true,customer_name:'Клієнт 2',customer_phone:'0000000000',items:[{name:'Фільтр',qty:1}]}
    window.dispatchEvent(new CustomEvent('forsage:order-arrival',{detail:{
      orders:[order,{...order,order_id:'main',order_number:225,complete:false}],shortages:[],
    }}))
  })
  const modal=page.getByRole('dialog')
  await modal.waitFor()
  const result=modal.locator('[data-order-contact]')
  assert.equal(await result.count(),1)
  assert.ok(await modal.evaluate(el=>el.scrollWidth<=el.clientWidth+1))
  if(shots)await page.screenshot({path:path.join(shots,'contact-arrival.png'),animations:'disabled'})
  await modal.getByRole('button',{name:'Текст'}).last().click()
  const partialNotice=modal.locator('[data-arrival-message="main"]')
  assert.match(await partialNotice.innerText(),/Частина вашого замовлення/)
  assert.equal(await partialNotice.getByRole('link').count(),2)
  await modal.getByRole('button',{name:'Сховати'}).click()
  await page.evaluate(()=>{
    fixture.savedUpdate=fixture.orders.updateStatus
    fixture.orders.updateStatus=async()=>({data:null})
  })
  await result.selectOption('no_answer')
  await page.waitForFunction(()=>fixture.errors.some(m=>m.includes('Не отримано підтвердження')))
  assert.equal(await result.inputValue(),'')
  await page.evaluate(()=>{fixture.orders.updateStatus=fixture.savedUpdate})
  await result.selectOption('no_answer')
  await page.waitForFunction(()=>document.querySelector('[role="dialog"] [data-order-contact]')?.value==='no_answer')
  assert.equal(await page.evaluate(()=>fixture.contactCalls.length),3)
  await modal.getByRole('button',{name:'Зрозуміло'}).click()
  await modal.waitFor({state:'hidden'})
  assert.deepEqual(errors,[])
  console.log('OK order contact outcomes + order list + card, 7 widths, scan + manual, partial 3 of 4, advance, card, remainder, pickup cell, old till, stale version, row position, arrival by order + by line, correction')
} catch(e) {
  if(page) {
    console.log((await page.locator('body').innerText({timeout:2000}).catch(()=>'' )).slice(0,850))
    if(shots)await page.screenshot({path:path.join(shots,'debug.png')}).catch(()=>{})
  }
  throw e
} finally {
  await browser?.close()
  await server.close()
}
