// 25.11.2026, фото власника з iPhone (Налаштування → «API-ключі»): верхня панель вкладок частково перекривала
// сторінку при прокручуванні; склади займали багато місця; не видно, чи йде завантаження складу.
// 06.12.2026, слово власника («чого ці налаштування лежать у сайті?.. зроби нормальні налаштування серйозного рівня»):
// розділи — списком з описом (на ПК колонкою зліва, на телефоні — список → розділ зі стрілкою назад), ключі постачальників —
// у розділі «Постачальники»; додано Еліт. Справжня оболонка (Layout), справжній список розділів і картка постачальників зі
// штучними даними. Перевіряє: список і розділ на ПК поруч, на телефоні по черзі; постачальники й склади згорнуті; кружечки є.
// Жодних живих даних і мережі.
import { createSmokeCache } from './ui-smoke-cache.mjs'
import process from 'node:process'
import assert from 'node:assert/strict'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createRequire } from 'node:module'
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')
const require = createRequire(path.join(root, 'apps/web/package.json'))
const { createServer, transformWithEsbuild } = await import(pathToFileURL(require.resolve('vite')).href)
const { chromium, webkit } = await import('playwright')
const { default: tailwindcss } = await import(pathToFileURL(require.resolve('@tailwindcss/vite')).href)
const shot = process.argv.find(arg => arg.startsWith('--screenshot='))?.slice('--screenshot='.length) ?? (process.env.LEARN_SHOTS && path.join(process.env.LEARN_SHOTS,'settings'))

const warehouses = Array.from({ length: 14 }, (_, i) => ({ id: 'w' + i, code: 'W' + i, name: ['Житомир 1', 'Запоріжжя 1', 'Київ 1', 'Київ 2', 'Львів 1', 'Одеса 1', 'Дніпро 1'][i % 7] + (i >= 7 ? ' (2)' : ''), city: null, days_to_ship: i === 0 ? 1 : null, is_active: i !== 3 }))
const connections = [
  { id: 'c1', provider: 'omega', name: 'Омега', key_hint: '…ab12', enabled: true, syncing: true, sync_page: 21, last_full_sync_at: null, last_error: null, total_offers: 80000, offers: 79075, linked: 370,
    crosses_done: 1200, crosses_total: 30000, details_done: 900, photos_have: 4803, descriptions: 0, warehouses,
    progress: { overall: { fraction: 0.09, eta_ms: 16 * 86400000, loading: true, next_at: null }, photos: { fraction: 0.05, eta_ms: null, loading: true, next_at: null, note: 'разом із кросами, повільніше' }, price: { fraction: 0.25, eta_ms: 3 * 3600000 + 20 * 60000, loading: true, next_at: null },
      crosses: { fraction: 0.015, eta_ms: 16 * 86400000, loading: true, next_at: null }, details: { fraction: 0.011, eta_ms: 13 * 86400000, loading: true, next_at: null } } },
]
const modules = {
  '@/stores/authStore': `import{create}from'zustand';export const useAuthStore=create(()=>({loading:false,offlineMode:false,session:{user:{id:'u',app_metadata:{role:'owner',tenant_id:'t'}}}}));`,
  '@/lib/auth': `export async function signOut(){}`,
  '@/lib/api': `const rows=${JSON.stringify(connections)};export const api={get:async(url)=>({data:url.includes('supplier-api')?rows:{}}),post:async()=>({data:rows}),put:async()=>({data:rows}),delete:async()=>({data:rows})};export const isWebReadOnlyRequest=()=>false;`,
  '@/lib/desktopBridge': `
    const saved={mode:'client',hubAddress:'shop.example.test',accessKey:'synthetic-access',port:3210,connected:false,lastError:'Звʼязок перервано'};
    window.stats={checks:0,writes:[],snapshots:0}
    const lan={getStatus:async()=>saved,update:async payload=>{window.stats.writes.push(payload);return {...saved,...payload,connected:true}},
      test:location.search.includes('old')?undefined:async()=>{window.stats.checks++;return {...saved,connected:true,lastError:null}}}
    const bridge={lan,catalog:{listStaff:async()=>[]}}
    export const isDesktopRuntime=()=>false;export const desktopBridge=()=>location.search?bridge:null;`,
  '@/features/settings/PhoneWifiCard': 'export function PhoneWifiCard(){return null}',
  '@/components/SyncHealthModal': 'export function SyncHealthModal(){throw Error("Unexpected dialog")}',
  '@/lib/desktopSyncApi': 'export async function getDesktopSyncStatus(){window.stats.snapshots++;return {stuck:1,last_error:"mock-only"}}',
  '@/hooks/useDesktopSyncHealth': 'export function useDesktopSyncHealth(enabled){if(enabled)throw Error("Unexpected polling");return {status:null}}',
  '@/features/inventory/pickingApi': `export const PICKING_STATUSES=[];export const inPickingQueue=()=>false;`,
  '@/components/ui/Toast': `export const toast={error(){},success(){},warning(){}};export function ToastContainer(){return null}`,
  '@/components/DataFreshness': `export function DataFreshness(){return null}`,
  '@/components/BuildBadge': `export function BuildBadge(){return null}`,
  '@/features/site/siteGateway': `export function useSiteUnseenCount(){return 0}`,
  '@/features/site/siteAccess': `export function useSiteSection(){return{allowed:false,owner:false}}`,
}
const entry = `
import React from 'react';import{createRoot}from'react-dom/client';import{MemoryRouter}from'react-router-dom';
import{Layout}from'/src/components/Layout.tsx';import'/src/index.css';
import{SettingsTabsProvider,SettingsSection,visibleSettingsTabs}from'/src/features/settings/SettingsTabs.tsx';
import{SettingsNav,SettingsBody}from'/src/features/settings/SettingsNav.tsx';
import{SupplierApiCard}from'/src/features/settings/SupplierApiCard.tsx';
import{LanSettingsCard}from'/src/features/settings/LanSettingsCard.tsx'
import{ServerCopyStatusCard}from'/src/features/settings/ServerCopyStatusCard.tsx'
localStorage.setItem('forsage.settings.tab',location.search?'pc':'suppliers');
const tabs=visibleSettingsTabs({owner:true,desktop:Boolean(location.search)});
function Page(){return <Layout title="Налаштування магазину"><SettingsTabsProvider allowed={tabs.map(tab=>tab.id)}>
  <div className="lg:flex lg:items-start lg:gap-6"><SettingsNav tabs={tabs}/><SettingsBody tabs={tabs}>
  <SettingsSection tab="suppliers" title="Постачальники з API"><SupplierApiCard/></SettingsSection>
  <SettingsSection tab="shop" title="Основна інформація"><div className="rounded-xl bg-white p-4" data-shop-block>Магазин</div></SettingsSection>
  {location.search&&<>
    <SettingsSection tab="pc" title="Локальна мережа ПК менеджера"><LanSettingsCard/></SettingsSection>
    <SettingsSection tab="copies" title="Копія на сервері синхронізація відправка"><ServerCopyStatusCard/></SettingsSection>
  </>}
  <div style={{height:1500,order:999}} data-filler/></SettingsBody></div></SettingsTabsProvider></Layout>}
createRoot(document.getElementById('root')).render(<MemoryRouter initialEntries={['/settings']}><Page/></MemoryRouter>);
`
const server = await createServer({
  cacheDir: createSmokeCache(), configFile: false, root: path.join(root, 'apps/web'), logLevel: 'error',
  esbuild: { jsx: 'automatic' }, resolve: { alias: { '@': path.join(root, 'apps/web/src') } },
  server: { host: '127.0.0.1', port: 0 }, plugins: [tailwindcss(), {
    name: 'settings-api-fixture', enforce: 'pre',
    resolveId(id) { if (id === 'virtual:settings-api.tsx' || id in modules) return '\0' + id },
    async load(id) {
      if (id === '\0virtual:settings-api.tsx') return transformWithEsbuild(entry, 'fixture.tsx', { loader: 'tsx', jsx: 'automatic' })
      const normalized = id.replaceAll('\\', '/')
      for (const [key, source] of Object.entries(modules)) {
        if (id === '\0' + key || normalized.endsWith('/src/' + key.slice(2) + '.ts') || normalized.endsWith('/src/' + key.slice(2) + '.tsx')) return source
      }
    },
    configureServer(vite) { vite.middlewares.use('/settings-api-test', async (_req, res) => {
      res.setHeader('content-type', 'text/html; charset=utf-8')
      res.end(await vite.transformIndexHtml('/settings-api-test', '<html><head><meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover"></head><body><div id="root"></div><script type="module" src="/@id/__x00__virtual:settings-api.tsx"></script></body></html>'))
    }) },
  }],
})
const SIZES = [{ name: 'iphone', width: 390, height: 844 }, { name: 'pc', width: 1366, height: 768 }]
const results = []
try {
  await server.listen()
  const base = server.resolvedUrls.local[0]
  for (const [engine, launcher] of [['chromium', chromium], ['webkit', webkit]]) {
    let browser
    try { browser = await launcher.launch({ headless: true }) } catch { results.push(`${engine}: не встановлено, пропущено`); continue }
    try {
      for (const size of SIZES) {
        const label = `${engine} ${size.name}`
        const phone = size.name === 'iphone'
        const page = await browser.newPage({ viewport: { width: size.width, height: size.height }, hasTouch: phone, isMobile: engine === 'chromium' && phone })
        const errors = []; page.on('pageerror', error => errors.push(String(error))); page.on('console', msg => { if (msg.type() === 'error') errors.push(msg.text()) })
        await page.route('**/*',route=>new URL(route.request().url()).origin===new URL(base).origin?route.continue():route.abort())
        await page.goto(base + 'settings-api-test')
        const nav = page.locator('[data-settings-nav]')
        const body = page.locator('[data-settings-body]')
        await nav.waitFor({ state: 'attached', timeout: 20_000 }).catch(async error => { throw new Error(label + ': ' + errors.join(' | ') + ' :: ' + (await page.locator('body').innerText()).slice(0, 400), { cause: error }) })
        // У браузері немає розділів головного ПК («Копії й безпека», «Цей компʼютер»); «Постачальники» — у власника.
        const items = await page.locator('[data-settings-nav-item]').evaluateAll(nodes => nodes.map(node => node.dataset.settingsNavItem))
        assert.deepEqual(items, ['shop', 'prices', 'till', 'suppliers', 'site', 'telegram', 'ai'], label)
        // Назви короткі, подробиці доступні в підказці.
        assert.equal(await page.locator('[data-settings-nav-item="suppliers"]').innerText(), 'Постачальники', label)
        assert.match(await page.locator('[data-settings-nav-item="suppliers"]').getAttribute('title'), /Омега, GPL, Автотехнікс, Еліт/, label)
        if (phone) {
          // Телефон: спершу список розділів, розділ відкривається натиском, назад — «Усі налаштування».
          assert.ok(await nav.isVisible(), label + ': список розділів')
          assert.ok(!(await body.isVisible()), label + ': розділ до натиску не показується')
          await page.locator('[data-settings-nav-item="suppliers"]').click()
          assert.ok(await body.isVisible(), label + ': розділ відкрився')
          assert.ok(!(await nav.isVisible()), label + ': список сховався')
          assert.ok(await page.getByRole('button', { name: 'Усі налаштування' }).isVisible(), label + ': стрілка назад')
        } else {
          // ПК: список колонкою зліва, розділ справа, стрілки назад немає.
          assert.ok(await nav.isVisible() && await body.isVisible(), label + ': список і розділ разом')
          const [navBox, bodyBox] = [await nav.boundingBox(), await body.boundingBox()]
          assert.ok(navBox.x + navBox.width <= bodyBox.x, `${label}: список не зліва ${JSON.stringify({ navBox, bodyBox })}`)
          assert.ok(!(await page.getByRole('button', { name: 'Усі налаштування' }).isVisible()), label + ': стрілка назад на ПК зайва')
          assert.equal(await page.locator('[data-settings-nav-item="suppliers"]').getAttribute('aria-selected'), 'true', label)
        }
        assert.equal((await page.locator('[data-settings-heading] h2').innerText()).trim(), 'Постачальники', label)
        await page.locator('[data-supplier-warehouses]').waitFor({ state: 'attached', timeout: 20_000 })
        if (shot && engine === 'chromium') await page.screenshot({ path: `${shot}-${size.name}-top.png` })
        // Заголовок розділу — над першим блоком, без порожнини між ними.
        const heading = await page.locator('[data-settings-heading]').boundingBox()
        const firstFold = await page.locator('details[data-supplier-fold]').first().boundingBox()
        assert.ok(firstFold.y - (heading.y + heading.height) < 80, `${label}: порожнина між заголовком і першим блоком ${JSON.stringify({ heading, firstFold })}`)
        // Один блок на постачальника; склади — усередині нього. Непідключені (GPL, Автотехнікс, Еліт) відкриті.
        assert.equal(await page.locator('details[data-supplier-fold]').count(), 4, label + ': Омега, GPL, Автотехнікс, Еліт')
        for (const open of ['gpl', 'autotechnics', 'elit']) {
          assert.equal(await page.locator(`details[data-supplier-fold="${open}"]`).evaluate(node => node.open), true, `${label}: ${open} без підключення — відкритий`)
        }
        assert.equal(await page.locator('details[data-supplier-fold="Омега"]').evaluate(node => node.open), false, label + ': налаштована Омега згорнута')
        // У заголовку — загальний стан усіх завантажень (кроси ще вантажаться — отже, не «завантажено»).
        assert.match(await page.locator('details[data-supplier-fold="Омега"] summary').innerText(), /9 %.*лишилось ≈ 16 дн/s, label)
        await page.locator('details[data-supplier-fold="Омега"] summary').click()
        // 26.11.2026 (власник): чотири плитки — товари, фото, кроси, опис; без «налiпленого» тексту.
        const tiles = await page.locator('details[data-supplier-fold="Омега"] [data-supplier-tile]').evaluateAll(nodes => nodes.map(node => node.dataset.supplierTile + ':' + node.innerText.replace(/\s+/g, ' ')))
        assert.deepEqual(tiles.map(tile => tile.split(':')[0]), ['goods', 'photos', 'crosses', 'details'], label)
        assert.match(tiles[0], /79 075/, label)
        assert.match(tiles[1], /4 803/, label)
        assert.match(tiles[2], /1 200.*вантажиться · 1 %/, label)
        const rows = await page.locator('details[data-supplier-fold="Омега"] [data-supplier-tile]').evaluateAll(nodes => new Set(nodes.map(node => Math.round(node.getBoundingClientRect().top))).size)
        assert.ok(rows <= 2, `${label}: плитки в ${rows} ряди`)
        assert.ok(await page.locator('details[data-supplier-fold="Омега"] [data-supplier-warehouses]').isVisible(), label + ': склади — усередині блоку Омеги')
        assert.equal(await page.locator('[data-supplier-warehouses] li [data-load-ring]').count(), 0, label + ': кружечок біля складу прибрано')
        // Нічого не вилазить за правий край екрана.
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
        assert.ok(overflow <= 1, `${label}: сторінка ширша за екран на ${overflow}px`)
        if (shot && engine === 'chromium') await page.screenshot({ path: `${shot}-${size.name}-suppliers.png` })
        // Інший розділ: на телефоні — назад до списку, на ПК — одразу в списку зліва.
        if (phone) {
          await page.getByRole('button', { name: 'Усі налаштування' }).click()
          assert.ok(await nav.isVisible(), label + ': назад до списку')
          if (shot && engine === 'chromium') await page.screenshot({ path: `${shot}-${size.name}-list.png` })
        }
        await page.locator('[data-settings-nav-item="shop"]').click()
        assert.ok(await page.locator('[data-shop-block]').isVisible(), label + ': розділ «Магазин»')
        assert.equal(await page.locator('details[data-supplier-fold]').evaluateAll(nodes => nodes.filter(node => node.offsetParent !== null).length), 0, label + ': постачальники сховались')
        if(!phone){
          await page.goto(base+'settings-api-test?desktop')
          await page.getByText('Звʼязок перервано',{exact:true}).waitFor()
          const address=page.getByLabel('Адреса головного ПК',{exact:true})
          assert.equal(await address.isVisible(),false)
          if(shot&&engine==='chromium')await page.screenshot({path:shot+'-connection.png'})
          const test=page.getByRole('button',{name:'Перевірити збережений звʼязок'})
          await test.click()
          await page.getByText('Підключено до головного ПК',{exact:true}).waitFor()
          assert.deepEqual(await page.evaluate(()=>window.stats),{checks:1,writes:[],snapshots:0})
          await page.locator('[data-lan-details] summary').click()
          await address.fill('new.example.test')
          assert.equal(await test.count(),0)
          assert.equal(await page.evaluate(()=>window.stats.writes.length),0)
          await page.getByRole('button',{name:'Зберегти мережу'}).click()
          assert.deepEqual(await page.evaluate(()=>window.stats.writes.map(item=>item.hubAddress)),['new.example.test'])
          await page.locator('[data-settings-nav-item="copies"]').click()
          await page.getByText(/Помилка синхронізації/).waitFor()
          assert.equal(await page.evaluate(()=>window.stats.snapshots),1)
          assert.equal(await page.getByRole('dialog').count(),0)
          await page.goto(base+'settings-api-test?old')
          await page.getByText(/перевірка без збереження недоступна/).waitFor()
          assert.equal(await test.count(),0)
          assert.equal(await page.evaluate(()=>window.stats.writes.length),0)
        }
        assert.deepEqual(errors, [], label)
        results.push(`${label}: OK`)
        await page.close()
      }
    } finally { await browser.close() }
  }
  console.log(results.join('\n'))
  console.log('PASS settings: sections list (PC column, phone list → section → back), suppliers incl. Elit folded, four tiles')
} finally {
  await server.close()
}
