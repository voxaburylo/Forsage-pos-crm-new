import { afterEach, describe, expect, it, vi } from 'vitest'
vi.mock('./desktopBridge', () => ({ isDesktopRuntime: () => true, desktopBridge: () => null }))
vi.mock('./supabase', () => ({ supabase: { auth: {
  getSession: async () => ({ data: { session: null } }),
  refreshSession: async () => ({ data: { session: null }, error: Error('no session') }),
} } }))
vi.mock('@/stores/authStore', () => ({ useAuthStore: { getState: () => ({ session: { user: { id: 'local' } } }) } }))
import { request } from './api'
import { SERVER_PAUSED_MESSAGE, pausedServerMessage } from './pausedServer'

// 07.12.2026 (власник, знімок ПК менеджера: «Налаштування → Постачальники» показують «HTTP 402»): Vercel призупинив
// сервер і відповідає 402 звичайним текстом «Payment required». Екран має пояснити це словами, а не кодом.
describe('a server paused by the hosting is named in words', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('plain-text 402 «Payment required» becomes the paused-server message', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('Payment required\n\nDEPLOYMENT_DISABLED', { status: 402, headers: { 'content-type': 'text/plain; charset=utf-8' } })))
    await expect(request('/api/v1/supplier-api', { silent: true })).rejects.toMatchObject({ status: 402, message: SERVER_PAUSED_MESSAGE })
  })

  it('the JSON form of the same hosting answer gets the same message', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: { code: '402', message: 'Payment required' } }), { status: 402 })))
    await expect(request('/api/v1/supplier-api', { silent: true })).rejects.toMatchObject({ status: 402, message: SERVER_PAUSED_MESSAGE })
  })

  it('our own 402 (the terminal declined the payment) keeps its text', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: { code: 'TERMINAL_DECLINED', message: 'Термінал відхилив оплату' } }), { status: 402 })))
    await expect(request('/api/v1/sales', { silent: true })).rejects.toMatchObject({ status: 402, message: 'Термінал відхилив оплату' })
  })

  it('other statuses are not touched', () => {
    expect(pausedServerMessage(500, undefined)).toBeNull()
    expect(pausedServerMessage(403, '402')).toBeNull()
    expect(SERVER_PAUSED_MESSAGE).not.toContain('HTTP')
  })
})
