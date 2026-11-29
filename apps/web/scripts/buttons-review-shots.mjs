// 29.11.2026 (власник: «пройди ще сам скриншотами, повиноси й упорядкуй кнопки — вони всі мають бути на своїх місцях»).
// Знімки ВСІХ основних екранів програми на ПК (1440) і телефоні (390) — справжні екрани з apps/web, але «каса» підмінена
// вигаданими даними (fixtures/buttons-review-bridge.mjs): без робочої бази, без входу, без мережі (усі запити назовні
// перехоплено й відхилено). Разом зі знімками рахує об'єктивні вади: сторінка їде вбік, кнопки впритик (< 4 px між сусідами),
// замалі для пальця на телефоні (< 32 px), однакові написи кнопок на одному екрані.
//   node apps/web/scripts/buttons-review-shots.mjs <тека для знімків> [фільтр назв екранів]
import { createSmokeCache } from './ui-smoke-cache.mjs'
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createRequire } from 'node:module'
import { bridgeInit, SCREENS } from './fixtures/buttons-review-bridge.mjs'
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')
const require = createRequire(path.join(root, 'apps/web/package.json'))
const { createServer, transformWithEsbuild } = await import(pathToFileURL(require.resolve('vite')).href)
const { chromium } = await import('playwright')
const { default: tailwindcss } = await import(pathToFileURL(require.resolve('@tailwindcss/vite')).href)
const shots = path.resolve(process.argv[2] ?? path.join(root, 'tmp/buttons-review-shots'))
const only = process.argv[3] && process.argv[3] !== '*' ? new RegExp(process.argv[3]) : null
const onlyDevice = process.argv[4] ?? null
mkdirSync(shots, { recursive: true })

const modules = {
  '@/stores/authStore': `import{create}from'zustand';const session={access_token:'x',user:{id:'u-owner',email:'owner@example.test',user_metadata:{full_name:'Власник'},app_metadata:{role:'owner',tenant_id:'00000000-0000-0000-0000-000000000001'}}};
    export const useAuthStore=create(()=>({loading:false,offlineMode:true,session,setSession(){},setOfflineSession(){},setLoading(){}}));`,
  '@/lib/supabase': `const deep=()=>new Proxy(function(){},{get:(t,k)=>k==='then'?undefined:k==='data'?{subscription:{unsubscribe(){}},session:null}:deep(),apply:()=>deep()});
    export const isSupabaseConfigured=false;export const supabase=deep();`,
}
const entry = `
import React from 'react';import{createRoot}from'react-dom/client';
import App from'/src/App.tsx';import'/src/index.css';
createRoot(document.getElementById('root')).render(<App/>);
`
const server = await createServer({
  cacheDir: createSmokeCache(), configFile: false, root: path.join(root, 'apps/web'), logLevel: 'error',
  esbuild: { jsx: 'automatic' }, resolve: { alias: { '@': path.join(root, 'apps/web/src') } },
  define: { __WEB_BUILT_AT__: JSON.stringify('2026-11-29T12:00:00.000Z'), __WEB_COMMIT__: JSON.stringify('review'), 'import.meta.env.VITE_API_URL': JSON.stringify('https://api.example.test') },
  optimizeDeps: { include: ['react', 'react-dom', 'react-dom/client', 'react-router-dom', 'lucide-react', 'zustand'] },
  server: { host: '127.0.0.1', port: 0 }, plugins: [tailwindcss(), {
    name: 'buttons-review-fixture', enforce: 'pre',
    resolveId(id) { if (id === 'virtual:buttons-review.tsx' || id in modules) return '\0' + id },
    async load(id) {
      if (id === '\0virtual:buttons-review.tsx') return transformWithEsbuild(entry, 'fixture.tsx', { loader: 'tsx', jsx: 'automatic' })
      const normalized = id.replaceAll('\\', '/')
      for (const [key, source] of Object.entries(modules)) {
        if (id === '\0' + key || normalized.endsWith('/src/' + key.slice(2) + '.ts') || normalized.endsWith('/src/' + key.slice(2) + '.tsx')) return source
      }
    },
    configureServer(vite) { vite.middlewares.use('/buttons-review', async (_req, res) => {
      res.setHeader('content-type', 'text/html; charset=utf-8')
      res.end(await vite.transformIndexHtml('/buttons-review', '<html lang="uk"><head><meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover"></head><body><div id="root"></div><script type="module" src="/@id/__x00__virtual:buttons-review.tsx"></script></body></html>'))
    }) },
  }],
})

// Об'єктивні вади розкладки: сторінка ширша за екран; кнопки ближче 4 px одна до одної в одному рядку; замалі для пальця;
// кілька видимих кнопок з однаковим написом (дубль дії).
const measure = phone => {
  const view = window.innerWidth
  const visible = node => { const r = node.getBoundingClientRect(); const s = getComputedStyle(node); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && r.bottom > 0 && r.top < window.innerHeight }
  const label = node => (node.getAttribute('aria-label') || node.innerText || node.getAttribute('title') || node.tagName).trim().replace(/\s+/g, ' ').slice(0, 40)
  const buttons = [...document.querySelectorAll('button, a[href]')].filter(visible)
  const boxes = buttons.map(node => ({ node, r: node.getBoundingClientRect(), text: label(node) }))
  const tight = []
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
    const a = boxes[i].r, b = boxes[j].r
    if (boxes[i].node.contains(boxes[j].node) || boxes[j].node.contains(boxes[i].node)) continue
    const sameRow = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > Math.min(a.height, b.height) * 0.6
    const gap = a.right <= b.left ? b.left - a.right : b.right <= a.left ? a.left - b.right : -1
    if (sameRow && gap >= 0 && gap < 4) tight.push(`${boxes[i].text} | ${boxes[j].text} (${Math.round(gap)} px)`)
  }
  const counts = {}
  for (const box of boxes) if (box.text && box.text.length > 1 && box.node.tagName === 'BUTTON') counts[box.text] = (counts[box.text] ?? 0) + 1
  const duplicates = Object.entries(counts).filter(([, n]) => n > 1).map(([text, n]) => `${text} ×${n}`)
  const small = phone ? boxes.filter(box => box.r.height < 32 || box.r.width < 32).map(box => `${box.text} ${Math.round(box.r.width)}×${Math.round(box.r.height)}`) : []
  const main = document.getElementById('app-main-scroll')
  const overflowX = Math.max(document.documentElement.scrollWidth - view, main ? main.scrollWidth - main.clientWidth : 0)
  const crashed = document.body.innerText.includes('Не вдалося відкрити розділ')
  return { overflowX, tight: tight.slice(0, 15), duplicates, small: small.slice(0, 15), smallCount: small.length, buttons: boxes.length, crashed }
}

const report = {}
try {
  await server.listen()
  const base = server.resolvedUrls.local[0]
  const browser = await chromium.launch({ headless: true })
  try {
    for (const [device, viewport] of [['pc', { width: 1440, height: 900 }], ['phone', { width: 390, height: 844 }]]) {
      if (onlyDevice && onlyDevice !== device) continue
      const phone = device === 'phone'
      const context = await browser.newContext({ viewport, deviceScaleFactor: phone ? 2 : 1, hasTouch: phone, isMobile: phone, locale: 'uk-UA', timezoneId: 'Europe/Kyiv' })
      // Жодного запиту назовні: усе, що не до локального vite, отримує відмову.
      await context.route(url => !url.href.startsWith(base), route => route.abort())
      await context.addInitScript(bridgeInit)
      const page = await context.newPage()
      const errors = []
      page.on('pageerror', error => errors.push(error.message))
      page.on('dialog', dialog => void dialog.dismiss())
      let index = 0
      for (const screen of SCREENS) {
        if (only && !only.test(screen.name)) continue
        if (screen.device && screen.device !== device) continue
        errors.length = 0
        // Кожен екран — з чистого запуску: збій одного екрана не тягнеться на наступні.
        await page.goto(base + 'buttons-review?screen=' + device + index + screen.hash)
        await page.waitForTimeout(screen.wait ?? 1800)
        if (screen.act) { try { await screen.act(page, phone) } catch (error) { errors.push('act: ' + String(error.message).split('\n')[0]) } await page.waitForTimeout(600) }
        index += 1
        const file = `${device}-${String(index).padStart(2, '0')}-${screen.name}.png`
        await page.screenshot({ path: path.join(shots, file), fullPage: screen.full === true })
        const calls = await page.evaluate(() => window.__calls ?? [])
        report[`${device}:${screen.name}`] = { file, ...(await page.evaluate(measure, phone)), errors: [...errors].slice(0, 5), unknownCalls: calls.filter(c => c.unknown).map(c => c.path) }
        if (screen.after) await screen.after(page).catch(() => undefined)
      }
      await context.close()
    }
  } finally { await browser.close() }
} finally { await server.close() }
writeFileSync(path.join(shots, 'report.json'), JSON.stringify(report, null, 2))
console.log(JSON.stringify(report, null, 1))
