import { useState } from 'react'
import { Button } from '@/components/ui'
import { toast } from '@/components/ui/Toast'
import { aiApi, type AiStatus } from './aiApi'
import { AI_CHAT_PROVIDERS, AI_PROVIDER_LABELS, type AiChatProvider } from './aiProviders'
import { chatProviderOf, providerSwitchBlock } from './aiRowSelection'

/**
 * 10.12.2026, власник: «додай DeepSeek V4 Pro, я додам API-ключ, хочу спробувати, як він працює як ШІ-помічник».
 * Окремий блок у «Налаштування → ШІ» (новий блок — окремим файлом): хто відповідає в чаті, ключ DeepSeek і перевірка
 * звʼязку. Ключ вводить лише власник; зберігається зашифрованим на сервері й назад не показується.
 */
export function AiProviderSettings({ status, onStatus, canEdit }: {
  status: AiStatus | null
  onStatus: (next: AiStatus) => void
  canEdit: boolean
}) {
  const [key, setKey] = useState('')
  const [saving, setSaving] = useState(false)
  const [testing, setTesting] = useState(false)
  const current = chatProviderOf(status)
  const split = status?.usage.by_provider

  async function save(body: { chat_provider?: AiChatProvider; deepseek_api_key?: string }, done: string) {
    if (!status) return
    setSaving(true)
    try {
      const { data } = await aiApi.saveConfig(body)
      onStatus({ ...status, chat_provider: data.chat_provider ?? status.chat_provider, has_deepseek_key: data.has_deepseek_key ?? status.has_deepseek_key })
      if (body.deepseek_api_key) setKey('')
      toast.success(done)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Не вдалося зберегти')
    } finally {
      setSaving(false)
    }
  }

  function choose(next: AiChatProvider) {
    if (!status || next === current) return
    const block = providerSwitchBlock(status, next, key)
    if (block === 'deepseek_key') { toast.warning('Спершу вставте ключ DeepSeek.'); return }
    if (block === 'claude_key') { toast.warning('Спершу додайте ключ Anthropic вище.'); return }
    // Ключ вставили, але не зберегли — зберігаємо разом із вибором, щоб DeepSeek не лишився без ключа.
    const typed = next === 'deepseek' && key.trim() ? { deepseek_api_key: key.trim() } : {}
    void save({ chat_provider: next, ...typed }, `Тепер у чаті відповідає ${AI_PROVIDER_LABELS[next]}`)
  }

  async function test() {
    setTesting(true)
    try {
      await aiApi.test(key.trim() ? { api_key: key.trim(), provider: 'deepseek' } : { provider: 'deepseek' })
      toast.success('Звʼязок з DeepSeek працює ✓')
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Ключ DeepSeek не працює')
    } finally {
      setTesting(false)
    }
  }

  return (
    <div className="space-y-3 border-t border-gray-100 pt-4" data-ai-provider-settings>
      <div>
        <p className="text-sm font-medium text-gray-700">Хто відповідає в чаті</p>
        <div className="mt-1.5 inline-flex rounded-lg border border-gray-200 bg-gray-50 p-0.5" role="group" aria-label="Хто відповідає в чаті">
          {AI_CHAT_PROVIDERS.map(provider => (
            <button key={provider} type="button" disabled={!canEdit || saving} onClick={() => choose(provider)} aria-pressed={provider === current}
              className={`rounded-md px-3 py-1.5 text-sm font-semibold ${provider === current ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-500 hover:text-gray-800'} disabled:cursor-not-allowed`}>
              {AI_PROVIDER_LABELS[provider]}
            </button>
          ))}
        </div>
        <p className="mt-1.5 text-xs text-gray-400">
          Фото, накладні з фото, VIN з фото, фонові задачі й тексти сайту завжди робить Claude. Розмови з DeepSeek ідуть на його сервери в Китаї.
        </p>
      </div>

      <div>
        <div className="mb-1 flex items-center gap-2">
          <label htmlFor="ai-deepseek-key" className="text-sm font-medium text-gray-700">API-ключ DeepSeek</label>
          {status?.has_deepseek_key && <span className="rounded-full bg-green-50 px-2 py-0.5 text-[11px] font-semibold text-green-600">Ключ збережено</span>}
        </div>
        <input id="ai-deepseek-key" type="password" value={key} onChange={event => setKey(event.target.value)} disabled={!canEdit}
          placeholder={status?.has_deepseek_key ? '•••••••••• (лишіть порожнім, щоб не змінювати)' : 'sk-...'}
          className="w-full rounded-lg border border-gray-200 px-3 py-2.5 font-mono text-sm focus:outline-none focus:ring-2 focus:ring-accent" />
        <p className="mt-1 text-xs text-gray-400">
          Ключ і баланс:{' '}
          <a href="https://platform.deepseek.com/api_keys" target="_blank" rel="noreferrer" className="text-blue-500 underline">platform.deepseek.com</a>.
          Ціна за мільйон токенів (запит / відповідь): DeepSeek V4 Pro — $1,32 / $3,96, поза годинами пік удвічі менше
          (лічильник рахує повну ціну); Claude Sonnet 5.5 — $2 / $10.
        </p>
      </div>

      <div className="flex flex-wrap gap-2">
        <Button type="button" onClick={() => void save({ deepseek_api_key: key.trim() }, 'Ключ DeepSeek збережено')} loading={saving} disabled={!canEdit || !key.trim()}>
          Зберегти ключ DeepSeek
        </Button>
        <Button type="button" variant="secondary" onClick={() => void test()} loading={testing} disabled={!canEdit || (!key.trim() && !status?.has_deepseek_key)}>
          Перевірити звʼязок
        </Button>
      </div>

      {split && (split.claude > 0 || split.deepseek > 0) && (
        <div className="flex items-center justify-between rounded-lg bg-gray-50 px-3 py-2 text-xs text-gray-500" data-ai-cost-split>
          <span>Цього місяця окремо</span>
          <span className="font-bold text-gray-700">Claude ≈ ${split.claude.toFixed(4)} · DeepSeek ≈ ${split.deepseek.toFixed(4)}</span>
        </div>
      )}
    </div>
  )
}
