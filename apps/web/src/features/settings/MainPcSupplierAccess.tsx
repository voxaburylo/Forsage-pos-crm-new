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
  { id: 'autotechnics', title: 'Автотехнікс', note: 'Живий пошук за номером у бланку замовлення — свіжа ціна й залишок без сервера.' },
  { id: 'omega', title: 'Омега', note: 'Зберігається наперед: оновлення копії прайсу з цього ПК — наступним пакетом.', key: true },
  { id: 'gpl', title: 'GPL', note: 'Зберігається наперед: оновлення копії прайсу з цього ПК — наступним пакетом.' },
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

  const load = useCallback(async () => {
    if (!bridge) return
    try { setState(await bridge.status()) } catch { setState(null) }
  }, [bridge])
  useEffect(() => { void load() }, [load])

  if (!bridge || !state?.main_till) return null
  const field = (name: string) => fields[name] ?? ''
  const setField = (name: string, value: string) => setFields(current => ({ ...current, [name]: value }))

  async function save(provider: SupplierAccessProvider, isKey: boolean) {
    if (!bridge) return
    setBusy(provider)
    try {
      setState(await bridge.save(isKey
        ? { provider, key: field(provider + ':key') }
        : { provider, login: field(provider + ':login'), password: field(provider + ':password') }))
      setFields(current => ({ ...current, [provider + ':key']: '', [provider + ':password']: '' }))
      toast.success('Доступ перевірено й збережено на цьому ПК')
    } catch (error) { toast.error(accessErrorText(error)) }
    finally { setBusy('') }
  }
  async function remove(provider: SupplierAccessProvider) {
    if (!bridge) return
    setBusy(provider)
    try { setState(await bridge.remove({ provider })); toast.success('Доступ прибрано з цього ПК') }
    catch (error) { toast.error(accessErrorText(error)) }
    finally { setBusy('') }
  }

  return (
    <div className="mb-4 rounded-xl border border-gray-200 bg-white p-4" data-main-pc-supplier-access>
      <div className="flex items-center gap-2 text-sm font-semibold text-gray-900"><KeyRound size={15} className="text-yellow-600" /> На цьому ПК — без сервера</div>
      <p className="mt-1 text-xs text-gray-500">
        Головний ПК ходить до постачальників сам, коли сервера немає. Доступ зберігається лише тут, зашифрований Windows,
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
              <div className="mt-2 flex flex-wrap items-end gap-2">
                {provider.key
                  ? <Input type="password" autoComplete="off" placeholder="Ключ API" value={field(provider.id + ':key')} onChange={event => setField(provider.id + ':key', event.target.value)} className="w-64" />
                  : <>
                      <Input autoComplete="off" placeholder="Логін" value={field(provider.id + ':login')} onChange={event => setField(provider.id + ':login', event.target.value)} className="w-44" />
                      <Input type="password" autoComplete="new-password" placeholder="Пароль" value={field(provider.id + ':password')} onChange={event => setField(provider.id + ':password', event.target.value)} className="w-44" />
                    </>}
                <Button size="sm" disabled={!ready || isBusy || !state.protected_storage} loading={isBusy} onClick={() => { void save(provider.id, Boolean(provider.key)) }}>
                  {saved?.saved ? 'Замінити' : 'Перевірити й зберегти'}
                </Button>
                {saved?.saved && (
                  <Button size="sm" variant="ghost" icon={<Trash2 size={13} />} disabled={isBusy} onClick={() => { void remove(provider.id) }}>Прибрати</Button>
                )}
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}
