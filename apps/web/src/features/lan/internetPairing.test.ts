import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { encodeRpcValue } from '@/lib/tillRpcCodec'
import { pairWithFirstHost, pairingViaInternet } from './internetPairing'

const read = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8')
const reply = (status: number, body: unknown) => ({ ok: status < 400, status, json: async () => body })

// 02.12.2026 (власник: «третій ПК просить вручну ввести IP; ми ж обговорювали — в одній мережі чи через інтернет сам»).
describe('connecting a new PC through the internet', () => {
  it('signs in as the owner, asks the main PC through the server and gets its addresses and code', async () => {
    const fetcher = vi.fn(async (url: string, _init: { body: string; headers: Record<string, string> }) => url.endsWith('/auth/login')
      ? reply(200, { access_token: 'tok', user: { role: 'owner' } })
      : reply(200, { data: encodeRpcValue({ hosts: ['192.168.1.10'], port: 3210, accessKey: 'k'.repeat(32) }) }))
    expect(await pairingViaInternet(' 0631234567 ', 'pass s', fetcher as never)).toEqual({ hosts: ['192.168.1.10'], port: 3210, accessKey: 'k'.repeat(32) })
    expect(JSON.parse(fetcher.mock.calls[0][1].body)).toEqual({ phone: '0631234567', password: 'pass s' })
    expect(JSON.parse(fetcher.mock.calls[1][1].body)).toEqual({ channel: 'desktop:pc:pairing', args: [] })
    expect(fetcher.mock.calls[1][1].headers.Authorization).toBe('Bearer tok')
  })
  it('a cashier, a wrong password or a silent main PC is a clear message, not a pairing', async () => {
    await expect(pairingViaInternet('063', 'x', (async () => reply(200, { access_token: 't', user: { role: 'cashier' } })) as never)).rejects.toThrow('власник або адміністратор')
    await expect(pairingViaInternet('063', 'x', (async () => reply(401, { error: { message: 'Невірний' } })) as never)).rejects.toThrow('Невірний номер телефону або пароль')
    const silent = vi.fn(async (url: string) => url.endsWith('/auth/login') ? reply(200, { access_token: 't', user: { role: 'admin' } }) : reply(503, { error: { message: 'Головний ПК не на звʼязку' } }))
    await expect(pairingViaInternet('063', 'x', silent as never)).rejects.toThrow('Головний ПК не на звʼязку')
    await expect(pairingViaInternet('', 'x')).rejects.toThrow('Вкажіть номер')
  })
  it('tries the addresses one by one and explains what to check when none answers', async () => {
    const pair = vi.fn(async (input: { hubAddress: string }) => {
      if (input.hubAddress === '10.0.0.5') return { mode: 'client', configured: true }
      throw new Error('ECONNREFUSED')
    })
    expect(await pairWithFirstHost({ hosts: ['192.168.1.10', '10.0.0.5'], port: 3210, accessKey: 'k' }, pair)).toBe('10.0.0.5')
    expect(pair).toHaveBeenCalledWith({ hubAddress: '192.168.1.10', accessKey: 'k', port: 3210 })
    await expect(pairWithFirstHost({ hosts: ['192.168.1.10'], port: 3210, accessKey: 'k' }, pair)).rejects.toThrow('Дозволити в брандмауері')
  })
  it('the first-run screen offers it when the network search found nothing', () => {
    expect(read('./LanFirstRun.tsx')).toContain('{!hubs.length && <InternetPairForm onPaired={onPaired} disabled={pairing} />}')
  })
})
