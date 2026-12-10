import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { AiChatHeader } from './AiChatHeader'
import { AiProviderSettings } from './AiProviderSettings'
import { providerSwitchBlock } from './aiRowSelection'
import type { AiStatus } from './aiApi'

// 10.12.2026, власник: «додай ще DeepSeek V4 Pro, я додам API-ключ, хочу спробувати, як він працює як ШІ-помічник».
const status = (over: Partial<AiStatus> = {}): AiStatus => ({
  enabled: true, model: 'claude-sonnet-5-5' as AiStatus['model'], has_key: true, chat_provider: 'claude', has_deepseek_key: false,
  usage: { cost_usd: 0.5, requests: 3 } as AiStatus['usage'], ...over,
})
const flat = (html: string) => html.replace(/<!-- -->/g, '')
const noop = () => undefined

describe('коли можна перемкнути, хто відповідає в чаті', () => {
  it('DeepSeek — лише з ключем: збереженим або щойно вставленим (його збережемо разом із вибором)', () => {
    expect(providerSwitchBlock(status(), 'deepseek')).toBe('deepseek_key')
    expect(providerSwitchBlock(status(), 'deepseek', '   ')).toBe('deepseek_key')
    expect(providerSwitchBlock(status(), 'deepseek', 'sk-test')).toBeNull()
    expect(providerSwitchBlock(status({ has_deepseek_key: true }), 'deepseek')).toBeNull()
  })
  it('назад на Claude — лише коли є ключ Anthropic', () => {
    expect(providerSwitchBlock(status({ has_key: false }), 'claude')).toBe('claude_key')
    expect(providerSwitchBlock(status(), 'claude')).toBeNull()
  })
})

describe('шапка чату', () => {
  it('власник бачить перемикач Claude / DeepSeek; витрати окремо — лише коли DeepSeek уже працював', () => {
    const html = flat(renderToStaticMarkup(<AiChatHeader status={status()} canConfigure onStatus={noop} />))
    expect(html).toContain('data-ai-provider-switch')
    expect(html).toContain('Claude Sonnet 5.5')
    expect(html).toContain('DeepSeek V4 Pro')
    expect(html).toContain('aria-pressed="true"')
    expect(html).not.toContain('data-ai-cost-split')
    const split = flat(renderToStaticMarkup(<AiChatHeader status={status({ usage: { cost_usd: 0.6, requests: 4, by_provider: { claude: 0.5, deepseek: 0.1 } } as AiStatus['usage'] })} canConfigure onStatus={noop} />))
    expect(split).toContain('Claude $0.50 · DeepSeek $0.10')
  })
  it('касир і менеджер не перемикають — бачать лише, хто відповідає', () => {
    const html = flat(renderToStaticMarkup(<AiChatHeader status={status({ chat_provider: 'deepseek', has_deepseek_key: true })} canConfigure={false} onStatus={noop} />))
    expect(html).not.toContain('data-ai-provider-switch')
    expect(html).toContain('DeepSeek V4 Pro')
    expect(html).not.toContain('Claude Sonnet 5.5')
  })
})

describe('«Налаштування → ШІ»: блок DeepSeek', () => {
  it('власник: вибір, поле ключа, «Перевірити звʼязок» вимкнено, доки немає ключа; пояснення про Claude і Китай', () => {
    const html = flat(renderToStaticMarkup(<AiProviderSettings status={status()} onStatus={noop} canEdit />))
    expect(html).toContain('Хто відповідає в чаті')
    expect(html).toContain('API-ключ DeepSeek')
    expect(html).toContain('type="password"')
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Перевірити звʼязок/)
    expect(html).toContain('завжди робить Claude')
    expect(html).toContain('сервери в Китаї')
    expect(html).not.toContain('Ключ збережено')
  })
  it('ключ збережено — значок, «Перевірити звʼязок» доступна, сам ключ не показується', () => {
    const html = flat(renderToStaticMarkup(<AiProviderSettings status={status({ has_deepseek_key: true })} onStatus={noop} canEdit />))
    expect(html).toContain('Ключ збережено')
    expect(html).not.toMatch(/<button[^>]*disabled=""[^>]*>Перевірити звʼязок/)
    expect(html).toContain('value=""')
  })
  it('не власник — усе вимкнено', () => {
    const html = flat(renderToStaticMarkup(<AiProviderSettings status={status({ has_deepseek_key: true })} onStatus={noop} canEdit={false} />))
    expect((html.match(/<button[^>]*disabled=""/g) ?? []).length).toBe(4)
    expect(html).toMatch(/<input[^>]*disabled=""/)
  })
})
