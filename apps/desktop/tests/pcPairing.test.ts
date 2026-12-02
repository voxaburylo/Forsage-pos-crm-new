import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { PC_PAIRING_CHANNEL, pcPairingAnswer } from '../src/lan/pcPairing'
import { isDesktopChannelAllowed } from '../src/security/desktopAuthorization'
import { webRpcChannelAllowed } from '../src/lan/webRpcChannels'

// 02.12.2026 (власник: «третій ПК просить вручну ввести IP»): адреса й код головного ПК — через інтернет, лише власнику/адміну.
describe('a new PC gets the main PC address and code through the internet', () => {
  const hub = { mode: 'hub', addresses: ['192.168.1.10', 'fe80::1', '10.0.0.5'], port: 3210, accessKey: 'a'.repeat(32) }
  it('answers the IPv4 addresses, the port and the connection code of the main PC', () => {
    expect(pcPairingAnswer(hub)).toEqual({ hosts: ['192.168.1.10', '10.0.0.5'], port: 3210, accessKey: 'a'.repeat(32) })
  })
  it('refuses on a manager PC, without a code or without an address', () => {
    expect(() => pcPairingAnswer({ ...hub, mode: 'client' })).toThrow('не є головним ПК')
    expect(() => pcPairingAnswer(undefined)).toThrow('не є головним ПК')
    expect(() => pcPairingAnswer({ ...hub, accessKey: 'short' })).toThrow('коду підключення')
    expect(() => pcPairingAnswer({ ...hub, addresses: [] })).toThrow('адреси')
  })
  it('only the owner and an admin may ask; the web reaches it through the main PC; the main PC wires it', () => {
    expect(PC_PAIRING_CHANNEL).toBe('desktop:pc:pairing')
    expect(isDesktopChannelAllowed(PC_PAIRING_CHANNEL, 'owner')).toBe(true)
    expect(isDesktopChannelAllowed(PC_PAIRING_CHANNEL, 'admin')).toBe(true)
    for (const role of ['manager', 'cashier', 'storekeeper']) expect(isDesktopChannelAllowed(PC_PAIRING_CHANNEL, role)).toBe(false)
    expect(webRpcChannelAllowed(PC_PAIRING_CHANNEL)).toBe(true)
    expect(readFileSync(new URL('../src/main.ts', import.meta.url), 'utf8')).toContain('handleDesktopIpc(PC_PAIRING_CHANNEL, () => { requireDesktopSession(); return pcPairingAnswer(localNetwork?.getStatus()) })')
  })
})
