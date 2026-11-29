// Isolated UI test of the catalog windowing. 29.11.2026 (audit): it waited for a dev server on 127.0.0.1:5199 that
// nobody started, so it never ran; now it starts its own vite server on a free port and stops it afterwards.
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const { chromium } = require('playwright')
const assert = require('node:assert/strict')
;(async () => {
  const web = path.resolve(__dirname, '..')
  const { createServer } = await import(pathToFileURL(require.resolve('vite', { paths: [web] })).href)
  const server = await createServer({ configFile: false, root: web, logLevel: 'error', esbuild: { jsx: 'automatic' }, resolve: { alias: { '@': path.join(web, 'src') } }, server: { host: '127.0.0.1', port: 0 } })
  await server.listen()
  const base = server.resolvedUrls.local[0]
  const browser = await chromium.launch({ headless: true })
  try {
    const page = await browser.newPage({ viewport: { width: 1100, height: 700 } })
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    await page.goto(base + 'tests/fixtures/catalog-chunk.html')
    await page.locator('[data-product="0"]').waitFor()
    const main = page.locator('#app-main-scroll')
    await page.waitForTimeout(200)
    const initial = await main.evaluate(el => el.scrollHeight)
    await page.getByRole('checkbox', { name: 'Обрати 0', exact: true }).check()
    for (const fraction of [0.25, 0.5, 1, 0]) {
      await main.evaluate((el, fraction) => { el.scrollTop = fraction * el.scrollHeight }, fraction)
      await page.waitForTimeout(200)
      const count = await page.locator('[data-product]').count()
      const height = await main.evaluate(el => el.scrollHeight)
      assert(count < 200, 'Off-screen rows retained: ' + count)
      assert(Math.abs(initial - height) < 20, 'Scroll extent changed: ' + initial + ' -> ' + height)
      console.log(JSON.stringify({ layout: 'desktop', fraction, mountedRows: count, height }))
    }
    assert(await page.getByRole('checkbox', { name: 'Обрати 0', exact: true }).isChecked())
    await page.setViewportSize({ width: 390, height: 700 })
    await page.waitForTimeout(200)
    assert(await page.getByRole('checkbox', { name: 'Обрати 0', exact: true }).isChecked())
    const mobileHeight = await main.evaluate(el => el.scrollHeight)
    await main.evaluate(el => { el.scrollTop = el.scrollHeight })
    await page.waitForTimeout(200)
    await page.locator('[data-product="999"]').waitFor()
    assert(await page.locator('[data-product]').count() < 150)
    assert(Math.abs(mobileHeight - await main.evaluate(el => el.scrollHeight)) < 20)
    await main.evaluate(el => { el.scrollTop = 0 })
    await page.waitForTimeout(200)
    assert(await page.getByRole('checkbox', { name: 'Обрати 0', exact: true }).isChecked())
    assert.deepEqual(errors, [])
    console.log('PASS: desktop/mobile windowing, last item, scroll extent, selection and resize')
  } finally { await browser.close(); await server.close() }
})().catch(error => { console.error(error); process.exitCode = 1 })
