// Real inventory screen, synthetic data and no external connections.
/* global fixture */
import process from 'node:process'
import { createSmokeCache } from './ui-smoke-cache.mjs'
import assert from 'node:assert/strict'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createRequire } from 'node:module'
import { chromium } from 'playwright'
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../../..')
const require=createRequire(path.join(root,'apps/web/package.json'))
const {createServer,transformWithEsbuild}=await import(pathToFileURL(require.resolve('vite')).href)
const {default:tailwindcss}=await import(pathToFileURL(require.resolve('@tailwindcss/vite')).href)
const mocks={
  '@/features/products/ProductFormPage':`import {useEffect,useState} from 'react'
    export function ProductEditor({onBusyChange}){
      const [value,setValue]=useState('')
      useEffect(()=>onBusyChange(Boolean(value)),[value,onBusyChange])
      return <input aria-label="Модель" value={value} onChange={e=>setValue(e.target.value)}/>
    }`,
  '@/features/inventory/inventoryApi':'export const inventoryApi=window.fixture.api',
  '@/features/admin/adminApi':'export const adminApi={getSettings:async()=>({data:{quick_percents:[]}}),listCategories:async()=>({data:[]}),listUsers:async()=>{throw Error("Офлайн")}}',
  '@/features/admin/pricingApi':'export const pricingApi={}',
  '@/features/products/productApi':'export const productApi={search:async(value,limit)=>{if(fixture.searchError)throw Error("Пошук недоступний");return {data:limit===200&&fixture.fullResults||fixture.searchResults||[]}}}',
  '@/features/labels/LabelDesigner':'export const loadProductLabelSettings=()=>({});export const confirmLabelPrices=()=>true;export const printLabels=()=>{throw Error("Unexpected print")}',
  '@/components/LiveCameraButton':'export function LiveCameraButton(){return null}',
  '@/lib/audioService':'export const playErrorTone=()=>{};export const playSuccessBeep=()=>{};export const initAudio=()=>{}',
  '@/stores/authStore':'export const useAuthStore=(s=v=>v)=>s({session:{user:{id:"owner",app_metadata:{role:"owner"}}}})',
  '@/components/Layout':'export function Layout({children,title,actions}){return <div className="flex h-screen overflow-hidden"><aside className="hidden w-60 shrink-0 md:block"/><div className="flex min-w-0 flex-1 flex-col"><h1>{title}{actions}</h1><main id="test-scroll" className="min-h-0 min-w-0 flex-1 overflow-auto p-4">{children}</main></div></div>}',
  '@/components/ui/Toast':'export const toast={error:m=>fixture.errors.push(m),warning:m=>fixture.warnings.push(m),success:m=>fixture.messages.push(m)};export function ToastContainer(){return null}',
}
const entry=`import React from 'react';import {createRoot} from 'react-dom/client';import {MemoryRouter,Routes,Route} from 'react-router-dom';import InventoryPage from '/src/features/inventory/InventoryPage.tsx';import ActiveSession from '/src/features/inventory/ActiveSession.tsx';import '/src/index.css';createRoot(document.getElementById('root')).render(<MemoryRouter initialEntries={[location.search?'/inventory':'/inventory/test']}><Routes><Route path="/inventory" element={<InventoryPage/>}/><Route path='/inventory/:id' element={<ActiveSession/>}/></Routes></MemoryRouter>);`
const bootstrap=`window.forsageDesktop={};window.fixture={errors:[],warnings:[],messages:[],writes:[],productWrites:[],complete:0};
fixture.item=JSON.parse(sessionStorage.getItem('db-item')||'null')||{id:'item',product_id:'p',counted_stock:46,expected_stock:12,edit_revision:'r1',price_checked:true,observed_retail_price:null,updated_at:'2026-09-23T12:00:00Z',product:{id:'p',sku:'CIRCLE',name:'Тестовий круг',barcode:'2000177521924',unit:'шт',retail_price:1500,purchase_price:1000}};
fixture.revision=()=>JSON.stringify([fixture.removed,fixture.item]);fixture.scans=[];fixture.finds=[];
fixture.extraItems=Array.from({length:Number(sessionStorage.getItem('viewport-count')||0)},(_,i)=>({...structuredClone(fixture.item),id:'extra-'+i,product_id:'extra-p-'+i,product:{...fixture.item.product,id:'extra-p-'+i,name:'Довга ревізія товар '+i}}));
fixture.list=[];fixture.starts=0;fixture.creates=0;
fixture.api={
listSessions:async()=>({data:structuredClone(fixture.list),pagination:{total:fixture.list.length,total_pages:1}}),
createSession:async body=>{fixture.creates++;fixture.list.unshift({...body,id:'test',status:'draft'});return {data:fixture.list[0]}},
startSession:async()=>{if(++fixture.starts===1)throw Error('Тестова відмова запуску')},
prepareScan:(_,input)=>input,pendingScans:()=>[],getSession:async()=>({data:{id:'test',name:'Тест',status:'in_progress',edit_revision:fixture.revision(),items:fixture.removed?[]:[structuredClone(fixture.item),...fixture.extraItems],price_issues:[],my_entries:[],summary:{total_products:1+fixture.extraItems.length,counted_products:fixture.removed?0:1+fixture.extraItems.length,matching_products:0,discrepancy_products:1,price_checked_products:1,price_mismatch_products:0,participants:1,total_expected_units:12,total_counted_units:fixture.item.counted_stock}}}),
findProduct:async(id,body)=>{fixture.finds.push(body);return {data:structuredClone(fixture.item.product)}},scan:async(id,body)=>{fixture.scans.push(body);fixture.item.counted_stock++;return {data:{item:structuredClone(fixture.item)}}},
setItemQty:async(id,itemId,qty,opts)=>{fixture.writes.push({qty,revision:opts.expectedRevision});if(fixture.hold)await new Promise(r=>fixture.release=r);if(fixture.fail)throw Error('Тестова відмова запису');if(opts.expectedRevision!==fixture.item.edit_revision)throw Error('DOCUMENT_CONFLICT: Позиція змінилася');fixture.item.counted_stock=qty;fixture.item.edit_revision='r'+(Number(fixture.item.edit_revision.slice(1))+1);sessionStorage.setItem('db-item',JSON.stringify(fixture.item));return {data:structuredClone(fixture.item)}},
updateProducts:async(id,edits)=>{fixture.productWrites.push(structuredClone(edits));if(fixture.productHold)await new Promise(r=>fixture.releaseProduct=r);if(fixture.productFail)throw Error('Тестова відмова запису товару');for(const edit of edits){for(const key of Object.keys(edit.base))if(fixture.item.product[key]!==edit.base[key]&&fixture.item.product[key]!==edit.values[key])throw Error('DOCUMENT_CONFLICT: Товар змінився');Object.assign(fixture.item.product,edit.values)}sessionStorage.setItem('db-item',JSON.stringify(fixture.item));return [structuredClone(fixture.item.product)]},
removeItem:async(id,itemId,opts)=>{if(opts.expectedRevision!==fixture.item.edit_revision)throw Error('DOCUMENT_CONFLICT: Позиція змінилася');fixture.removed=true;return {data:{ok:true}}},
complete:async(id,opts)=>{if(opts.expectedRevision!==fixture.revision())throw Error('DOCUMENT_CONFLICT: Ревізія змінилася');fixture.complete++;return {data:{items_updated:1}}}};`
const server=await createServer({cacheDir:createSmokeCache(),configFile:false,root:path.join(root,'apps/web'),logLevel:'error',esbuild:{jsx:'automatic'},resolve:{alias:{'@':path.join(root,'apps/web/src')}},server:{host:'127.0.0.1',port:0,watch:null,hmr:false},plugins:[tailwindcss(),{
  name:'inventory-fixture',enforce:'pre',resolveId(id){if(id==='virtual:inventory-revision.tsx'||Object.hasOwn(mocks,id))return '\0'+id},
  async load(id){if(id==='\0virtual:inventory-revision.tsx')return transformWithEsbuild(entry,'fixture.tsx',{loader:'tsx',jsx:'automatic'});let source=id.startsWith('\0')?mocks[id.slice(1)]:undefined;for(const [name,mock] of Object.entries(mocks))if(id.replaceAll('\\','/').replace(/\.tsx?$/,'').endsWith('/src/'+name.slice(2)))source=mock;if(source)return transformWithEsbuild(source,'mock.tsx',{loader:'tsx',jsx:'automatic'})},
  configureServer(server){server.middlewares.use('/inventory-revision-test',async(_req,res)=>{res.setHeader('content-type','text/html; charset=utf-8');res.end(await server.transformIndexHtml('/inventory-revision-test','<html><body><div id="root"></div><script>'+bootstrap+'</script><script type="module" src="/@id/__x00__virtual:inventory-revision.tsx"></script></body></html>'))})},
}]})
let browser
try{
  await server.listen();browser=await chromium.launch({headless:true})
  const page=await browser.newPage({viewport:{width:1280,height:900}}),errors=[],blocked=[],base=server.resolvedUrls.local[0]
  const photo=async name=>{
    if(process.env.LEARN_SHOTS)await page.screenshot({path:path.join(process.env.LEARN_SHOTS,name+'.png'),animations:'disabled'})
  }
  page.on('pageerror',e=>{errors.push(e.message);console.error(e.message)});page.on('dialog',d=>d.accept())
  await page.route('**/*',route=>new URL(route.request().url()).origin===new URL(base).origin?route.continue():(blocked.push(route.request().url()),route.abort()))
  await page.goto(base+'inventory-revision-test?list')
  await page.getByRole('button',{name:'Нова ревізія'}).click()
  const title=page.getByLabel('Назва ревізії *')
  await title.fill('Полиця А3')
  await page.getByLabel('Дата ревізії *').fill('2026-12-08')
  await page.evaluate(()=>window.dispatchEvent(new Event('forsage:desktop-sync-completed')))
  assert.equal(await title.inputValue(),'Полиця А3')
  assert.equal(await page.getByLabel('Відповідальний менеджер *').inputValue(),'owner')
  await page.getByRole('button',{name:'Створити',exact:true}).click()
  const resume=page.getByRole('button',{name:'Почати',exact:true})
  await resume.waitFor()
  await resume.click()
  await page.getByRole('textbox',{name:'Знайти товар'}).waitFor()
  assert.deepEqual(await page.evaluate(()=>[fixture.creates,fixture.starts,fixture.list[0].name]),[1,2,'Полиця А3'])
  console.log('PASS: offline current worker, manual title survives refresh, failed start resumes the original draft')
  await page.goto(base+'inventory-revision-test')
  const search=page.getByRole('textbox',{name:'Знайти товар'})
  await search.waitFor()
  await page.evaluate(()=>{fixture.searchError=true})
  await search.fill('помилка')
  await page.getByText(/Пошук недоступний/).waitFor()
  assert.equal(await page.getByText(/Створити товар тут/).count(),0)
  await page.evaluate(()=>{fixture.searchError=false;fixture.searchResults=[fixture.item.product];fixture.fullResults=[fixture.item.product,{...fixture.item.product,id:'duplicate',barcode:'999'}]})
  await search.fill('CIRCLE')
  await page.locator('[data-inventory-results] button').first().waitFor()
  await search.press('Enter')
  await page.waitForFunction(()=>fixture.warnings.length>0)
  assert.equal(await page.evaluate(()=>fixture.scans.length),0,'A duplicate outside the hint list must not be counted')
  await page.evaluate(()=>{delete fixture.fullResults})
  await page.evaluate(()=>{fixture.searchResults=[fixture.item.product,{...fixture.item.product,id:'other',sku:'OTHER',barcode:'2000000000002',name:'Інший круг'}]})
  await search.fill('WX WA9428');await page.waitForTimeout(350);await search.press('Enter');await page.waitForTimeout(100)
  assert.equal(await page.evaluate(()=>fixture.scans.length),0,'Text search must not increment the first fuzzy result')
  assert.equal(await page.evaluate(()=>fixture.finds.length),0,'Text query must not fall through to a code write')
  await search.fill('2000177521924');await page.waitForTimeout(350)
  await search.dispatchEvent('keydown',{key:'Enter',code:'Enter',isComposing:true})
  assert.equal(await page.evaluate(()=>fixture.scans.length),0)
  await search.press('Enter');await page.waitForFunction(()=>fixture.scans.length===1)
  assert.equal(await page.evaluate(()=>fixture.item.counted_stock),47,'Exact barcode stays one-step')
  await search.fill('круг');await page.waitForTimeout(350);await search.press('ArrowDown')
  assert.equal(await page.locator(':focus').getAttribute('type'),'button')
  await page.locator(':focus').press('Enter');await page.waitForFunction(()=>fixture.scans.length===2)
  assert.equal(await page.evaluate(()=>fixture.complete),0)
  const finish=page.getByRole('button',{name:'Завершити та застосувати залишки',exact:true})
  await page.setViewportSize({width:390,height:844})
  await page.evaluate(()=>document.activeElement?.blur())
  await page.keyboard.press('F7')
  await page.keyboard.type('2000177521924')
  await page.keyboard.press('Enter')
  await page.waitForFunction(()=>fixture.scans.length===3)
  await page.evaluate(()=>document.activeElement?.blur())
  await page.evaluate(()=>window.dispatchEvent(new CustomEvent('forsage:camera-scan',{detail:{code:'2000177521924'}})))
  await page.waitForFunction(()=>fixture.scans.length===4)
  assert.equal(await page.evaluate(()=>fixture.item.counted_stock),50,'HID and camera add exactly one each without needing focus')
  await page.setViewportSize({width:1280,height:900})
  await finish.click()
  await page.getByRole('dialog').getByText(/12 → 50/).waitFor()
  await page.evaluate(()=>window.dispatchEvent(new CustomEvent('forsage:camera-scan',{detail:{code:'2000177521924'}})))
  assert.equal(await page.evaluate(()=>fixture.scans.length),4,'No scan during review')
  await page.getByRole('button',{name:'Так, завершити',exact:true}).click()
  await page.waitForFunction(()=>fixture.complete===1)
  console.log('PASS: failed search never suggests a duplicate, truncated hints do not count, fresh post-scan revision confirmed on first attempt')
  await page.evaluate(()=>{localStorage.clear();sessionStorage.clear();sessionStorage.setItem('viewport-count','35')});await page.reload()
  console.log('PASS: inventory ambiguous text does not count; exact code and explicit keyboard selection count once; IME is inert')
  const complete=page.getByRole('button',{name:'Завершити та застосувати залишки',exact:true})
  await complete.waitFor()
  for(const zoom of [1,1.25,1.5]){
    await page.setViewportSize({width:Math.floor(1366/zoom),height:Math.floor(768/zoom)})
    for(const fraction of [0,0.5,1]){
      await page.evaluate(f=>{const pane=document.getElementById('test-scroll');pane.scrollTop=(pane.scrollHeight-pane.clientHeight)*f},fraction)
      const box=await complete.boundingBox()
      assert.ok(box&&box.y>=0&&box.y+box.height<=768/zoom,`Inventory completion visible at ${zoom*100}% scroll ${fraction}`)
      assert.equal(await complete.evaluate(button=>{const r=button.getBoundingClientRect();return button.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))}),true)
    }
    const last=page.getByRole('spinbutton',{name:'Фактична кількість'}).last()
    await last.scrollIntoViewIfNeeded()
    assert.equal(await last.evaluate(input=>{const r=input.getBoundingClientRect();return document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)===input}),true,'Inventory footer does not hide the last counted row')
    await complete.click()
    const confirm=page.getByRole('button',{name:'Так, завершити',exact:true})
    const confirmBox=await confirm.boundingBox()
    assert.ok(confirmBox&&confirmBox.y>=0&&confirmBox.y+confirmBox.height<=768/zoom,'Reviewed completion fits short zoomed viewport')
    await page.getByRole('button',{name:'Ні',exact:true}).click()
    assert.equal(await page.evaluate(()=>fixture.complete),0)
  }
  await page.setViewportSize({width:1280,height:900})
  await page.evaluate(()=>{localStorage.clear();sessionStorage.clear();sessionStorage.setItem('viewport-count','151')});await page.reload()
  await page.locator('[data-inventory-full-card] > button').first().click()
  const pinned=page.getByLabel('Модель')
  await pinned.fill('Чернетка на іншій сторінці')
  await page.getByText(/Збережіть або скасуйте зміни в картці/).waitFor()
  await page.getByRole('button',{name:'Далі →'}).click()
  await page.getByText('151–152 із 152').waitFor()
  assert.equal(await pinned.inputValue(),'Чернетка на іншій сторінці')
  assert.equal(await complete.count(),0)
  await pinned.clear()
  await pinned.waitFor({state:'detached'})
  await complete.waitFor()
  await page.evaluate(()=>{localStorage.clear();sessionStorage.clear()});await page.reload()
  console.log('PASS: existing inventory completion reachable at 1366×768 and 125/150%, still explicit confirmation')
  const input=page.getByRole('spinbutton',{name:'Фактична кількість'})
  await input.waitFor()
  const edit=page.locator('[data-inventory-edit]')
  const full=page.getByRole('button',{name:/Уся картка товару/})
  assert.equal(await page.locator('.inv-row input:not([type=checkbox])').count(),1,'Only the count is editable during counting')
  assert.match(await page.locator('.inv-row').innerText(),/CIRCLE/)
  assert.equal(await page.locator('.inv-prices strong').count(),2)
  await photo('inventory-count')
  await full.click()
  const model=page.getByLabel('Модель')
  await model.fill('Тест')
  await page.getByText(/Збережіть або скасуйте зміни в картці/).waitFor()
  assert.equal(await full.isDisabled(),true)
  assert.equal(await page.getByRole('button',{name:/Додані товари/}).isDisabled(),true)
  assert.equal(await complete.count(),0)
  await page.getByRole('button',{name:/Звірити правки · 1/}).click()
  await page.waitForFunction(()=>document.activeElement?.dataset.inventoryReview==='card')
  assert.equal(await model.inputValue(),'Тест')
  await model.clear()
  assert.equal(await model.inputValue(),'')
  await full.click()
  await input.fill('98')
  await page.evaluate(()=>{fixture.item.counted_stock=56;fixture.item.edit_revision='r2';sessionStorage.setItem('db-item',JSON.stringify(fixture.item))})
  await input.blur();await page.getByRole('button',{name:'Зберегти 98'}).waitFor()
  assert.equal(await input.inputValue(),'98')
  assert.equal(await page.evaluate(()=>fixture.item.counted_stock),56)
  await page.waitForFunction(()=>JSON.parse(localStorage.getItem('forsage:inventory:test:active-draft:v1'))?.rowQuantityDrafts?.item?.value==='98')
  await page.reload();await input.waitFor()
  assert.equal(await input.inputValue(),'98')
  const review=page.getByRole('button',{name:/Звірити правки · 1/})
  await review.waitFor()
  assert.equal(await complete.count(),0)
  await page.getByRole('button',{name:/Додані товари/}).click()
  await review.click()
  const conflict=page.locator('[data-inventory-review="conflict"]')
  await page.waitForFunction(()=>document.activeElement?.dataset.inventoryReview==='conflict')
  assert.match(await conflict.innerText(),/У базі\s+56 шт\s+Ваш підрахунок/)
  assert.equal(await conflict.getByRole('button',{name:'Залишити 56'}).count(),1)
  await input.focus();await input.blur()
  assert.equal(await page.evaluate(()=>fixture.writes.length),0,'No automatic overwrite on a conflicting blur')
  for (const width of [1280,390,320]) {
    await page.setViewportSize({width,height:width===1280?900:844})
    await review.click()
    await page.waitForFunction(()=>document.activeElement?.dataset.inventoryReview==='conflict')
    const save=page.getByRole('button',{name:'Зберегти 98'})
    const touch=await save.boundingBox()
    assert.ok(touch && touch.height>=44 && touch.x>=0 && touch.x+touch.width<=width)
    assert.ok(await save.evaluate(el=>{const b=el.getBoundingClientRect();return el===document.elementFromPoint(b.x+b.width/2,b.y+b.height/2)}))
    await photo('conflict-'+width)
  }
  await page.setViewportSize({width:1280,height:900})
  assert.equal(await page.evaluate(()=>fixture.complete),0)
  assert.equal(await page.getByRole('dialog').count(),0,'Failed drafts block review until fixed')
  await page.getByRole('button',{name:'Зберегти 98'}).click()
  await page.waitForFunction(()=>fixture.item.counted_stock===98)
  assert.equal(await input.inputValue(),'98')
  assert.deepEqual(await page.evaluate(()=>fixture.writes),[{qty:98,revision:'r2'}])
  await page.waitForFunction(()=>!JSON.parse(localStorage.getItem('forsage:inventory:test:active-draft:v1'))?.rowQuantityDrafts?.item)
  // While a save is pending, a second blur cannot enqueue another absolute write.
  await page.evaluate(()=>fixture.hold=true);await input.fill('100');await input.blur()
  await page.waitForFunction(()=>typeof fixture.release==='function')
  assert.equal(await input.isDisabled(),true)
  await page.evaluate(()=>{fixture.hold=false;fixture.release()})
  await page.waitForFunction(()=>fixture.item.counted_stock===100)
  assert.equal(await input.inputValue(),'100')
  assert.equal(await page.evaluate(()=>fixture.writes.length),2)
  // Failure keeps the value, explicit discard accepts DB quantity and unblocks completion.
  await page.evaluate(()=>fixture.fail=true);await input.fill('101');await input.blur()
  await page.getByRole('button',{name:'Повторити',exact:true}).waitFor()
  assert.equal(await input.inputValue(),'101')
  await page.getByRole('button',{name:'Взяти з бази',exact:true}).click()
  assert.equal(await input.inputValue(),'100')
  // Product fields preserve the original baseline, not a later background value.
  const retail=page.getByRole('spinbutton',{name:'Ціна продажу',exact:true})
  const name=page.getByRole('textbox',{name:'Назва товару',exact:true})
  assert.equal(await retail.count(),0)
  await edit.click()
  await retail.waitFor()
  await photo('inventory-edit')
  await retail.fill('25.00')
  await page.evaluate(()=>{fixture.item.product.retail_price=1800;sessionStorage.setItem('db-item',JSON.stringify(fixture.item))})
  await retail.blur();await page.getByRole('button',{name:'Звірив — зберегти моє'}).waitFor()
  assert.match(await conflict.innerText(),/У базі 18\.00\s+Ваше значення 25\.00/)
  assert.equal(await retail.inputValue(),'25.00')
  assert.equal(await page.evaluate(()=>fixture.item.product.retail_price),1800)
  await page.waitForFunction(()=>JSON.parse(localStorage.getItem('forsage:inventory:test:active-draft:v1'))?.rowProductDrafts?.item?.retail_price?.base===1500)
  await page.reload();await retail.waitFor()
  assert.equal(await retail.inputValue(),'25.00')
  assert.equal(await edit.isDisabled(),true)
  assert.equal(await full.isDisabled(),true)
  await page.getByRole('button',{name:'Звірив — зберегти моє'}).click()
  await page.waitForFunction(()=>fixture.item.product.retail_price===2500)
  await page.waitForFunction(()=>!JSON.parse(localStorage.getItem('forsage:inventory:test:active-draft:v1'))?.rowProductDrafts?.item)
  // Failed name save stays visible; discard has no database write.
  await page.evaluate(()=>fixture.productFail=true)
  await name.fill('Незбережена назва');await name.blur()
  await page.getByRole('button',{name:'Повторити',exact:true}).waitFor()
  assert.equal(await name.inputValue(),'Незбережена назва')
  await page.getByRole('button',{name:'Взяти з бази',exact:true}).click()
  assert.equal(await name.inputValue(),'Тестовий круг')
  // A pending product edit cannot send a duplicate write.
  await page.evaluate(()=>{fixture.productFail=false;fixture.productHold=true})
  const sku=page.getByRole('textbox',{name:'Артикул',exact:true})
  await sku.fill('CIRCLE-NEW');await sku.blur()
  await page.waitForFunction(()=>typeof fixture.releaseProduct==='function')
  assert.equal(await sku.isDisabled(),true)
  await page.evaluate(()=>{fixture.productHold=false;fixture.releaseProduct()})
  await page.waitForFunction(()=>fixture.item.product.sku==='CIRCLE-NEW')
  assert.equal(await page.evaluate(()=>fixture.productWrites.filter(edits=>edits[0].values.sku).length),1)
  // Removing a stale row must not erase newer counts or a failed field draft.
  await page.evaluate(()=>fixture.productFail=true);await name.fill('Введене до видалення');await name.blur()
  await page.getByRole('button',{name:'Повторити',exact:true}).waitFor()
  await page.evaluate(()=>fixture.item.edit_revision='changed-after-view')
  await page.getByRole('button',{name:'Прибрати',exact:true}).click()
  await page.waitForFunction(()=>fixture.errors.some(m=>m.includes('Позиція змінилася')))
  assert.equal(await name.inputValue(),'Введене до видалення')
  // A row removed elsewhere leaves an accessible draft, with explicit discard.
  await page.evaluate(()=>fixture.removed=true)
  await page.getByRole('button',{name:'Повторити',exact:true}).click()
  await page.getByRole('button',{name:'Відкинути правки прибраного рядка',exact:true}).waitFor()
  await review.click()
  await page.waitForFunction(()=>document.activeElement?.id==='inventory-orphan-item')
  assert.equal(await page.getByText('Назва: Введене до видалення',{exact:true}).count(),1)
  await page.getByRole('button',{name:'Відкинути правки прибраного рядка',exact:true}).click()
  await page.waitForFunction(()=>!JSON.parse(localStorage.getItem('forsage:inventory:test:active-draft:v1'))?.rowProductDrafts?.item)
  await finish.click()
  await page.waitForFunction(()=>fixture.errors.some(m=>m.includes('порожню ревізію')))
  assert.equal(await page.evaluate(()=>fixture.complete),0,'Cannot complete an empty count')
  await page.evaluate(()=>{fixture.removed=false})
  // Completion must use exactly the version shown when confirmation opened.
  await page.getByRole('button',{name:'Завершити та застосувати залишки',exact:true}).click()
  await page.getByRole('button',{name:'Так, завершити',exact:true}).waitFor()
  await page.evaluate(()=>fixture.item.counted_stock=101)
  await page.getByRole('button',{name:'Так, завершити',exact:true}).click()
  await page.waitForFunction(()=>fixture.errors.some(m=>m.includes('Ревізія змінилася')))
  assert.equal(await page.evaluate(()=>fixture.complete),0)
  await page.getByRole('button',{name:'Так, завершити',exact:true}).waitFor({state:'hidden'})
  await page.getByRole('button',{name:'Завершити та застосувати залишки',exact:true}).click()
  await page.getByRole('button',{name:'Так, завершити',exact:true}).click()
  await page.waitForFunction(()=>fixture.complete===1)
  assert.deepEqual(errors,[]);assert.deepEqual(blocked,[])
  console.log('PASS: inventory count/product drafts survive conflicts and reload; pending edits locked; stale deletion rejected; orphan drafts visible; completion requires reviewed snapshot; explicit discard does not write')
}finally{await browser?.close();await server.close()}
