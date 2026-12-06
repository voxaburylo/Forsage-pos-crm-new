import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { expectedDate, looksLikeArticle } from './SupplierOfferSuggestions'
import { isAssistantPath } from '@/lib/assistantViaMainPc'
import { SETTINGS_TABS } from '@/features/settings/SettingsTabs'

// 24.11.2026 (слово власника): товари постачальників з API у бланку замовлення — за артикулом.
describe('supplier offers in the order form', () => {
  it('asks suppliers only for something that looks like an article', () => {
    for (const yes of ['36489', 'KCF-8113-C', '0 986 452 041', 'BKR6E-11']) expect(looksLikeArticle(yes), yes).toBe(true)
    for (const no of ['фі', 'фильтр салона', 'колодки передні Ланос', 'ab']) expect(looksLikeArticle(no), no).toBe(false)
  })
  it('expected date is today plus days to ship; no days — empty', () => {
    expect(expectedDate(3, new Date(2026, 10, 24, 15))).toBe('2026-11-27')
    expect(expectedDate(10, new Date(2026, 11, 28))).toBe('2027-01-07')
    expect(expectedDate(null)).toBe('')
  })
  it('on the main PC the search goes with the PC key; the owner has a tab for supplier keys', () => {
    expect(isAssistantPath('/api/v1/supplier-offers/search?q=36489')).toBe(true)
    expect(isAssistantPath('/api/v1/supplier-api')).toBe(true)
    expect(isAssistantPath('/api/v1/supplier-offersx')).toBe(false)
    // 06.12.2026 (слово власника): ключі постачальників — у «Налаштування → Постачальники», лише власнику.
    expect(SETTINGS_TABS.some(tab => tab.id === 'ai')).toBe(true)
    expect(SETTINGS_TABS.find(tab => tab.id === 'suppliers')).toMatchObject({ label: 'Постачальники', ownerOnly: true })
    expect(readFileSync(new URL('../settings/SettingsPage.tsx', import.meta.url), 'utf8')).toContain('<SupplierApiCard />')
    const form = readFileSync(new URL('./OrderFormPage.tsx', import.meta.url), 'utf8')
    // 30.11.2026: зелений блок замінено таблицею «Де є» — та сама дія «додати під замовлення».
    expect(form).toContain('onPickProduct={addProductAsItem} onPickOffer={addSupplierOffer} onPickPlain={addPlainLine} onSearch={setSearch} />')
    // Товар постачальника не стає карткою складу: у рядку немає product_id, лише «під замовлення».
    expect(form).toMatch(/function addSupplierOffer[\s\S]{0,300}supplierOfferFields\(pick\)/)
    const model = readFileSync(new URL('./orderAvailabilityModel.ts', import.meta.url), 'utf8')
    expect(model).toMatch(/export function supplierOfferFields[\s\S]{0,300}source_type: 'supplier' as const/)
    expect(model.slice(model.indexOf('export function supplierOfferFields'))).not.toContain('product_id')
  })
})
