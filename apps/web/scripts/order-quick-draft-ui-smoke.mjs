// Real pages, router and orderApi. Each browser context has a private in-memory till.
/* global fixture */
import assert from 'node:assert/strict'
import path from 'node:path'
import process from 'node:process'
import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { chromium } from 'playwright'
import { createSmokeCache } from './ui-smoke-cache.mjs'

const web=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..')
const require=createRequire(path.join(web,'package.json'))
const {createServer,transformWithEsbuild}=await import(pathToFileURL(require.resolve('vite')).href)
const {default:tailwindcss}=await import(pathToFileURL(require.resolve('@tailwindcss/vite')).href)
const shots=process.env.QUICK_DRAFT_SHOTS
const mocks={
  '@/features/products/productApi':'export const productApi=fixture.products; export function requestDesktopSync(){}',
  '@/features/customers/customerApi':'export const customerApi=fixture.customers',
  '@/features/customers/customerVehiclesApi':'export const customerVehiclesApi={list:async()=>({data:[]})}',
  '@/features/suppliers/supplierApi':'export const supplierApi={list:async()=>({data:[]})}',
  '@/features/admin/adminApi':'export const adminApi={getSettings:async()=>({data:{quick_percents:[]}})}',
  '@/features/admin/pricingApi':'export const pricingApi={autoRetail:async()=>({data:{price:32000}})}',
  '@/lib/api':'export const api=fixture.api',
  '@/lib/vehicleOcr':'export const recognizeVehicleImage=()=>{throw Error("Unexpected OCR")}',
  '@/lib/staffRights':'export function useStaffRights(){return {orders:true,purchase_prices:true}}',
  '@/stores/authStore':'export const useAuthStore=Object.assign(select=>select?select(fixture.auth):fixture.auth,{getState:()=>fixture.auth})',
  '@/components/ui/Toast':'export const toast={error:m=>fixture.errors.push(m),warning:m=>fixture.warnings.push(m),success:m=>fixture.messages.push(m),info(){}};export function ToastContainer(){return null}',
  '@/lib/auth':'export const signOut=async()=>{throw Error("Unexpected logout")}',
  '@/features/site/siteGateway':'export const useSiteUnseenCount=()=>0',
  '@/features/site/siteAccess':'export const useSiteSection=()=>({allowed:false})',
  '@/components/BuildBadge':'export function BuildBadge(){return null}',
  '@/components/DataFreshness':'export function DataFreshness(){return null}',
}
const entry=`
import React from 'react'
import {createRoot} from 'react-dom/client'
import {MemoryRouter,Routes,Route,useLocation} from 'react-router-dom'
import {setRemoteBridgeSlot} from '/src/lib/remoteDesktop/slot.ts'
import Orders from '/src/features/orders/OrdersPage.tsx'
import View from '/src/features/orders/OrdersViewPage.tsx'
import Form from '/src/features/orders/OrderFormPage.tsx'
import QuickDraft from '/src/features/quotes/QuickDraftPage.tsx'
import '/src/index.css'
if(fixture.remote)setRemoteBridgeSlot(fixture.pc)
function Location(){const loc=useLocation();return <output hidden data-route={loc.pathname+loc.search}/>}
createRoot(document.getElementById('root')).render(<MemoryRouter initialEntries={[fixture.start]}>
  <Location/><Routes>
    <Route path="/orders" element={fixture.readOnly?<View/>:<Orders/>}/>
    <Route path="/quotes/new" element={<QuickDraft/>}/>
    <Route path="/quotes/:id" element={<QuickDraft/>}/>
    <Route path="/orders/new" element={<Form/>}/>
    <Route path="/orders/:id/edit" element={<Form/>}/>
    <Route path="/orders/:id" element={fixture.readOnly?<View/>:<p data-saved-order>Збережено</p>}/>
  </Routes>
</MemoryRouter>)
`
function installFixture({remote,start,reopened}) {
  const customer={id:'client',full_name:'СТО «Приклад»',phone:'0000000000',debt_balance:0}
  const products=[
    {id:'oil',name:'Фільтр оливи KNECHT OC90',sku:'OC90',retail_price:32000,purchase_price:21000},
    {id:'ball',name:'Шарова опора TRW JBJ123',sku:'JBJ123',retail_price:62000,purchase_price:41000},
  ].map(p=>({...p,qty_available:5,qty_on_hand:5,is_active:true,unit:'шт'}))
  const today=new Date().toISOString()
  const rows=[{id:'existing',order_number:111,status:'ordered',source:'walk_in',customer_id:customer.id,customer,
    updated_at:today,created_at:today,total_amount:28000,total_paid:0,prepayment:0,discount_amount:0,
    items:[{id:'b',name:'Свічка запалювання',qty:2,sell_price:14000,buy_price:9000,sku:'K20TT',product_id:'plug',
      source_type:'supplier',item_type:'product',item_status:'ordered'}]}]
  if(reopened)rows.unshift(reopened)
  const writes=[],attempts=[],reads=[],customersCreated=[],activations=[]
  const answers=new Map()
  const pc={
    staff:{myRights:async()=>({orders:true,purchase_prices:true,order_picking:true})},
    orders:{
      count:async()=>0,
      list:async filters=>{
        reads.push(filters)
        return structuredClone(rows.filter(o=>!filters.status || filters.status.split(',').includes(o.status))
          .slice(filters.offset,filters.offset+filters.limit))
      },
      get:async id=>structuredClone(rows.find(o=>o.id===id)),
      save:async(body,id)=>{
        attempts.push({id:id??null,body:structuredClone(body)})
        if(fixture.failOnce){fixture.failOnce=false;throw Error('Тимчасово немає зв’язку з касою')}
        if(body.operation_id && answers.has(body.operation_id))return structuredClone(answers.get(body.operation_id))
        const previous=id?rows.find(o=>o.id===id):null
        if(id && (!previous || previous.updated_at!==body.expected_updated_at))throw Error('Замовлення змінилося')
        const key=id??'draft-'+(writes.length+1)
        const items=body.items.map((i,index)=>({order_id:key,item_type:'product',item_status:'pending',...i,id:i.id||'i'+index}))
        const row={created_at:today,total_paid:0,discount_amount:0,prepayment:0,status:'lead',order_number:112,
          ...previous,...body,id:key,items,customer:body.customer_id===customer.id?customer:null,
          total_amount:items.reduce((sum,i)=>sum+i.qty*i.sell_price,0),updated_at:new Date(Date.parse(today)+writes.length).toISOString()}
        if(previous)rows.splice(rows.indexOf(previous),1,row)
        else rows.unshift(row)
        writes.push({id:id??null,body:structuredClone(body)})
        if(body.operation_id)answers.set(body.operation_id,row)
        return structuredClone(row)
      },
      getSaveResult:async op=>structuredClone(answers.get(op)??null),
      updateStatus:async(id,status)=>{activations.push({id,status});rows.find(o=>o.id===id).status=status},
    },
  }
  if(start==='/orders?copy'){
    const row={...rows[0],customer_id:null,customer:null,items:[],total_amount:0,status:'lead',
      vehicle_info:{vin:'TEST00112',draft_contact:{name:'Ігор',phone:'0001234567'},draft_list:['Шарова','Наконечник']}}
    window.fixture={readOnly:true,remote:false,start,writes:[],auth:{offlineMode:false,session:{user:{id:'test',app_metadata:{role:'manager',tenant_id:'sample'}}}},
      api:{get:async p=>{reads.push(p);return {data:p.includes('/payments')||p.includes('/waiting')?[]:p.includes('/existing')?row:[row]}}},reads,errors:[],warnings:[],messages:[]}
    return
  }
  if(!remote)window.forsageDesktop=pc
  window.fixture={remote,start,pc,rows,reads,writes,attempts,customersCreated,activations,today,
    auth:{offlineMode:false,session:{user:{id:'manager-test',app_metadata:{role:'manager',tenant_id:'sample'}}}},
    errors:[],warnings:[],messages:[],
    customers:{
      list:async params=>({data:params?.search && !customer.full_name.includes(params.search) && params.search!==customer.phone?[]:[customer]}),
      get:async()=>({data:customer}),
      quickCreate:async(phone,name)=>{customersCreated.push({phone,name});throw Error('Unexpected customer creation')},
    },
    products:{
      search:async q=>({data:products.filter(p=>p.sku.includes(q.toUpperCase()) || p.name.toLowerCase().includes(q.toLowerCase()))}),
      get:async id=>({data:products.find(p=>p.id===id)}),
    },
    api:{get:async p=>({data:String(p).includes('/supplier-offers/crosses')?{query:'',pending:false,crosses:[]}:[]})},
  }
}

const server=await createServer({
  cacheDir:createSmokeCache(),configFile:false,root:web,logLevel:'error',
  optimizeDeps:{entries:[],noDiscovery:true,include:['react','react/jsx-runtime','react/jsx-dev-runtime','react-dom','react-dom/client',
    'react-router-dom','lucide-react','zustand','zustand/middleware','zustand/shallow']},
  esbuild:{jsx:'automatic'},resolve:{dedupe:['react','react-dom'],alias:{'@':path.join(web,'src')}},
  server:{host:'127.0.0.1',port:0,hmr:false,watch:null},
  plugins:[tailwindcss(),{
    name:'quick-draft-fixtures',enforce:'pre',
    resolveId(id){if(id==='virtual:quick-draft.tsx'||Object.hasOwn(mocks,id))return '\0'+id},
    async load(id){
      if(id==='\0virtual:quick-draft.tsx')return transformWithEsbuild(entry,'fixture.tsx',{loader:'tsx',jsx:'automatic'})
      let source=id.startsWith('\0')?mocks[id.slice(1)]:undefined
      for(const [name,mock] of Object.entries(mocks))if(id.replaceAll('\\','/').replace(/\.tsx?$/,'').endsWith('/src/'+name.slice(2)))source=mock
      if(source)return transformWithEsbuild(source,'mock.tsx',{loader:'tsx',jsx:'automatic'})
    },
    configureServer(vite){vite.middlewares.use('/quick-draft-test',async(_req,res)=>{
      res.setHeader('content-type','text/html; charset=utf-8')
      res.end(await vite.transformIndexHtml('/quick-draft-test','<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"></head><body><div id="root"></div><script type="module" src="/@id/__x00__virtual:quick-draft.tsx"></script></body></html>'))
    })},
  }],
})
let browser,page
const errors=[],blocked=[]
try{
  await server.listen()
  const base=server.resolvedUrls.local[0]
  browser=await chromium.launch({headless:true})
  const setup=async(width,start='/orders',reopened)=>{
    const mobile=width<600
    const tab=await browser.newPage({viewport:{width,height:mobile?844:880},isMobile:mobile,hasTouch:mobile})
    tab.setDefaultTimeout(process.env.CI?30000:10000)
    tab.on('pageerror',e=>{errors.push(e.message);console.error(e.message)})
    tab.on('dialog',d=>{errors.push(d.message());return d.dismiss()})
    await tab.route('**/*',r=>r.request().url().startsWith(base)?r.continue():(blocked.push(r.request().url()),r.abort()))
    await tab.addInitScript(installFixture,{remote:mobile,start,reopened})
    await tab.goto(base+'quick-draft-test',{timeout:45000})
    return tab
  }
  const snap=async name=>{
    await page.evaluate(()=>document.fonts.ready)
    if(shots)await page.screenshot({path:path.join(shots,name+'.png'),animations:'disabled'})
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth &&
      [...document.querySelectorAll('#app-main-scroll,[data-order-list-scroll]')].every(e=>e.scrollWidth<=e.clientWidth+1)),name+' overflow')
    const popup=page.locator('[data-draft-checklist]:visible')
    if(await popup.count())assert.ok(await popup.evaluate(el=>{
      const r=el.getBoundingClientRect()
      return r.left>=0 && r.right<=innerWidth+1 && r.bottom<=innerHeight+1 &&
        el.contains(document.elementFromPoint(r.x+r.width/2,r.bottom-5))
    }),name+' checklist clipped')
  }
  const parts=['Фільтр оливи','Фільтр повітряний','Свічки запалювання · 4 шт.','Уточнити розмір ременя']
  const steering=['Шарова опора','Рульовий наконечник','Згін рульової тяги']
  const vin='WDF63960513000001'
  const free={name:'Андрій',phone:'0000000000'}
  const checkContact=async (selector,name=free.name)=>{
    const container=page.locator(selector)
    await container.waitFor()
    const text=await container.innerText()
    for(const value of [name,free.phone,vin])assert.ok(text.includes(value),selector+' missing '+value)
    assert.ok(!text.includes('Гість'))
  }
  const field=key=>page.locator('[data-quick-draft-'+key+']')
  const simpleForm=async()=>{
    await field('lines').waitFor()
    for(const key of ['lines','name','phone','vin']){
      assert.equal(await field(key).count(),1)
      assert.ok(await field(key).isVisible())
      assert.equal(await field(key).getAttribute('required'),null)
    }
    assert.equal(await page.locator('#app-main-scroll input:visible, #app-main-scroll textarea:visible').count(),4)
    assert.equal(await page.locator('[data-quick-draft-add],[data-quick-draft-create],[data-quick-draft-note]').count(),0)
    const [lines,...contact]=await Promise.all(['lines','vin','name','phone'].map(key=>field(key).boundingBox()))
    assert.ok(contact.every(box=>box.y+box.height<=lines.y),'all contact fields above the parts list')
    assert.ok(contact.every(box=>contact[0].y<=box.y),'VIN first')
  }
  const openNew=async label=>{
    const create=page.locator('[data-quick-draft-new]')
    await create.waitFor()
    assert.equal(await create.count(),1)
    for(const item of [create,page.locator('[data-order-new]'),page.getByRole('button',{name:/з фото VIN/})]){
      assert.ok(await item.evaluate(el=>{
        const r=el.getBoundingClientRect()
        return r.width>0 && r.left>=0 && r.right<=innerWidth+1 && el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))
      }),label+' header action clipped')
    }
    await snap(label+'-orders')
    await create.click()
    await simpleForm()
    assert.equal(await page.locator('[data-route]').getAttribute('data-route'),'/quotes/new')
  }
  const savedDraft=async expected=>{
    const card=page.locator('[data-draft-card]')
    await card.waitFor()
    assert.equal(await card.count(),1)
    assert.match(await card.innerText(),/№112/)
    assert.equal(await page.locator('[data-order-status-tabs]').inputValue(),'drafts')
    assert.equal(await page.locator('[data-order-list-search]').count(),0)
    const data=await page.evaluate(()=>({writes:fixture.writes,customers:fixture.customersCreated,activations:fixture.activations}))
    assert.equal(data.writes.length,1)
    assert.deepEqual(data.customers,[])
    assert.deepEqual(data.activations,[])
    const [{id,body}]=data.writes
    assert.equal(id,null)
    assert.ok(body.operation_id)
    assert.equal(body.source,'mobile_draft')
    assert.equal(body.initial_status,undefined)
    assert.deepEqual(body.items,[])
    assert.deepEqual(body.vehicle_info.draft_list,expected)
    return body
  }
  const resume=async(writes=1)=>{
    const button=page.locator('[data-draft-continue]')
    assert.equal(await button.count(),1)
    assert.match(await button.innerText(),/До замовлення/)
    await button.click()
    await page.getByLabel('Пошук товару',{exact:true}).waitFor()
    assert.equal(await page.locator('[data-route]').getAttribute('data-route'),'/orders/draft-1/edit')
    assert.equal(await page.evaluate(()=>fixture.writes.length),writes)
  }
  const addStock=async(sku,mobile,label)=>{
    const search=page.getByLabel('Пошук товару',{exact:true})
    await search.fill(sku)
    const pick=page.locator('[data-order-search-table] button:visible').filter({hasText:sku}).first()
    await pick.waitFor()
    if(label)await snap(label+'-search')
    if(mobile)await pick.tap()
    else await search.press('Enter')
    await page.waitForFunction(code=>[...document.querySelectorAll('[data-order-line-name]')].some(i=>i.value.includes(code)),sku)
  }
  // A blank quick draft creates no person, fake order line, reservation or payment.
  page=await setup(320)
  await openNew('narrow')
  await snap('narrow-empty')
  await page.locator('[data-quick-draft-save]').evaluate(button=>{button.click();button.click()})
  const empty=await savedDraft([])
  assert.equal(empty.customer_id,null)
  assert.equal(empty.comment??null,null)
  assert.equal(empty.vehicle_info.draft_contact,undefined)
  assert.ok(!empty.vehicle_info.vin)
  await snap('narrow-card')
  await resume()
  assert.equal(await page.locator('[data-draft-checklist]:visible').count(),0)
  await snap('narrow-form')
  assert.deepEqual(await page.evaluate(()=>fixture.errors),[])
  await page.close()

  // A name, phone or VIN alone is enough. Even an exact phone match is only a suggestion.
  for(const [key,value] of [['name',free.name],['phone',free.phone],['vin',vin]]){
    page=await setup(390,'/quotes/new')
    await simpleForm()
    await field(key).fill(value)
    if(key==='phone')await field('pick').first().waitFor()
    await field('lines').focus()
    await snap('only-'+key)
    await field('save').tap()
    const row=await savedDraft([])
    assert.equal(row.customer_id,null)
    assert.equal(row.vehicle_info.vin,key==='vin'?vin:undefined)
    assert.deepEqual(row.vehicle_info.draft_contact,key==='vin'?undefined:{[key]:value})
    // Previously saved comments are no longer editable here, but must survive a change to the list.
    if(key==='phone')await page.evaluate(()=>{fixture.rows[0].comment='Передзвонити о 16:00'})
    await page.getByRole('button',{name:'Редагувати список'}).click()
    await simpleForm()
    for(const k of ['name','phone','vin'])assert.equal(await field(k).inputValue(),k===key?value:'')
    if(key==='phone'){
      await field('name').fill(free.name)
      await field('vin').fill(vin)
      await field('lines').fill(steering.join('\n'))
      await field('lines').blur()
      await snap('phone-free')
      await field('save').tap()
      await page.locator('[data-draft-card]').waitFor()
      const changed=await page.evaluate(()=>fixture.writes[1])
      assert.equal(changed.id,'draft-1')
      assert.equal(changed.body.customer_id,null)
      assert.equal(changed.body.comment,'Передзвонити о 16:00')
      assert.deepEqual(changed.body.vehicle_info.draft_contact,free)
      assert.deepEqual(await page.evaluate(()=>fixture.customersCreated),[])
      await snap('phone-free-card')
      await resume(2)
      await checkContact('[data-order-phone-header]')
      await snap('phone-free-closed')
      await page.locator('[data-draft-collapse]').tap()
      const list=page.locator('[data-draft-checklist]')
      await list.waitFor()
      const text=await list.innerText()
      for(const value of [free.name,free.phone,vin,...steering])assert.ok(text.includes(value))
      await snap('phone-free-list')
      await page.locator('[data-draft-collapse]').tap()
      await addStock('JBJ123',true)
      await page.getByRole('button',{name:'Далі',exact:true}).tap()
      await checkContact('[data-order-contact-summary]')
      await snap('phone-free-summary')
      await page.locator('[data-order-form-submit]').tap()
      await page.locator('[data-saved-order]').waitFor()
      const order=await page.evaluate(()=>fixture.rows.find(o=>o.id==='draft-1'))
      assert.equal(order.status,'new')
      assert.equal(order.customer_id,null)
      assert.equal(order.comment,'Передзвонити о 16:00')
      assert.deepEqual(order.vehicle_info.draft_contact,free)
      assert.deepEqual(order.vehicle_info.draft_list,steering)
      assert.equal(order.vehicle_info.vin,vin)
      assert.equal(order.vehicle_info.make,'Mercedes-Benz')
      assert.equal(order.vehicle_info.model,'Vito')
      assert.deepEqual(await page.evaluate(()=>fixture.customersCreated),[])
      assert.deepEqual(await page.evaluate(()=>fixture.errors),[])
      await page.close()
      page=await setup(1366,'/orders/draft-1/edit',order)
      await checkContact('[data-order-form-header]')
      assert.equal(await page.locator('[data-draft-collapse]').count(),0)
      await snap('pc-reopened')
      await page.locator('[data-order-form-customer] button[aria-label="Змінити клієнта"]').click()
      await page.getByRole('button',{name:'Створити нового клієнта'}).click()
      assert.equal(await page.getByPlaceholder('Вардан...').inputValue(),free.name)
      assert.equal(await page.getByPlaceholder('0973829369').inputValue(),free.phone)
      assert.deepEqual(await page.evaluate(()=>fixture.customersCreated),[])
      assert.equal(await page.evaluate(()=>fixture.writes.length),0)
    }
    assert.deepEqual(await page.evaluate(()=>fixture.errors),[])
    await page.close()
  }

  // Enter inserts a line. Reopening the pencil edits the existing note, never a second order.
  page=await setup(375)
  await openNew('edit')
  const lines=page.locator('[data-quick-draft-lines]')
  await lines.fill(parts[0])
  await lines.press('Enter')
  await lines.pressSequentially('OC90')
  assert.equal(await lines.inputValue(),parts[0]+'\nOC90')
  assert.equal(await page.evaluate(()=>fixture.attempts.length),0)
  await lines.press('Control+Enter')
  await savedDraft([parts[0],'OC90'])
  await page.getByRole('button',{name:'Редагувати список'}).click()
  await lines.waitFor()
  assert.equal(await lines.inputValue(),parts[0]+'\nOC90')
  const many=Array.from({length:22},(_,i)=>parts[i%parts.length]+' · '+(i+1))
  many[7]='Наконечник кермової тяги'
  await lines.fill(many.join('\n'))
  await page.locator('[data-quick-draft-save]').tap()
  await page.locator('[data-draft-card]').waitFor()
  assert.equal(await page.locator('[data-draft-card]').count(),1)
  const edited=await page.evaluate(()=>fixture.writes[1])
  assert.equal(edited.id,'draft-1')
  assert.equal(edited.body.expected_updated_at,await page.evaluate(()=>fixture.today))
  assert.deepEqual(edited.body.vehicle_info.draft_list,many)
  const findDraft=page.getByLabel('Пошук чернеток')
  await findDraft.fill('наконечник')
  const matching=page.locator('[data-draft-match]')
  await matching.waitFor()
  assert.match(await matching.innerText(),/8\.\s*Наконечник кермової тяги/)
  await snap('phone-draft-match')
  await findDraft.fill('')
  await matching.waitFor({state:'detached'})
  assert.ok(!(await page.locator('[data-quick-draft-card]').innerText()).includes('Наконечник'))
  await resume(2)
  const hint=page.locator('[data-draft-collapse]'),panel=page.locator('[data-draft-checklist]')
  await hint.tap()
  await panel.getByRole('checkbox').last().check()
  const scroll=await panel.evaluate(el=>el.scrollTop)
  assert.ok(scroll>0)
  await panel.getByRole('button',{name:'Згорнути чернетку'}).tap()
  await hint.tap()
  assert.equal(await panel.evaluate(el=>el.scrollTop),scroll)
  assert.ok(await panel.getByRole('checkbox').last().isChecked())
  await snap('phone-long')
  await page.getByRole('button',{name:'Меню',exact:true}).tap()
  await panel.waitFor({state:'hidden'})
  await page.getByRole('button',{name:'Закрити меню'}).tap()
  await hint.tap()
  assert.ok(await panel.getByRole('checkbox').last().isChecked())
  await page.close()

  // The general list and the draft filter point to the same document. No automatic activation.
  page=await setup(1024)
  await openNew('tablet')
  const customer=field('name')
  await customer.fill('СТО «Приклад»')
  await field('pick').first().click()
  assert.equal(await field('phone').inputValue(),free.phone)
  assert.equal(await page.evaluate(()=>fixture.attempts.length),0)
  const entryLines=page.locator('[data-quick-draft-lines]')
  await entryLines.fill(parts.join('\n'))
  await entryLines.press('Control+Enter')
  const chosen=await savedDraft(parts)
  assert.equal(chosen.customer_id,'client')
  await page.locator('[data-order-status-tabs]').selectOption('all')
  const ready=page.locator('[data-work-row="draft-1"]')
  await ready.waitFor()
  assert.equal(await ready.count(),1)
  assert.ok((await ready.innerText()).includes(parts[0]))
  const add=ready.getByRole('button',{name:'Дозамовлення',exact:true})
  await add.waitFor()
  await snap('tablet-all')
  await add.click()
  await page.locator('[data-draft-collapse]').click()
  await page.locator('[data-draft-checklist]').waitFor()
  await snap('tablet-checklist')
  assert.equal(await page.locator('[data-route]').getAttribute('data-route'),'/orders/draft-1/edit')
  assert.equal(await page.evaluate(()=>fixture.writes.length),1)
  assert.deepEqual(await page.evaluate(()=>fixture.activations),[])
  await page.close()

  for(const [label,width] of [['pc',1366],['phone',390]]){
    const mobile=width===390
    const listItems=mobile?parts:steering
    const sku=mobile?'OC90':'JBJ123'
    page=await setup(width)
    await openNew(label)
    const input=page.locator('[data-quick-draft-lines]')
    const save=page.locator('[data-quick-draft-save]')
    await field('vin').fill(vin.toLowerCase())
    if(!mobile)await field('name').fill(free.name)
    await field('phone').fill(free.phone)
    if(mobile)await field('pick').first().tap()
    await input.fill(listItems.join('\n'))
    await input.blur()
    await snap(label+'-entry')
    if(!mobile){
      const raw='  '+listItems[0]+'  \n\n'+listItems.slice(1).join('\n')+'\n'
      await input.fill(raw)
      await page.evaluate(()=>{fixture.failOnce=true})
      await input.press('Control+Enter')
      await page.locator('[data-quick-draft-error]').waitFor()
      assert.equal(await input.inputValue(),raw)
      assert.equal(await page.evaluate(()=>fixture.writes.length),0)
      await snap('pc-retry')
    }
    if(mobile) await save.tap()
    else await save.evaluate(button=>{button.click();button.click()})
    const body=await savedDraft(listItems)
    assert.equal(body.customer_id,mobile?'client':null)
    const originalDraft=await page.evaluate(()=>fixture.rows[0])
    assert.equal(body.vehicle_info.vin,vin)
    if(!mobile)assert.deepEqual(body.vehicle_info.draft_contact,free)
    assert.equal(body.comment??null,null)
    assert.equal(await page.evaluate(()=>fixture.attempts.length),mobile?1:2)
    if(!mobile)assert.equal(await page.evaluate(()=>fixture.attempts[0].body.operation_id),body.operation_id,'retry id')
    await snap(label+'-card')
    await resume()
    const collapse=page.locator('[data-draft-collapse]')
    const list=page.locator('[data-draft-checklist]')
    const checks=list.getByRole('checkbox')
    const names=()=>page.locator('[data-order-line-name]').evaluateAll(nodes=>nodes.map(i=>i.value).filter(Boolean))
    await collapse.waitFor()
    assert.equal(await collapse.count(),1)
    assert.equal(await collapse.getAttribute('aria-expanded'),'false')
    assert.ok(!await list.isVisible())
    assert.deepEqual(await names(),[])
    const heading=mobile?'[data-order-phone-header]':'[data-order-form-header]'
    await checkContact(heading,mobile?'СТО «Приклад»':free.name)
    assert.match(await page.locator(heading).innerText(),/Mercedes-Benz Vito/)
    await snap(label+'-collapsed')
    await collapse.click()
    await list.waitFor()
    assert.equal(await collapse.getAttribute('aria-expanded'),'true')
    const text=await list.innerText()
    assert.ok(text.includes(vin))
    assert.ok(text.includes(mobile?'СТО «Приклад»':free.name))
    assert.ok(text.includes(free.phone))
    assert.equal(await checks.count(),listItems.length)
    for(const part of listItems)assert.ok((await list.innerText()).includes(part))
    await checks.first().check()
    assert.ok((await collapse.innerText()).includes('1/'+listItems.length))
    await snap(label+'-checklist')
    await collapse.click()
    await list.waitFor({state:'hidden'})
    await collapse.click()
    assert.ok(await checks.first().isChecked())
    await page.keyboard.press('Escape')
    await list.waitFor({state:'hidden'})
    assert.equal(await collapse.evaluate(el=>el===document.activeElement),true)
    await collapse.click()
    await page.locator('[data-app-title]').click()
    await list.waitFor({state:'hidden'})
    assert.deepEqual(await names(),[])
    assert.equal(await page.evaluate(()=>fixture.writes.length),1)

    // A catalogue selection must become a real line. The other handwritten lines stay reminders.
    await addStock(sku,mobile,label)
    const selected=await names()
    assert.equal(selected.length,1)
    await collapse.click()
    assert.ok(await checks.first().isChecked())
    await snap(label+'-picked')
    await collapse.click()
    assert.deepEqual(await names(),selected)
    if(mobile){
      await page.getByRole('button',{name:'Далі',exact:true}).click()
      await checkContact('[data-order-contact-summary]','СТО «Приклад»')
    }
    else{
      await page.getByRole('button',{name:'Новий рядок'}).click()
      const manual=page.locator('[data-order-line]').last()
      await manual.locator('[data-order-line-name]').fill(listItems[1])
      await manual.getByLabel('Кількість',{exact:true}).fill('2')
      await manual.locator('[data-order-line-buy]').fill('330')
      await manual.getByLabel(/^Продаж, грн/).fill('480')
      await collapse.click()
      await checks.nth(1).check()
      await snap('pc-manual')
      await collapse.click()
    }
    const finish=mobile?page.locator('[data-order-form-submit]'):page.getByRole('button',{name:'Зберегти зміни',exact:true})
    await finish.evaluate(button=>{button.click();button.click()})
    await page.locator('[data-saved-order]').waitFor()
    const result=await page.evaluate(()=>({writes:fixture.writes,errors:fixture.errors,activations:fixture.activations,
      created:fixture.customersCreated,keys:fixture.rows.map(o=>o.id)}))
    assert.equal(result.writes.length,2)
    assert.deepEqual(result.keys,['draft-1','existing'])
    assert.deepEqual(result.errors,[])
    assert.deepEqual(result.created,[])
    const update=result.writes[1]
    assert.equal(update.id,'draft-1')
    assert.equal(update.body.expected_updated_at,await page.evaluate(()=>fixture.today))
    assert.equal(update.body.customer_id,body.customer_id)
    assert.equal(update.body.comment??null,body.comment??null)
    assert.equal(update.body.items.length,mobile?1:2)
    assert.equal(update.body.items[0].product_id,mobile?'oil':'ball')
    assert.equal(update.body.items[0].sell_price,mobile?32000:62000)
    if(mobile){
      assert.equal(update.body.vehicle_info.vin,vin)
      assert.deepEqual(update.body.vehicle_info.draft_list,listItems)
      assert.equal(update.body.vehicle_info.draft_checked,undefined)
      assert.deepEqual(result.activations,[{id:'draft-1',status:'new'}])
      await page.close()
      page=await setup(1366,'/orders/draft-1/edit',originalDraft)
      await checkContact('[data-order-form-header]','СТО «Приклад»')
      await page.getByRole('button',{name:'Змінити авто'}).click()
      await page.getByRole('button',{name:'Додати авто',exact:true}).click()
      assert.equal(await page.getByPlaceholder('KNEDE241260000300').inputValue(),vin)
      await page.getByRole('button',{name:'Скасувати',exact:true}).click()
      assert.equal(await page.evaluate(()=>fixture.writes.length),0)
    }else{
      assert.deepEqual(update.body.vehicle_info.draft_list,listItems)
      assert.deepEqual(update.body.vehicle_info.draft_checked,[0,1])
      assert.deepEqual(update.body.vehicle_info.draft_contact,free)
      assert.equal(update.body.vehicle_info.vin,vin)
      assert.equal(update.body.items[1].name,listItems[1])
      assert.equal(update.body.items[1].qty,2)
      assert.equal(update.body.items[1].sell_price,48000)
      assert.deepEqual(result.activations,[])
    }
    await page.close()
  }
  page=await setup(390,'/orders?copy')
  const copy=page.getByRole('button').filter({hasText:'Шарова'})
  await copy.waitFor()
  assert.match(await copy.innerText(),/Ігор[\s\S]*0001234567[\s\S]*TEST00112/)
  await copy.click()
  await page.getByText('Наконечник',{exact:true}).waitFor()
  assert.equal(await page.locator('a[href="tel:0001234567"]').count(),1)
  assert.equal(await page.evaluate(()=>fixture.writes.length),0)
  assert.ok(await page.evaluate(()=>fixture.reads.includes('/api/v1/customer-orders/existing')))
  await page.close()
  assert.deepEqual(errors,[])
  assert.deepEqual(blocked,[])
  console.log('PASS quick drafts 320/375/390/1024/1366, blank, name-only, phone-only, VIN-only, free or linked contact, Enter and Ctrl+Enter, edit, retry, one id, all/drafts, menu, checklist state, search, manual, save and activate, no external traffic')
}catch(e){
  if(page){
    console.log(await page.evaluate(()=>({route:document.querySelector('[data-route]')?.dataset.route,
      errors:fixture.errors,warnings:fixture.warnings,content:document.body.innerText.slice(0,700)})).catch(()=>{}))
    if(shots)await page.screenshot({path:path.join(shots,'debug.png')}).catch(()=>{})
  }
  throw e
}finally{
  await browser?.close()
  await server.close()
}
