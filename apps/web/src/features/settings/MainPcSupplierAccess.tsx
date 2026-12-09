import { useCallback, useEffect, useState } from 'react'
import { KeyRound, Trash2 } from 'lucide-react'
import { Button, Input } from '@/components/ui'
import { toast } from '@/components/ui/Toast'
import { desktopBridge, type SupplierAccessAnswer, type SupplierAccessProvider } from '@/lib/desktopBridge'

/**
 * «Налаштування → Постачальники → На цьому ПК» (07.12.2026, пакет 181; слова власника: «програми повинні працювати
 * напряму без версель», «роби роботу без інтернета також»). Доступи постачальників, якими головний ПК ходить до них сам,
 * без сервера: зберігаються лише на цьому компʼютері, зашифровані Windows; назад не показуються (лише початок логіна чи
 * кінець ключа). Перед збереженням постачальник має прийняти доступ — хибний пароль не зберігається.
 * Видно лише на головному ПК і лише власнику (на ПК менеджера й у вебі блоку немає).
 */
const PROVIDERS: Array<{ id: SupplierAccessProvider; title: string; note: string; key?: boolean }> = [
  { id: 'autotechnics', title: 'Автотехнікс', note: 'Введіть логін і пароль Автотехнікса. Прямий пошук, аналоги та завантаження прайсу з api.ad.ua.' },
  { id: 'omega', title: 'Омега', note: 'Ключ API з кабінету Омеги. Прайс та кроси завантажує цей ПК.', key: true },
  { id: 'gpl', title: 'GPL', note: 'Логін і пароль GPL. Прайс завантажується сторінками у фоновому режимі.' },
  { id: 'elit', title: 'Еліт', note: 'Логін і пароль eCAT з доступом eConnector. Знайдені за номером товари залишаються на цьому ПК.' },
]

export const accessErrorText = (error: unknown) => error instanceof Error
  ? error.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
  : 'Не вдалося виконати дію'

const when = (value: string | null) => value ? new Date(value).toLocaleString('uk-UA', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : ''

export function MainPcSupplierAccess({ initialState = null }: { initialState?: SupplierAccessAnswer | null } = {}) {
  const bridge = desktopBridge()?.supplierAccess
  const [state, setState] = useState<SupplierAccessAnswer | null>(initialState)
  const [fields, setFields] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState('')
  const [error, setError] = useState<{ provider: string; message: string } | null>(null)
  const [loadError, setLoadError] = useState(false)

  const load = useCallback(async () => {
    if (!bridge) return
    try { setState(await bridge.status()); setLoadError(false) } catch { setLoadError(true) }
  }, [bridge])
  useEffect(() => { void load() }, [load])

  useEffect(() => {
    if (!bridge || !state?.main_till || !state.providers.some(row => row.saved)) return
    const timer = setInterval(() => { if (!busy && !document.hidden) void load() }, 30_000)
    return () => clearInterval(timer)
  }, [bridge, state, load, busy])

  if (bridge && loadError && !state) return <p role="alert">Не вдалося прочитати налаштування цього ПК. Відкрийте розділ повторно на головній касі під власником.</p>
  if (!bridge || !state?.main_till) return null
  const field = (name: string) => fields[name] ?? ''
  const setField = (name: string, value: string) => setFields(current => ({ ...current, [name]: value }))

  async function save(provider: SupplierAccessProvider, isKey: boolean) {
    if (!bridge || busy) return
    setError(null)
    setBusy(provider)
    try {
      setState(await bridge.save(isKey
        ? { provider, key: field(provider + ':key') }
        : { provider, login: field(provider + ':login'), password: field(provider + ':password') }))
      setFields(current => ({ ...current, [provider + ':key']: '', [provider + ':password']: '' }))
      toast.success('Доступ перевірено й збережено на цьому ПК')
    } catch (error) {
      setError({ provider, message: accessErrorText(error) })
      setFields(current => ({ ...current, [provider + ':key']: '', [provider + ':password']: '' }))
    }
    finally { setBusy('') }
  }
  async function remove(provider: SupplierAccessProvider) {
    if (!bridge || busy) return
    setError(null)
    setBusy(provider)
    try { setState(await bridge.remove({ provider })); toast.success('Доступ прибрано з цього ПК') }
    catch (error) { toast.error(accessErrorText(error)) }
    finally { setBusy('') }
  }

  return (
    <div className="mb-4 rounded-xl border border-gray-200 bg-white p-4" data-main-pc-supplier-access>
      <div className="flex items-center gap-2 text-sm font-semibold text-gray-900"><KeyRound size={15} className="text-yellow-600" /> На цьому ПК — прямий вхід без Vercel</div>
      <p className="mt-1 text-xs text-gray-500">
        Ці поля підключають головний ПК безпосередньо до постачальників. Доступ зберігається лише тут, зашифрований Windows,
        і назад не показується. Перед збереженням постачальник перевіряє логін або ключ.
      </p>
      {!state.protected_storage && <p className="mt-2 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">Шифрування Windows на цьому ПК недоступне — зберегти доступ не вийде.</p>}
      <div className="mt-3 space-y-3">
        {PROVIDERS.map(provider => {
          const saved = state.providers.find(row => row.provider === provider.id)
          const isBusy = busy === provider.id
          const ready = provider.key ? field(provider.id + ':key').trim().length >= 8 : field(provider.id + ':login').trim() !== '' && field(provider.id + ':password').length >= 4
          return (
            <div key={provider.id} className="rounded-lg border border-gray-100 p-3" data-access-provider={provider.id}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-sm font-semibold text-gray-800">{provider.title}</div>
                <div className="text-xs text-gray-500">
                  {saved?.saved ? <>Збережено{saved.hint ? ` (${saved.hint})` : ''}{saved.saved_at ? `, ${when(saved.saved_at)}` : ''}</> : 'Не збережено'}
                </div>
              </div>
              <p className="mt-0.5 text-xs text-gray-500">{provider.note}</p>
              {provider.id === 'autotechnics' && saved?.saved && (state.live.last_error
                ? <p className="mt-1 text-xs text-red-600">Остання спроба {when(state.live.last_error_at)}: {state.live.last_error}</p>
                : state.live.last_ok_at ? <p className="mt-1 text-xs text-emerald-700">Відповідав {when(state.live.last_ok_at)}</p> : null)}
              {saved?.saved && state.feeds?.[provider.id] && <p className={state.feeds[provider.id].error ? 'text-xs text-amber-800' : 'text-xs text-emerald-700'}>{state.feeds[provider.id].message}</p>}
              {error?.provider === provider.id && <p role="alert" className="mt-1 text-xs text-red-700">{error.message}</p>}
              <div className="mt-2 flex flex-wrap items-end gap-2" onKeyDown={event => {
                if (event.key === 'Enter' && event.target instanceof HTMLInputElement) {
                  event.preventDefault()
                  if (ready && !busy && state.protected_storage) void save(provider.id, Boolean(provider.key))
                }
              }}>
                {provider.key
                  ? <div className="w-full sm:w-64"><Input type="password" autoComplete="off" placeholder="Ключ API" value={field(provider.id + ':key')} onChange={event => setField(provider.id + ':key', event.target.value)} /></div>
                  : <>
                      <div className="w-full sm:w-44"><Input autoComplete="off" placeholder="Логін" value={field(provider.id + ':login')} onChange={event => setField(provider.id + ':login', event.target.value)} /></div>
                      <div className="w-full sm:w-44"><Input type="password" autoComplete="new-password" placeholder="Пароль" value={field(provider.id + ':password')} onChange={event => setField(provider.id + ':password', event.target.value)} /></div>
                    </>}
                <Button type="button" size="sm" disabled={!ready || !!busy || !state.protected_storage} loading={isBusy} onClick={() => { void save(provider.id, Boolean(provider.key)) }}>
                  {saved?.saved ? 'Замінити' : 'Перевірити й зберегти'}
                </Button>
                {saved?.saved && (
                  <Button type="button" size="sm" variant="ghost" icon={<Trash2 size={13} />} disabled={!!busy} onClick={() => { void remove(provider.id) }}>Прибрати</Button>
                )}
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}
