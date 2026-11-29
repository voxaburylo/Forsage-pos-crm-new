import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
vi.mock('@/lib/api', () => ({ api: {} }))
import { newRequestId, readPending, SEO_PENDING_KEY, waitStoredReply, writePending } from './siteSeoReply'

// 29.11.2026 (аудит, «Сайт», п. 6): згорнутий телефон більше не губить оплачену відповідь помічника з просування.
describe('the SEO assistant answer survives a closed phone', () => {
  it('waits for the stored answer and stops at the limit', async () => {
    const read = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(null).mockResolvedValueOnce({ data: { reply: 'Готово' } })
    const stored = await waitStoredReply<{ reply: string }>('r', { read, sleep: async () => undefined, intervalMs: 10, untilMs: 100 })
    expect(stored?.data?.reply).toBe('Готово')
    const never = vi.fn().mockResolvedValue(null)
    expect(await waitStoredReply('r', { read: never, sleep: async () => undefined, intervalMs: 10, untilMs: 30 })).toBeNull()
    expect(never).toHaveBeenCalledTimes(4)
  })

  it('remembers the question number for 30 minutes only', () => {
    const memory = new Map<string, string>()
    const storage = { getItem: (k: string) => memory.get(k) ?? null, setItem: (k: string, v: string) => { memory.set(k, v) }, removeItem: (k: string) => { memory.delete(k) } }
    writePending({ rid: 'a', at: Date.now() }, storage)
    expect(readPending(storage)?.rid).toBe('a')
    memory.set(SEO_PENDING_KEY, JSON.stringify({ rid: 'old', at: Date.now() - 31 * 60_000 }))
    expect(readPending(storage)).toBeNull()
    writePending(null, storage)
    expect(memory.has(SEO_PENDING_KEY)).toBe(false)
    expect(newRequestId()).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/)
  })

  it('wiring: the request carries its number; the server keeps the answer', () => {
    const tab = readFileSync(new URL('./SiteSeoAssistantTab.tsx', import.meta.url), 'utf8')
    expect(tab).toContain("{ message, history, request_id: rid }")
    const route = readFileSync(new URL('../../../../../server/src/routes/site.ts', import.meta.url), 'utf8')
    expect(route).toContain('saveAiReply(req.user!.tenant_id, req.user!.id, requestId, { data: out })')
  })
})
