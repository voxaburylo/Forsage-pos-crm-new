import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { programOrderMark } from './SiteOrdersTab'

// 29.11.2026 (аудит розділу «Сайт»).
describe('site order list marks', () => {
  it('shows that an order is already in the program, from the note the program itself writes', () => {
    expect(programOrderMark('Замовлення програми № 214')).toBe('у програмі № 214')
    expect(programOrderMark('Клієнт просив s. Замовлення програми № 15. УВАГА, товару не вистачає')).toBe('у програмі № 15')
    expect(programOrderMark('Передано на касу (зʼявиться в «Замовленнях», коли каса на звʼязку)')).toBe('передано на касу')
    expect(programOrderMark('Передзвонити клієнту')).toBe('')
    expect(programOrderMark(null)).toBe('')
  })
})

// Системне вікно введення (window.prompt) у програмі на касі (Electron) не підтримується: кнопки з ним мовчки нічого
// не роблять. Питати текст — лише вікном програми (components/ui/AskTextModal.tsx).
describe('no system prompt dialogs in the interface', () => {
  const src = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
  const files: string[] = []
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const full = path.join(dir, name)
      if (statSync(full).isDirectory()) walk(full)
      else if (/\.(ts|tsx)$/.test(name) && !/\.test\.(ts|tsx)$/.test(name)) files.push(full)
    }
  }
  walk(src)
  it('never calls window.prompt', () => {
    expect(files.length).toBeGreaterThan(200)
    // Коментарі не рахуємо: у них це слово трапляється в поясненнях.
    const code = (file: string) => readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')
    const offenders = files.filter(file => /(?:window\.|[^.\w])prompt\s*\(/.test(code(file)))
    expect(offenders.map(file => path.relative(src, file))).toEqual([])
  })
})
