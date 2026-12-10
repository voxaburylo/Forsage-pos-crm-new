import type { ReactNode } from 'react'
import { Sparkles } from 'lucide-react'
import { toast } from '@/components/ui/Toast'
import { aiApi, type AiStatus } from './aiApi'
import { AI_CHAT_PROVIDERS, AI_PROVIDER_LABELS, AI_PROVIDER_SHORT, type AiChatProvider } from './aiProviders'
import { chatProviderOf, providerSwitchBlock } from './aiRowSelection'

/**
 * Шапка ШІ-помічника. Винесено з AiAssistantPage.tsx 10.12.2026 (правило ділити великі файли) разом із вибором
 * «хто відповідає»: Claude Sonnet 5.5 чи DeepSeek V4 Pro (слово власника: «додай DeepSeek V4 Pro, хочу спробувати»).
 * Перемикає лише власник/адміністратор; решта бачить, хто відповідає. Витрати місяця — окремо, якщо працював DeepSeek.
 */
export function AiChatHeader({ status, canConfigure, onStatus, children }: {
  status: AiStatus | null
  canConfigure: boolean
  onStatus: (next: AiStatus) => void
  children?: ReactNode
}) {
  const current = chatProviderOf(status)
  const split = status?.usage.by_provider

  async function choose(next: AiChatProvider) {
    if (!status || next === current) return
    const block = providerSwitchBlock(status, next)
    if (block) { toast.warning(`Спершу додайте ключ ${block === 'deepseek_key' ? 'DeepSeek' : 'Anthropic'} у Налаштування → ШІ.`); return }
    try {
      const { data } = await aiApi.saveConfig({ chat_provider: next })
      onStatus({ ...status, chat_provider: data.chat_provider ?? next })
      toast.success(`Тепер відповідає ${AI_PROVIDER_LABELS[next]}`)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Не вдалося перемкнути помічника')
    }
  }

  return (
    <div className="mb-3 flex flex-wrap items-center justify-between gap-2" data-ai-chat-header>
      <div className="flex items-center gap-2">
        <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-purple-500 to-blue-500">
          <Sparkles size={18} className="text-white" />
        </div>
        <div>
          <p className="text-sm font-bold text-gray-800">Помічник</p>
          {canConfigure && status ? (
            <div className="mt-0.5 inline-flex rounded-lg border border-gray-200 bg-gray-50 p-0.5" role="group" aria-label="Хто відповідає в чаті" data-ai-provider-switch>
              {AI_CHAT_PROVIDERS.map(provider => (
                <button key={provider} type="button" onClick={() => void choose(provider)} aria-pressed={provider === current}
                  className={`rounded-md px-2 py-0.5 text-[11px] font-semibold ${provider === current ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-500 hover:text-gray-800'}`}>
                  {AI_PROVIDER_LABELS[provider]}
                </button>
              ))}
            </div>
          ) : (
            <p className="text-[11px] text-gray-400">{AI_PROVIDER_LABELS[current]}</p>
          )}
        </div>
      </div>
      <div className="flex items-center gap-3">
        {status && (
          <div className="text-right">
            <p className="text-[11px] text-gray-400">Витрати за місяць</p>
            <p className="text-sm font-bold text-gray-700">≈ ${status.usage.cost_usd.toFixed(4)}</p>
            {split && split.deepseek > 0 && (
              <p className="text-[10px] text-gray-400" data-ai-cost-split>
                {AI_PROVIDER_SHORT.claude} ${split.claude.toFixed(2)} · {AI_PROVIDER_SHORT.deepseek} ${split.deepseek.toFixed(2)}
              </p>
            )}
          </div>
        )}
        {children}
      </div>
    </div>
  )
}
