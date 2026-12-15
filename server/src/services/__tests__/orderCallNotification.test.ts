import { afterAll, expect, it, vi } from 'vitest'

const { send, from } = vi.hoisted(() => {
  vi.stubEnv('TELEGRAM_BOT_TOKEN', 'synthetic')
  const query = {
    select: () => query,
    eq: () => query,
    single: async () => ({ data: { id: 'test-order', customer: { telegram_chat_id: 1 } } }),
  }
  return { send: vi.fn(), from: vi.fn(() => query) }
})
vi.mock('telegraf', async importOriginal => ({
  ...await importOriginal<typeof import('telegraf')>(),
  Telegraf: class { telegram = { sendMessage: send } },
}))
vi.mock('../../db/supabase.js', () => ({ db: { from } }))
vi.mock('../../lib/logger.js', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }))
vi.mock('../aiClaude.js', () => ({}))
vi.mock('../aiService.js', () => ({}))
vi.mock('../messengers/MessengerService.js', () => ({}))

afterAll(() => vi.unstubAllEnvs())
it('records call outcomes internally without contacting a customer, keeping readiness alerts', async () => {
  const { notifyStatusUpdate } = await import('../telegramBot.js')
  await notifyStatusUpdate('test-order', 'no_answer', 'tenant')
  await notifyStatusUpdate('test-order', 'called', 'tenant')
  expect(from).not.toHaveBeenCalled()
  expect(send).not.toHaveBeenCalled()
  await notifyStatusUpdate('test-order', 'ready', 'tenant')
  expect(send).toHaveBeenCalledTimes(1)
  expect(send.mock.calls[0][1]).toContain('Готово до видачі')
})
