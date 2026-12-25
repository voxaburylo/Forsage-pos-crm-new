import { createRequire } from 'node:module'
import { mkdtempSync, mkdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

const { runningRelease } = createRequire(import.meta.url)('../scripts/main-till-running-release.cjs') as { runningRelease: (root: string) => string | null }

// 03.12.2026: stage-main-till.cjs відмовив «збірка на касі (невідома)» — сеанс каси вже мав 5 частин скриньки по 1 МБ,
// а подія "build" є лише в першій.
describe('the running till build is found in any part of the current session', () => {
  const roots: string[] = []
  afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }) })
  function box(files: Array<[name: string, lines: unknown[], minutesAgo: number]>) {
    const root = mkdtempSync(path.join(tmpdir(), 'forsage-running-release-')); roots.push(root)
    const dir = path.join(root, 'logs', 'blackbox'); mkdirSync(dir, { recursive: true })
    for (const [name, lines, minutesAgo] of files) {
      const file = path.join(dir, name)
      writeFileSync(file, lines.map(line => JSON.stringify(line)).join('\n') + '\n')
      const at = new Date(Date.now() - minutesAgo * 60_000); utimesSync(file, at, at)
    }
    return root
  }
  const build = (release: string) => ({ event: 'build', details: { release } })
  const noise = { event: 'command-end', details: { channel: 'desktop:catalog:list-products' } }

  it('takes the build from the first part when the newest part has none', () => {
    const run = 'blackbox-2026-12-03-e2986bfd'
    const root = box([
      ['blackbox-2026-12-02-old-run-000000.jsonl', [build('20261201T000000-old')], 2000],
      [run + '-000000.jsonl', [build('20261202T095157-bb9ad2d56774'), noise], 300],
      [run + '-000001.jsonl', [noise], 200],
      [run + '-000004.jsonl', [noise], 1],
    ])
    expect(runningRelease(root)).toBe('20261202T095157-bb9ad2d56774')
  })

  it('does not borrow the build of an older session', () => {
    const root = box([
      ['blackbox-2026-12-02-old-run-000000.jsonl', [build('20261201T000000-old')], 2000],
      ['blackbox-2026-12-03-new-run-000003.jsonl', [noise], 1],
    ])
    expect(runningRelease(root)).toBeNull()
  })

  it('a session that went past midnight keeps its build: later parts carry the next date', () => {
    const root = box([
      ['blackbox-2026-12-24-980c49b4-66ce-000000.jsonl', [build('20261223T211947-888e01f4baf4')], 600],
      ['blackbox-2026-12-24-f7cc50fe-1f47-000000.jsonl', [build('20261201T000000-old')], 700],
      ['blackbox-2026-12-25-980c49b4-66ce-000004.jsonl', [noise], 1],
    ])
    expect(runningRelease(root)).toBe('20261223T211947-888e01f4baf4')
  })

  it('a single part with the build still works; no box — null', () => {
    expect(runningRelease(box([['blackbox-2026-12-03-run-000000.jsonl', [noise, build('20261203T131304-e1150ff9a4b1')], 1]]))).toBe('20261203T131304-e1150ff9a4b1')
    expect(runningRelease(path.join(tmpdir(), 'forsage-no-such-root-' + Date.now()))).toBeNull()
  })
})
