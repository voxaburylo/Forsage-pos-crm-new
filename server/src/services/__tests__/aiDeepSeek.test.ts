import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../db/supabase.js', () => ({ db: { from: vi.fn() } }))
vi.mock('../../lib/crypto.js', () => ({ encryptSecret: (value: string) => value, decryptSecret: (value: string) => value }))
vi.mock('../../lib/logger.js', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }))

import { AppError } from '../../middleware/errorHandler.js'
import { deepSeekClient } from '../aiClaude.js'
import { AiExecutionBudget, withAiExecutionBudget } from '../aiExecutionBudget.js'
import { DEEPSEEK_MODEL, deepSeekAppError, deepSeekRequestBody, deepSeekUsageFrom, foldDeepSeekHistory } from '../aiDeepSeek.js'
import { pickChatProvider, usageByProvider } from '../aiChatProvider.js'
import { computeCostUsd } from '../aiConfig.js'

/**
 * 10.12.2026: DeepSeek V4 Pro у чаті помічника. Живого ключа в тестах немає — перевіряємо, що саме програма надсилає
 * на api.deepseek.com/anthropic і як розбирає його відповідь (формат подій — як у Anthropic, за документацією DeepSeek).
 */

type Block = Record<string, unknown>

/** Потокова відповідь у форматі подій Anthropic (так відповідає й вхід DeepSeek «як в Anthropic»). */
function sse(blocks: Block[], stopReason: string, usage = { input_tokens: 1000, output_tokens: 50, cache_read_input_tokens: 600 }): Response {
  const events: Array<[string, unknown]> = [['message_start', {
    type: 'message_start',
    message: { id: 'msg_test', type: 'message', role: 'assistant', model: DEEPSEEK_MODEL, content: [], stop_reason: null, stop_sequence: null, usage: { ...usage, output_tokens: 1 } },
  }]]
  blocks.forEach((block, index) => {
    if (block.type === 'thinking') {
      events.push(['content_block_start', { type: 'content_block_start', index, content_block: { type: 'thinking', thinking: '', signature: '' } }])
      events.push(['content_block_delta', { type: 'content_block_delta', index, delta: { type: 'thinking_delta', thinking: block.thinking } }])
      events.push(['content_block_delta', { type: 'content_block_delta', index, delta: { type: 'signature_delta', signature: block.signature } }])
    } else if (block.type === 'tool_use') {
      events.push(['content_block_start', { type: 'content_block_start', index, content_block: { type: 'tool_use', id: block.id, name: block.name, input: {} } }])
      events.push(['content_block_delta', { type: 'content_block_delta', index, delta: { type: 'input_json_delta', partial_json: JSON.stringify(block.input) } }])
    } else {
      events.push(['content_block_start', { type: 'content_block_start', index, content_block: { type: 'text', text: '' } }])
      events.push(['content_block_delta', { type: 'content_block_delta', index, delta: { type: 'text_delta', text: block.text } }])
    }
    events.push(['content_block_stop', { type: 'content_block_stop', index }])
  })
  events.push(['message_delta', { type: 'message_delta', delta: { stop_reason: stopReason, stop_sequence: null }, usage: { output_tokens: usage.output_tokens } }])
  events.push(['message_stop', { type: 'message_stop' }])
  const body = events.map(([event, data]) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`).join('')
  return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } })
}

afterEach(() => { vi.unstubAllGlobals() })

describe('DeepSeek: запит і розбір відповіді', () => {
  it('йде на api.deepseek.com/anthropic без бета-прапорців і кешу Anthropic; міркування повертаються в наступний крок', async () => {
    const requests: Array<{ url: string; headers: Headers; body: any }> = []
    const answers = [
      sse([{ type: 'thinking', thinking: 'Шукаю товар', signature: 'sig-1' }, { type: 'tool_use', id: 'toolu_1', name: 'search_products', input: { query: 'W79' } }], 'tool_use'),
      sse([{ type: 'text', text: 'Знайшов 1 товар.' }], 'end_turn', { input_tokens: 1200, output_tokens: 20, cache_read_input_tokens: 0 }),
    ]
    vi.stubGlobal('fetch', vi.fn(async (input: any, init: any) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      requests.push({ url, headers: new Headers(init?.headers), body: JSON.parse(String(init?.body)) })
      return answers.shift()!
    }))

    const usage = { promptTokens: 0, completionTokens: 0, costAdjustUsd: 0 }
    const calls: Array<{ name: string; args: Record<string, unknown> }> = []
    const result = await withAiExecutionBudget(60_000, budget => deepSeekClient('test-deepseek-key').chat(budget, {
      system: 'Вказівки помічнику',
      tools: [{ name: 'search_products', description: 'Пошук', input_schema: { type: 'object', properties: { query: { type: 'string' } } } }],
      history: [],
      userText: 'знайди W79',
      images: [],
      maxSteps: 4,
      usage,
      review: () => null,
      handleCalls: async list => { calls.push(...list); return list.map(() => ({ found: 1 })) },
    }))

    expect(result).toEqual({ reply: 'Знайшов 1 товар.', finished: true })
    expect(calls).toEqual([{ name: 'search_products', args: { query: 'W79' } }])
    expect(requests).toHaveLength(2)
    for (const request of requests) {
      expect(request.url).toBe('https://api.deepseek.com/anthropic/v1/messages')
      expect(request.headers.get('x-api-key')).toBe('test-deepseek-key')
      expect(request.headers.get('authorization')).toBe('Bearer test-deepseek-key')
      expect(request.headers.get('anthropic-beta')).toBeNull()
      expect(request.body.model).toBe('deepseek-v4-pro')
      expect(request.body).not.toHaveProperty('cache_control')
      expect(request.body).not.toHaveProperty('betas')
      expect(request.body).not.toHaveProperty('fallbacks')
      expect(request.body.system).toBe('Вказівки помічнику')
      expect(request.body.stream).toBe(true)
    }
    // Документація DeepSeek: у циклі інструментів відповідь моделі (з міркуваннями) повертається повністю.
    const second = requests[1].body.messages
    expect(second[1].role).toBe('assistant')
    expect(second[1].content[0]).toMatchObject({ type: 'thinking', thinking: 'Шукаю товар', signature: 'sig-1' })
    expect(second[1].content[1]).toMatchObject({ type: 'tool_use', id: 'toolu_1', name: 'search_products' })
    expect(second[2].content[0]).toMatchObject({ type: 'tool_result', tool_use_id: 'toolu_1' })
    // Облік: 2 запити, кеш рахується зі знижкою.
    expect(usage.promptTokens).toBe(1600 + 1200)
    expect(usage.completionTokens).toBe(70)
    expect(usage.costAdjustUsd).toBeLessThan(0)
  })

  it('перевірка ключа — без міркувань, на адресу DeepSeek', async () => {
    const bodies: any[] = []
    vi.stubGlobal('fetch', vi.fn(async (_input: any, init: any) => { bodies.push(JSON.parse(String(init?.body))); return sse([{ type: 'text', text: 'ОК' }], 'end_turn') }))
    await deepSeekClient('k').ping(new AiExecutionBudget(30_000))
    expect(bodies[0]).toMatchObject({ model: 'deepseek-v4-pro', thinking: { type: 'disabled' } })
  })

  it('пошук в інтернеті DeepSeek не робить — зрозуміла відмова, без запиту', async () => {
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    await expect(deepSeekClient('k').research(new AiExecutionBudget(30_000), 'кроси')).rejects.toMatchObject({ code: 'AI_NOT_SUPPORTED' })
    expect(fetch).not.toHaveBeenCalled()
  })

  it('порожній рахунок DeepSeek (402) — зрозуміле повідомлення', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: { message: 'Insufficient Balance' } }), { status: 402, headers: { 'content-type': 'application/json' } })))
    await expect(deepSeekClient('k').ping(new AiExecutionBudget(30_000))).rejects.toMatchObject({ code: 'AI_QUOTA_EXCEEDED', message: expect.stringContaining('platform.deepseek.com') })
  })
})

describe('DeepSeek: допоміжні правила', () => {
  it('попередня розмова — текстом, нове повідомлення останнім', () => {
    expect(foldDeepSeekHistory([], 'привіт')).toBe('привіт')
    const folded = foldDeepSeekHistory([{ role: 'user', text: 'Знайди дублі' }, { role: 'model', text: 'Знайшов 3 пари.' }, { role: 'user', text: '  ' }], 'далі')
    expect(folded).toContain('[Власник] Знайди дублі')
    expect(folded).toContain('[Помічник] Знайшов 3 пари.')
    expect(folded.endsWith('Нове повідомлення:\nдалі')).toBe(true)
    const many = Array.from({ length: 30 }, (_, index) => ({ role: 'user' as const, text: 'репліка ' + index }))
    const kept = foldDeepSeekHistory(many, 'x')
    expect(kept).not.toContain('репліка 9\n')
    expect(kept).toContain('репліка 29')
  })

  it('тіло запиту: без кешу Anthropic, вказівки одним рядком', () => {
    const body = deepSeekRequestBody({ max_tokens: 10, cache_control: { type: 'ephemeral' }, system: [{ type: 'text', text: 'А', cache_control: { type: 'ephemeral' } }, { type: 'text', text: 'Б' }], messages: [] })
    expect(body).toEqual({ max_tokens: 10, system: 'А\nБ', messages: [] })
  })

  it('облік: прочитане з кешу дешевше, ціна — DeepSeek, а не Claude', () => {
    const usage = deepSeekUsageFrom({ input_tokens: 400_000, cache_read_input_tokens: 600_000, output_tokens: 100_000 })
    expect(usage.promptTokens).toBe(1_000_000)
    const cost = computeCostUsd(DEEPSEEK_MODEL, usage.promptTokens, usage.completionTokens, usage.costAdjustUsd)
    // 0,4 млн × 1,32 + 0,6 млн × 0,044 + 0,1 млн × 3,96 = 0,528 + 0,0264 + 0,396
    expect(cost).toBeCloseTo(0.9504, 4)
    expect(computeCostUsd('claude-sonnet-5-5', 1_000_000, 100_000)).toBeCloseTo(3, 4)
  })

  it('помилки DeepSeek — словами', () => {
    expect(deepSeekAppError({ status: 401 })).toMatchObject({ code: 'AI_KEY_INVALID' })
    expect(deepSeekAppError({ status: 402 })).toMatchObject({ code: 'AI_QUOTA_EXCEEDED' })
    expect(deepSeekAppError({ status: 429 })).toMatchObject({ code: 'AI_QUOTA_EXCEEDED' })
    expect(deepSeekAppError({ status: 400 })).toMatchObject({ code: 'AI_INVALID_RESPONSE' })
    expect(deepSeekAppError(new Error('ECONNRESET'))).toMatchObject({ code: 'AI_UPSTREAM_UNAVAILABLE' })
    const own = new AppError('AI_TOOL_LIMIT', 'x', 422)
    expect(deepSeekAppError(own)).toBe(own)
  })
})

describe('Хто відповідає в чаті', () => {
  const both = { apiKey: 'claude-key', deepSeekKey: 'ds-key' }
  it('вибрано Claude — Claude', () => {
    expect(pickChatProvider({ ...both, chatProvider: 'claude' }, false)).toEqual({ provider: 'claude', key: 'claude-key' })
    expect(() => pickChatProvider({ apiKey: null, deepSeekKey: 'ds-key', chatProvider: 'claude' }, false)).toThrow(/Ключ Anthropic/)
  })
  it('вибрано DeepSeek — DeepSeek; фото й PDF — до Claude', () => {
    expect(pickChatProvider({ ...both, chatProvider: 'deepseek' }, false)).toEqual({ provider: 'deepseek', key: 'ds-key' })
    expect(pickChatProvider({ ...both, chatProvider: 'deepseek' }, true)).toEqual({ provider: 'claude', key: 'claude-key', photoToClaude: true })
    expect(() => pickChatProvider({ apiKey: null, deepSeekKey: 'ds-key', chatProvider: 'deepseek' }, true)).toThrow(/не бачить фото/)
    expect(() => pickChatProvider({ apiKey: 'claude-key', deepSeekKey: null, chatProvider: 'deepseek' }, false)).toThrow(/Ключ DeepSeek не додано/)
  })
})

describe('Витрати місяця окремо', () => {
  it('DeepSeek — за моделлю deepseek-*, усе інше — Claude', () => {
    expect(usageByProvider([
      { model: 'claude-sonnet-5-5', cost_usd: 0.5 },
      { model: 'deepseek-v4-pro', cost_usd: '0.12' },
      { model: 'claude-haiku-5-5', cost_usd: 0.01 },
      { model: null, cost_usd: 0.2 },
    ])).toEqual({ claude: 0.71, deepseek: 0.12 })
    expect(usageByProvider([])).toEqual({ claude: 0, deepseek: 0 })
  })
})
