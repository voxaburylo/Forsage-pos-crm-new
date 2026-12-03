import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { quitWhenAllWindowsClosed, restartBackgroundOnQuit } from '../src/updates/updateExitGuard'

// 03.12.2026, 20:53: каса вийшла заради оновлення, закриття вікна «Оновлення програми…» запустило звичайне завершення,
// а воно — фон із теки app. Помічник 3 хв чекав, поки тека звільниться, і версію не поставив.
describe('exit for an update does not start the background till', () => {
  it('closing the update window before the till window is not «the last window closed»', () => {
    expect(quitWhenAllWindowsClosed(false, false)).toBe(false)
    expect(quitWhenAllWindowsClosed(false, true)).toBe(true)
    expect(quitWhenAllWindowsClosed(true, true)).toBe(false)
  })

  it('the background is restarted after the till window closes, but not when the program exits for an update', () => {
    expect(restartBackgroundOnQuit(false, 'standalone', false)).toBe(true)
    expect(restartBackgroundOnQuit(false, undefined, false)).toBe(true)
    expect(restartBackgroundOnQuit(false, 'standalone', true)).toBe(false)
    expect(restartBackgroundOnQuit(true, 'standalone', false)).toBe(false)
    expect(restartBackgroundOnQuit(false, 'client', false)).toBe(false)
  })

  it('main.ts uses the guard everywhere it matters', () => {
    const main = readFileSync(new URL('../src/main.ts', import.meta.url), 'utf8')
    expect(main).toContain("app.on('window-all-closed', () => { if (quitWhenAllWindowsClosed(backgroundMode)) app.quit() })")
    expect(main).toMatch(/async function createWindow\(\): Promise<void> \{\s+markTillWindowOpened\(\)/)
    expect(main).toMatch(/=== 'exit'\) \{\s+markExitingForUpdate\(\)/)
    expect(main).toContain('restartBackgroundOnQuit(backgroundMode, localNetwork?.getStatus().mode)')
    expect(main).not.toContain("if (!backgroundMode) app.quit()")
  })

  it('the rehearsal fails when the exiting program asks Windows to start the background', () => {
    const rehearsal = readFileSync(new URL('../scripts/main-till-update-rehearsal.cjs', import.meta.url), 'utf8')
    expect(rehearsal).toContain('schtasks-attempts.log')
    expect(rehearsal).toContain('запускала планувальник Windows')
  })
})
