async function checkPaymentColor(button){
  await button.evaluate(el=>el.blur())
  await button.page().mouse.move(1,1)
  await button.page().waitForFunction(el=>getComputedStyle(el).backgroundColor==='rgb(255, 208, 0)' && getComputedStyle(el).color==='rgb(0, 0, 0)',await button.elementHandle(),{timeout:4000})
}
// Повна сторінка замовлень та окремий список для керованих оновлень. Дані каси й каталогу тестові.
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
  '@/components/Sidebar': 'export function Sidebar(){return null}',
  '@/lib/vehicleOcr': 'export function recognizeVehicleImage(){throw Error("Unexpected OCR")}',
  '@/features/customers/customerVehiclesApi': 'export const customerVehiclesApi={}',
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
import Orders from '/src/features/orders/OrdersPage.tsx'
import {orderStatusFromItems} from '/src/features/orders/orderReadiness.ts'
import Order from '/src/features/orders/OrderDetailPage.tsx'
import '/src/index.css'
fixture.statusOf=orderStatusFromItems
function List() {
  const [rows,setRows]=useState(()=>structuredClone(fixture.rows))
  const [search,setSearch]=useState('')
  const go=useNavigate()
  const noop=()=>{}
  fixture.reload=()=>setRows(structuredClone(fixture.rows.filter(o=>o.id!==fixture.leftPage)))
  return <main className="flex h-dvh flex-col">
    <h1 className="border-b border-gray-200 bg-white px-5 py-3 text-xl font-bold">Замовлення</h1>
    <OrdersTable orders={rows.filter(o=>String(o.order_number).includes(search))} onReload={fixture.reload}
      search={search} verifiedSearch={search==='224'?'225':search} setSearch={setSearch} loading={false}
      offset={0} hasMore={false} statusTab="all" sort="updated_desc" day="" onSort={noop} onDay={noop}
      onQuickView={o=>go('/orders/'+o.id)} onStatusTab={noop} onQuickOrder={noop} onDelete={noop} canDelete={false}/>
  </main>
}
createRoot(document.getElementById('root')).render(<MemoryRouter initialEntries={['/orders']}>
  <Routes><Route path="/orders" element={fixture.fullPage?<Orders/>:<List/>}/><Route path="/orders/:id" element={<Order/>}/></Routes>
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
second.status='ready'
second.customer={...customer,full_name:'Клієнт 2'}
const stale=order('stale',223,[a])
const group=order('group',222,[d,{...c,item_status:'ordered'}])
group.status='ordered'
const unlinked=order('unlinked',207,[{...c,product_id:null}])
unlinked.status='ready'
const pending=order('pending',206,[{...d,item_status:'pending'}])
pending.status='new'
const rows=[main,second,stale,group,...Array.from({length:14},(_,i)=>({...order('ord'+i,221-i,[i%3===0?d:i%3===1?a:{...b,item_status:'arrived'}]),customer:{...customer,full_name:'Клієнт '+(i+4)}}))]
rows.push(unlinked)
let v=1
function get(id){const row=rows.find(o=>o.id===id);if(!row)throw Error('unexpected id');return structuredClone(row)}
function update(id,version,write) {
  const row=get(id)
  if(!version || version!==row.updated_at)throw Error('Замовлення змінилося. Звірте позиції.')
  write(row)
  row.status=fixture.statusOf(row.status,row.items)
  row.updated_at='v'+(++v)
  rows.splice(rows.findIndex(o=>o.id===id),1)
  rows.unshift(row)
  return structuredClone(row)
}
window.fixture={rows,errors:[],auth:{session:{user:{id:'manager-test',app_metadata:{role:'manager',tenant_id:'demo'}}}},
  api:{get:async()=>({data:[]})},orders:{get:async id=>({data:get(id)}),listPayments:async()=>({data:[]}),list:async()=>({data:[],meta:{has_more:false}})},order:main,
  products:{get:async()=>({data:{storage_bin:null}}),search:async sku=>({data:[a,b,c,d].filter(i=>i.sku===sku).map(i=>({id:i.product_id,sku}))})},
  calls:[],bridge:{catalog:{},purchases:{productSuppliers:async()=>[]},
    staff:{myRights:async()=>({order_picking:!fixture.old,order_issue_preflight:!fixture.old,order_payments:true,order_issue:true,order_debt:true})},
    pos:{getCustomer:async()=>customer,getCustomerDeposit:async()=>({balance:0}),getOpenShift:async cashier_id=>({id:'shift',cashier_id,status:'open'})},
    orders:{get:async id=>get(id),
      linkProduct:async()=>{throw Error('Unexpected product change')},
      updateStatus:async(id,status,_,version)=>update(id,status.startsWith('partial_')?version:get(id).updated_at,o=>{
        fixture.calls.push({id,from:o.status,to:status})
        if(status.startsWith('partial_')) o.partial_contact=status.slice('partial_'.length)
        else o.status=status
      }),
      addPayment:async(id,body)=>{
        if(!body.payment_id || !body.issue_after_payment || body.expected_picked_at!==get(id).updated_at)throw Error('Без перевірки видачі')
        const order=update(id,body.expected_picked_at,o=>{
          if(body.amount!==o.total_amount-o.total_paid || o.items.some(i=>i.item_status!=='arrived'||!i.product_id))throw Error('Перевірте суму й позиції')
          o.total_paid+=body.amount
          fixture.calls.push({id,amount:body.amount,method:body.method})
        })
        return {order}
      },
      complete:async(id,body)=>{
        update(id,body.expected_picked_at,o=>{
          if(o.total_paid!==o.total_amount)throw Error('Залишок не сплачено')
          o.status='completed'
          o.items.forEach(i=>{i.item_status='handed'})
          fixture.calls.push({id,completed:true})
        })
        return {data:{sale_id:'sample',success:true}}
      },
      updateItemStatus:async(id,line,status,_,version)=>update(id,version,o=>{
        if(o.partial_contact) o.partial_contact='changed'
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
      setPickupCell:async(id,cell,version)=>update(id,version,o=>{o.pickup_cell=cell;fixture.calls.push({cell})}),
      partialIssue:async(id,body)=>{
        const original=get(id)
        if(!body.updated_at || body.expected_picked_at!==original.updated_at) throw Error('Несвіжа версія')
        const total=body.lines.reduce((sum,line)=>sum+original.items.find(i=>i.id===line.id).sell_price*line.qty,0)
        const units=i=>body.lines.find(l=>l.id===i.id)?.qty ?? 0
        const rest=original.items.map(i=>({...i,qty:i.qty-units(i)})).filter(i=>i.qty>0)
        const plan={token:'part-'+original.updated_at,paid:original.total_paid,total,due:total-original.total_paid,surplus:0,
          currentDebt:0,debtLimit:500000,rest:original.total_amount-total,restCount:rest.length,bonus:0,deposit:0,discount:0}
        if(body.action==='preview')return {plan}
        if(body.token!==plan.token || !body.operation_id)throw Error('Видача без розрахунку')
        fixture.calls.push(body)
        const next={...order('rest',226,rest),status:fixture.statusOf('new',rest)}
        const issued={...original,status:'completed',total_amount:total,total_paid:original.total_paid+body.amount,
          items:original.items.filter(units).map(i=>({...i,item_status:'handed',qty:units(i)}))}
        rows.splice(rows.findIndex(o=>o.id===id),1,next,issued)
        return {plan,receipt:{sale_id:'sample',rest_order_id:'rest',rest_order_number:226}}
      }
    }
  }
}
fixture.fullPage=location.search==='?page'
fixture.orders.updateStatus=async(id,status)=>({data:await fixture.bridge.orders.updateStatus(id,status)})
fixture.orders.updateItemStatus=async(id,line,status)=>({data:await fixture.bridge.orders.updateItemStatus(id,line,status,null,get(id).updated_at)})
if(fixture.fullPage) fixture.orders.list=async(offset,_,limit,scope)=>({
  data:structuredClone(rows.filter(o=>scope.status.split(',').includes(o.status)).slice(offset,offset+limit)),meta:{has_more:false},
})
else rows.push(pending)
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
  const openBrowser=async options=>{
    const tab=await browser.newPage(options)
    tab.setDefaultTimeout(process.env.CI ? 30000 : 12000)
    tab.setDefaultNavigationTimeout(45000)
    tab.on('pageerror',e=>{errors.push(e.message);console.log(e.message)})
    tab.on('dialog',d=>{errors.push(d.message());return d.dismiss()})
    await tab.route('**/*',r=>r.request().url().startsWith(base)?r.continue():r.abort())
    return tab
  }
  page=await openBrowser({viewport:{width:1366,height:860}})
  const toggle=id=>page.locator('[data-order-work-toggle="'+id+'"]:visible')
  const row=id=>page.locator('[data-work-row="'+id+'"]')
  const stage=id=>row(id).locator('[data-order-stage-button]:visible')
  const action=name=>page.locator('[data-order-stage-action="'+name+'"]:visible')
  const menu=async id=>{
    const previous=await page.locator('[data-order-work]').count()
    await stage(id).click()
    const options=page.locator('[data-order-stage-menu]:visible')
    await options.waitFor()
    assert.equal(await page.locator('[data-order-work]').count(),previous)
    assert.ok(await options.evaluate(el=>{
      const box=el.getBoundingClientRect()
      return box.left>=0 && box.right<=innerWidth+1 && box.top>=0 && box.bottom<=innerHeight+1
    }),id+' status menu outside screen')
  }
  const openPositions=async id=>{
    await menu(id)
    await action('positions').click()
    await row(id).locator('[data-order-work]').waitFor()
  }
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
  const checkList=async()=>{
    assert.equal(await page.getByRole('heading',{name:'Замовлення',exact:true}).count(),1)
    assert.equal(await page.locator('[data-order-status-tabs] option:checked').innerText(),'Усі активні')
    assert.equal(await page.locator('[data-sub-nav-tabs],a[href="/inventory/picking"],[data-order-arrival]:visible').count(),0)
    assert.equal(await page.locator('[data-order-list-scroll]:visible').count(),1)
    for(const id of ['main','second']){
      assert.equal(await stage(id).count(),1)
      assert.equal(await toggle(id).count(),1)
      assert.match(await toggle(id).innerText(),/Видати товар/)
      const [box,status,issue]=await Promise.all([row(id).boundingBox(),stage(id).boundingBox(),toggle(id).boundingBox()])
      assert.ok(status.x+status.width/2>box.x+box.width/2 && issue.x+issue.width/2>box.x+box.width/2,id+' right side')
      assert.ok(status.y+status.height<=issue.y+1,id+' status above handover')
    }
    assert.equal(await toggle('group').count(),0)
    assert.equal((await stage('main').innerText()).trim(),'Готово 1 з 4')
    assert.equal((await stage('ord0').innerText()).trim(),'Чекаємо')
    assert.match(await stage('group').innerText(),/Чекаємо/)
    assert.match(await toggle('unlinked').innerText(),/Звірити отримання/)
  }
  const checkPanel=async(id,items)=>{
    const panel=row(id).locator('[data-order-work]')
    await panel.waitFor()
    assert.equal(await page.locator('[data-order-work]').count(),1)
    assert.equal(await page.locator('[data-order-work-toggle][aria-expanded="true"]:visible').count(),1)
    assert.equal(await panel.locator('[data-inline-issue-method]:visible').count(),1)
    assert.equal(await panel.locator('[data-inline-issue-confirm]:visible').count(),1)
    assert.equal(await panel.locator('[data-picking-item]:visible').count(),items.length)
    for(const item of items)assert.equal(await panel.locator('[data-picking-item="'+item+'"]:visible').count(),1)
  }
  // A shelf reservation isn't a picked item. Record the cell with the first
  // received part, then notify the customer for just the three physical lines.
  await page.goto(base+'order-work-test')
  await toggle('main').click()
  const earlyCell=page.locator('[data-picking-cell]')
  await earlyCell.fill('К-17')
  await earlyCell.press('Enter')
  await page.waitForFunction(()=>fixture.calls.some(c=>c.cell==='К-17'))
  for(const id of ['a','b']){
    await page.locator('[data-picking-toggle="'+id+'"]').check()
    await waitPicked(id)
  }
  await toggle('main').click()
  await row('main').locator('[data-order-cell]:visible').filter({hasText:'К-17'}).waitFor()
  await menu('main')
  await snap('partial-contact-menu')
  await action('partial_no_answer').click()
  await stage('main').filter({hasText:'Недозвін · 3 з 4'}).waitFor()
  await menu('main')
  await action('partial_called').click()
  await stage('main').filter({hasText:'Повідомлено · 3 з 4'}).waitFor()
  await snap('partial-contact-pc')
  await page.setViewportSize({width:390,height:844})
  await snap('partial-contact-phone')
  await toggle('main').click()
  await page.locator('[data-picking-arrival="d"]').click()
  await waitPicked('d')
  await toggle('main').click()
  await stage('main').filter({hasText:'Подзвонити · 4 з 4'}).waitFor()
  await snap('partial-contact-again')
  await page.evaluate(()=>{
    const row=fixture.rows.find(o=>o.id==='main')
    const part={...row.items.find(i=>i.id==='d'),name:'Свічка запалювання',sku:'K20TT',item_status:'ordered',qty:4,partial_received_qty:3,sell_price:36500}
    Object.assign(row,{items:[part],status:'ordered',updated_at:'received-three',total_paid:20000,prepayment:20000,
      pickup_cell:null,total_amount:4*part.sell_price})
    delete row.partial_contact
    fixture.reload()
  })
  await stage('main').filter({hasText:'Приїхало 3 з 4 шт.'}).waitFor()
  await menu('main')
  await action('partial_called').click()
  await stage('main').filter({hasText:'Повідомлено · 3 з 4 шт.'}).waitFor()
  await toggle('main').click()
  await page.locator('[data-picking-item="d"]').getByText('Приїхало 3 з 4 шт.').waitFor()
  await page.getByRole('heading',{name:'Готових позицій 0 з 1'}).waitFor()
  assert.equal(await confirm.count(),0)
  await earlyCell.fill('Б-32')
  await earlyCell.press('Enter')
  await page.waitForFunction(()=>fixture.calls.some(c=>c.cell==='Б-32'))
  await snap('partial-pieces-cell')
  await toggle('main').click()
  await row('main').locator('[data-order-cell]:visible').filter({hasText:'Б-32'}).waitFor()
  await snap('partial-pieces-phone')
  await toggle('main').click()
  const received=page.locator('[data-inline-issue-line="d"]')
  await received.waitFor()
  assert.equal(await received.isChecked(),false)
  assert.equal(await confirm.count(),0)
  await received.check()
  await confirm.filter({hasText:'895,00'}).waitFor()
  await snap('verified-three-phone')
  await page.locator('[data-inline-issue-lines]').click()
  const pieces=page.locator('[data-inline-issue-qty="d"]')
  assert.equal(await pieces.getAttribute('max'),'3')
  await pieces.fill('4')
  await page.locator('[data-inline-issue-error]').filter({hasText:'кількість'}).waitFor()
  assert.ok(!await confirm.count() || await confirm.isDisabled())
  await pieces.fill('2')
  await confirm.filter({hasText:'530,00'}).waitFor()
  await pieces.fill('3')
  await confirm.filter({hasText:'895,00'}).waitFor()
  await page.setViewportSize({width:1366,height:860})
  await snap('verified-three-pc')
  await confirm.click()
  await page.locator('[data-work-receipt]').filter({hasText:'№226'}).waitFor()
  const paidPart=await page.evaluate(()=>fixture.calls.filter(c=>c.action==='issue').at(-1))
  assert.equal(paidPart.amount,89500)
  assert.deepEqual(paidPart.lines,[{id:'d',qty:3,verified_received:3}])
  await page.setViewportSize({width:1366,height:860})
  await page.goto(base+'order-work-test?page')
  await toggle('main').waitFor()
  await checkList()
  await snap('orders-pc')
  for(const width of [1280,1024,768,375,320]){
    await page.setViewportSize({width,height:width<500?812:860})
    await checkList()
    await snap('orders-'+width)
  }
  await page.setViewportSize({width:390,height:844})
  await checkList()
  await snap('orders-phone')
  await page.setViewportSize({width:1366,height:860})
  await stage('second').press('ArrowDown')
  await action('called').waitFor()
  assert.ok(await action('called').evaluate(el=>document.activeElement===el))
  await page.keyboard.press('ArrowDown')
  assert.ok(await action('no_answer').evaluate(el=>document.activeElement===el))
  await page.keyboard.press('Escape')
  assert.ok(await stage('second').evaluate(el=>document.activeElement===el))
  assert.equal(await page.locator('[data-order-stage-menu]').count(),0)
  await toggle('main').click()
  await confirm.waitFor()
  await checkPanel('main',['a','b','c','d'])
  await snap('orders-pc-open')
  await page.setViewportSize({width:390,height:844})
  await checkPanel('main',['a','b','c','d'])
  await snap('orders-phone-open')
  await confirm.scrollIntoViewIfNeeded()
  await snap('orders-phone-pay')
  await toggle('second').click()
  await confirm.filter({hasText:'280,00'}).waitFor()
  await checkPanel('second',['b'])
  await toggle('second').click()
  assert.deepEqual(await page.evaluate(()=>fixture.calls),[])
  await menu('second')
  await snap('status-phone')
  await action('no_answer').click()
  await stage('second').filter({hasText:/Недозвін/}).waitFor()
  await menu('second')
  await action('ready').click()
  await page.waitForFunction(()=>fixture.calls.length===2)
  await page.setViewportSize({width:1366,height:860})
  await menu('second')
  await snap('status-pc')
  await action('called').click()
  await stage('second').filter({hasText:'Дозвін'}).waitFor()
  assert.deepEqual(await page.evaluate(()=>fixture.calls),[
    {id:'second',from:'ready',to:'no_answer'},
    {id:'second',from:'no_answer',to:'ready'},
    {id:'second',from:'ready',to:'called'},
  ])
  await toggle('second').click()
  await confirm.filter({hasText:'280,00'}).waitFor()
  await checkPanel('second',['b'])
  await snap('orders-ready')
  const cashGiven = page.getByLabel('Отримано готівкою')
  const changeDue = page.locator('[data-order-change]')
  assert.equal(await page.locator('[data-inline-issue-method]').inputValue(),'transfer')
  await page.locator('[data-inline-issue-method]').selectOption('cash')
  assert.equal(await cashGiven.inputValue(),'')
  await cashGiven.fill('279,99')
  assert.match(await changeDue.innerText(),/Бракує\s*0,01/)
  assert.ok(await confirm.isDisabled())
  await snap('cash-change-short')
  await cashGiven.clear()
  assert.ok(await confirm.isEnabled())
  await cashGiven.fill('500')
  assert.match(await changeDue.innerText(),/Решта\s*220,00/)
  await snap('cash-change-orders')
  await page.setViewportSize({width:375,height:812})
  await confirm.scrollIntoViewIfNeeded()
  await snap('cash-change-orders-phone')
  await page.setViewportSize({width:1366,height:860})
  await confirm.filter({hasText:'280,00'}).waitFor()
  await cashGiven.fill('500')
  await confirm.evaluate(button=>{button.click();button.click()})
  await page.locator('[data-work-receipt]').filter({hasText:'№224'}).waitFor()
  assert.deepEqual(await page.evaluate(()=>fixture.calls.slice(3)),[
    {id:'second',amount:28000,method:'cash'},{id:'second',completed:true},
  ])
  assert.equal(await page.locator('[data-order-work]').count(),0)
  // 23.12.2026: список відкривається на «Усі активні» — видане зникає з нього, лишається підтвердження.
  await row('second').waitFor({state:'detached'})
  const filter=page.locator('[data-order-status-tabs]')
  await filter.selectOption('all')
  await row('second').locator('[data-order-stage]:visible').filter({hasText:'Видано'}).waitFor()
  assert.equal(await toggle('second').count(),0)
  await filter.selectOption('open')
  await row('second').waitFor({state:'detached'})
  await toggle('main').waitFor()
  await filter.selectOption('completed')
  await row('second').waitFor()
  assert.equal(await page.locator('[data-work-row]').count(),1)
  await filter.selectOption('all')
  await toggle('main').waitFor()
  await row('second').waitFor()
  await snap('orders-issued')
  await page.goto(base+'order-work-test')
  await toggle('main').waitFor()
  assert.match(await toggle('main').innerText(),/Видати товар/)
  await snap('list')
  await page.setViewportSize({width:390,height:844})
  await snap('phone-list')
  await page.setViewportSize({width:320,height:700})
  await toggle('unlinked').click()
  await row('unlinked').locator('[data-picking-item="c"]').waitFor()
  assert.equal(await row('unlinked').locator('[data-order-product-link="c"]:visible').count(),1)
  assert.equal(await confirm.count(),0)
  assert.equal(await page.locator('[data-inline-issue-method]:visible').count(),0)
  await snap('phone-unlinked')
  await toggle('unlinked').click()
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
  await page.locator('[data-inline-issue-method]').selectOption('cash')
  await cashGiven.fill('1 000')
  assert.match(await changeDue.innerText(),/Решта\s*200,00/)
  await snap('cash-change-three')
  await page.locator('[data-inline-issue-method]').selectOption('card')
  assert.equal(await cashGiven.count(),0)
  await checkPaymentColor(confirm)
  await snap('three')
  await page.setViewportSize({width:375,height:812})
  await confirm.scrollIntoViewIfNeeded()
  await snap('phone-three')
  await page.locator('[data-inline-issue-credit]').check()
  await page.locator('[data-inline-issue-amount]').fill('300')
  await confirm.scrollIntoViewIfNeeded()
  await checkPaymentColor(confirm)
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
  await openPositions('rest')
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
  await openPositions('ord9')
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
  await row('stale').locator('[data-order-card]').getByText('СТО «Приклад»',{exact:true}).click()
  await page.locator('[data-order-pick]').click()
  await scan.waitFor()
  assert.equal(await page.locator('[data-order-work]').count(),1)
  await page.locator('[data-order-pick]').click()
  await page.locator('[data-order-work]').waitFor({state:'detached'})
  await page.reload()
  const all=page.locator('[data-order-arrival="group"]:visible')
  await menu('group')
  await all.waitFor()
  assert.match(await all.innerText(),/Приїхало.*2 поз/)
  await snap('arrival-menu-pc')
  await all.evaluate(button=>{button.click();button.click()})
  await toggle('group').filter({hasText:'Видати товар'}).waitFor()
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
  await menu('group')
  await all.waitFor()
  await snap('arrival-menu-phone')
  await action('positions').click()
  await arrived('c',false).click()
  await arrived('c',true).waitFor()
  await arrived('d',false).waitFor()
  await confirm.waitFor()
  await snap('phone-arrival')
  await page.setViewportSize({width:1366,height:860})
  await snap('arrival')
  await page.setViewportSize({width:390,height:844})
  await toggle('group').click()
  await menu('group')
  await all.click()
  await toggle('group').filter({hasText:'Видати товар'}).waitFor()
  assert.deepEqual(await page.evaluate(()=>fixture.calls[1].group),['d'])
  await menu('pending')
  await action('ordered').click()
  await stage('pending').filter({hasText:/Чекаємо/}).waitFor()
  assert.deepEqual(await page.evaluate(()=>fixture.calls[2]),{line:'d',status:'ordered'})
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
  assert.deepEqual(await page.evaluate(()=>fixture.rows.find(o=>o.id==='rest').items.map(i=>[i.id,i.qty])),[['a',1],['d',1]])
  // Емуляція дотиків: розгортання на телефоні не повинно викликати клавіатуру сканера.
  await page.close()
  page=await openBrowser({viewport:{width:390,height:844},hasTouch:true,isMobile:true})
  await page.goto(base+'order-work-test?page')
  await toggle('main').waitFor()
  await checkList()
  await toggle('main').tap()
  const phoneConfirm=page.locator('[data-inline-issue-confirm]')
  await phoneConfirm.filter({hasText:'220,00'}).waitFor()
  await checkPanel('main',['a','b','c','d'])
  assert.equal(await page.locator('[data-picking-scan]:focus').count(),0)
  await snap('touch-open')
  for(const id of ['a','b']){
    await page.locator('[data-picking-toggle="'+id+'"]').tap()
    await waitPicked(id)
  }
  await phoneConfirm.filter({hasText:'800,00'}).waitFor()
  await phoneConfirm.scrollIntoViewIfNeeded()
  await snap('touch-partial')
  await phoneConfirm.tap()
  await page.locator('[data-work-receipt]').filter({hasText:'№226'}).waitFor()
  const touchIssues=await page.evaluate(()=>fixture.calls.filter(c=>c.action==='issue'))
  assert.equal(touchIssues.length,1)
  assert.equal(touchIssues[0].amount,80000)
  assert.deepEqual(touchIssues[0].lines,[{id:'a',qty:2},{id:'b',qty:1},{id:'c',qty:1}])
  await stage('rest').filter({hasText:'Чекаємо'}).waitFor()
  await row('main').waitFor({state:'detached'})
  await snap('touch-issued')
  await page.locator('[data-order-list-scroll]').evaluate(el=>{el.scrollTop=0})
  await snap('touch-rest')
  await stage('rest').tap()
  await action('positions').waitFor()
  await snap('touch-arrival')
  await action('positions').tap()
  await page.locator('[data-picking-arrival="d"][aria-checked="false"]').waitFor()
  assert.equal(await phoneConfirm.count(),0)
  assert.equal(await page.evaluate(()=>fixture.calls.length),3)
  await page.setViewportSize({width:320,height:700})
  await snap('touch-waiting-320')
  assert.deepEqual(errors,[])
  console.log('OK single orders page + card, right-hand status + handover, keyboard, called/no_answer, 7 widths, one open row, scan + manual, double click payment, partial 3 of 4, advance, card, debt, remainder, pickup cell, old till, stale version, row position, arrival by order + by line, correction')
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
