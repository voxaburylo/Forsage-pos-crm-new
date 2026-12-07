import { describe, expect, it } from 'vitest'
import { lanUpdateLines } from './LanUpdateStatus'

const base = { checkedAt: null, error: null, installError: null, staged: null, outcome: null, portable: true, executable: null }
// 25.11.2026: причина, чому ПК менеджера не оновлюється, — на екрані, простими словами.
describe('manager PC update status in plain words', () => {
  it('says when the program was not started from the archive file', () => {
    expect(lanUpdateLines({ ...base, portable: false })[0]).toMatchObject({ tone: 'bad', text: expect.stringContaining('Forsage-Manager') })
  })
  it('says that an interrupted install blocks updates and what to do', () => {
    expect(lanUpdateLines({ ...base, outcome: { state: 'unknown' } }).find(line => line.tone === 'bad')?.text).toContain('флешкою')
  })
  // 27.11.2026: програму поставили флешкою — це звичайний стан, не червона помилка.
  it('a manual replacement from a flash drive is shown as a normal state', () => {
    const lines = lanUpdateLines({ ...base, outcome: { state: 'failed', message: 'Програму замінено вручну (флешкою) — попереднє оновлення закрито, наступні йдуть як звичайно' } })
    expect(lines[0]).toMatchObject({ tone: 'ok', text: expect.stringContaining('замінено вручну') })
    expect(lines.some(line => line.tone === 'bad')).toBe(false)
  })
  it('shows a failed download with its reason and a ready update', () => {
    expect(lanUpdateLines({ ...base, checkedAt: '2026-11-25T16:00:00Z', error: 'Головний ПК недоступний' }).some(line => line.text.includes('Головний ПК недоступний'))).toBe(true)
    expect(lanUpdateLines({ ...base, staged: '20261125T155106-f8ba36942fe9' }).some(line => line.text.includes('Оновити зараз'))).toBe(true)
    // 07.12.2026: версія з хмари — так і написано; «новішої немає» без згадки лише головного ПК.
    expect(lanUpdateLines({ ...base, staged: '20261208T090000-aaaaaaaaaaaa', source: 'cloud' }).some(line => line.text.includes('завантажено з хмари'))).toBe(true)
    expect(lanUpdateLines({ ...base, checkedAt: '2026-12-07T09:00:00Z' }).some(line => line.text.includes('новішої версії немає'))).toBe(true)
  })
  // 28.11.2026: швидкий запуск із постійної теки — звичайний стан, невдача не червона (програма працює як раніше).
  it('fast start: running from the folder, ready with the desktop shortcut, or not prepared yet', () => {
    expect(lanUpdateLines({ ...base, fastStart: true }).some(line => line.text.includes('постійної теки'))).toBe(true)
    expect(lanUpdateLines({ ...base, folder: { state: 'installed', shortcuts: 1 } }).some(line => line.text.includes('ФОРСАЖ — ПК менеджера'))).toBe(true)
    const failed = lanUpdateLines({ ...base, folder: { state: 'failed', error: 'Файл зайнятий' } })
    expect(failed.find(line => line.text.includes('Файл зайнятий'))?.tone).toBe('warn')
    expect(failed.some(line => line.tone === 'bad')).toBe(false)
  })
})
