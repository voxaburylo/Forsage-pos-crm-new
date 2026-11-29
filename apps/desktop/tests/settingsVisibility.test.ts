import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { TILL_HIDDEN_SETTINGS, visibleTillSettings } from '../src/security/settingsVisibility'

// 29.11.2026 (аудит, п. 2): каса віддавала ключі ПРРО, VIN, банку й chat ID власника будь-якій ролі.
describe('shop settings on the till follow the server rule', () => {
  const settings = { shop_name: 'Форсаж', markup_rules: [{ minPrice: 0 }], terminal_ip: '10.0.0.5', kashalot_license_key: 'k', kashalot_pin: '1', vin_decoder_api_key: 'v', privatbank_merchant_id: 'm', owner_telegram_chat_id: 42 }

  it('owner and admin see everything; others do not see keys and the owner chat', () => {
    expect(visibleTillSettings(settings, 'owner')).toEqual(settings)
    expect(visibleTillSettings(settings, 'admin')).toEqual(settings)
    for (const role of ['manager', 'cashier', 'storekeeper', null]) {
      const shown = visibleTillSettings(settings, role) as Record<string, unknown>
      for (const key of TILL_HIDDEN_SETTINGS) expect(shown, String(role) + ':' + key).not.toHaveProperty(key)
      // Прихід за сіткою й оплата карткою працюють як раніше.
      expect(shown).toMatchObject({ shop_name: 'Форсаж', markup_rules: [{ minPrice: 0 }], terminal_ip: '10.0.0.5' })
    }
    expect(settings).toHaveProperty('kashalot_pin')
  })

  it('the same keys as the server hides, except the markup grid the till needs', () => {
    const server = readFileSync(new URL('../../../server/src/routes/admin.ts', import.meta.url), 'utf8')
    for (const key of TILL_HIDDEN_SETTINGS) expect(server).toContain(`'${key}'`)
    const main = readFileSync(new URL('../src/main.ts', import.meta.url), 'utf8')
    expect(main).toContain('visibleTillSettings(requireLocalCatalog().getSettings()')
  })
})
