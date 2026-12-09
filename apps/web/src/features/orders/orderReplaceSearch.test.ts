import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { focusSearchAfterPick, phoneScreen, showReplaceSearch } from './orderReplaceSearch'

// 09.12.2026, власник: «кнопка змінити на телефоні просто відкриває клавіатуру» — клавіатура закривала список заміни.
function fakeSearch() {
  const calls: string[] = []
  const box = { scrollIntoView: (options?: ScrollIntoViewOptions | boolean) => { calls.push('box:' + (typeof options === 'object' ? options.block : '')) } }
  const input = {
    scrollIntoView: (options?: ScrollIntoViewOptions | boolean) => { calls.push('input:' + (typeof options === 'object' ? options.block : '')) },
    focus: () => { calls.push('focus') },
    select: () => { calls.push('select') },
    closest: (selector: string) => selector === '[data-order-product-search]' ? box : null,
  }
  return { calls, input: input as unknown as HTMLInputElement }
}

describe('«Замінити товар» у бланку замовлення', () => {
  it('on a phone lifts the search block to the top and does not open the keyboard', () => {
    const { calls, input } = fakeSearch()
    showReplaceSearch(input, true)
    expect(calls).toEqual(['box:start'])
  })

  it('on a PC keeps the cursor in the search with the number selected, as before', () => {
    const { calls, input } = fakeSearch()
    showReplaceSearch(input, false)
    expect(calls).toEqual(['input:center', 'focus', 'select'])
  })

  it('without the search block on the page still scrolls to the field itself, and a missing field is ignored', () => {
    const { calls, input } = fakeSearch()
    showReplaceSearch({ ...input, scrollIntoView: input.scrollIntoView, closest: () => null } as unknown as HTMLInputElement, true)
    expect(calls).toEqual(['input:start'])
    expect(() => showReplaceSearch(null, true)).not.toThrow()
  })

  it('after a replacement on a phone the cursor does not jump back into the search; adding still keeps it there', () => {
    const replacedOnPhone = fakeSearch()
    focusSearchAfterPick(replacedOnPhone.input, true, true)
    expect(replacedOnPhone.calls).toEqual([])
    const addedOnPhone = fakeSearch()
    focusSearchAfterPick(addedOnPhone.input, false, true)
    expect(addedOnPhone.calls).toEqual(['focus'])
    const replacedOnPc = fakeSearch()
    focusSearchAfterPick(replacedOnPc.input, true, false)
    expect(replacedOnPc.calls).toEqual(['focus'])
  })

  it('a phone is a narrow screen with a finger, as in the till search', () => {
    const asked: string[] = []
    const media = (matches: boolean) => ({ matchMedia: (query: string) => { asked.push(query); return { matches } as MediaQueryList } })
    expect(phoneScreen(media(true))).toBe(true)
    expect(phoneScreen(media(false))).toBe(false)
    expect(phoneScreen(undefined)).toBe(false)
    expect(asked[0]).toBe('(max-width: 767px) and (pointer: coarse)')
  })

  it('the order form uses these rules for the replace button and after a pick', () => {
    const page = readFileSync(new URL('./OrderFormPage.tsx', import.meta.url), 'utf8')
    expect(page).toContain('showReplaceSearch(searchInputRef.current)')
    expect(page).toContain('focusSearchAfterPick(searchInputRef.current, replaceIndex !== null)')
    expect(page).not.toContain("searchInputRef.current?.scrollIntoView({ block: 'center'")
  })
})
