import { cleanAccess, DIRECT_PROVIDERS, type AccessStatus, type DirectProvider, type ProviderAccess, type SupplierAccessStore } from './accessStore'
import type { DirectSearchState } from './liveSearch'

/**
 * Команди «Налаштування → Постачальники → На цьому ПК» (07.12.2026, пакет 181). Лише на ГОЛОВНОМУ ПК і лише власнику:
 * доступи живуть на цьому компʼютері, тож у мережу (ПК менеджера) і у веб ці команди не передаються
 * (lan/localNetwork.ts isLanProxyChannel, security/desktopAuthorization.ts).
 */
export const SUPPLIER_ACCESS_PREFIX = 'desktop:supplier-access:'
export const SUPPLIER_ACCESS_STATUS = SUPPLIER_ACCESS_PREFIX + 'status'
export const SUPPLIER_ACCESS_SAVE = SUPPLIER_ACCESS_PREFIX + 'save'
export const SUPPLIER_ACCESS_REMOVE = SUPPLIER_ACCESS_PREFIX + 'remove'

export interface SupplierAccessAnswer {
  main_till: boolean
  /** Шифрування Windows доступне — інакше зберегти не вийде. */
  protected_storage: boolean
  providers: AccessStatus[]
  /** Живий пошук Автотехнікса з цього ПК: коли востаннє вдався і остання помилка. */
  feeds?: Record<string, { message: string; error?: boolean }>
  live: DirectSearchState
}

export interface SupplierAccessChannelDeps {
  handle: (channel: string, handler: (event: unknown, input: unknown) => unknown) => void
  session: () => { role: string }
  isMainTill: () => boolean
  store: () => SupplierAccessStore | null
  verify: (provider: DirectProvider, access: ProviderAccess) => Promise<void>
  feeds?: () => SupplierAccessAnswer['feeds']
  live: () => DirectSearchState
  /** Доступ змінився — живий пошук забуває старий вхід і збережені відповіді. */
  changed: (provider: DirectProvider) => void
  onEvent?: (event: string, details: Record<string, unknown>) => void
}

const providerOf = (input: unknown): DirectProvider => {
  const provider = (input as { provider?: unknown } | null)?.provider
  if (typeof provider !== 'string' || !(DIRECT_PROVIDERS as readonly string[]).includes(provider)) throw new Error('Невідомий постачальник')
  return provider as DirectProvider
}

export function registerSupplierAccessChannels(deps: SupplierAccessChannelDeps): void {
  const owner = () => {
    const session = deps.session()
    if (session.role !== 'owner') throw new Error('Доступи постачальників змінює лише власник')
  }
  const answer = (): SupplierAccessAnswer => {
    const store = deps.isMainTill() ? deps.store() : null
    return { main_till: deps.isMainTill(), protected_storage: store?.available() ?? false, providers: store?.status() ?? [], live: deps.live(), ...(store && deps.feeds ? { feeds: deps.feeds() } : {}) }
  }
  const requireStore = () => {
    if (!deps.isMainTill()) throw new Error('Доступи постачальників зберігаються лише на головному ПК')
    const store = deps.store()
    if (!store) throw new Error('Програма ще не готова — спробуйте за хвилину')
    return store
  }
  deps.handle(SUPPLIER_ACCESS_STATUS, () => { owner(); return answer() })
  deps.handle(SUPPLIER_ACCESS_SAVE, async (_event, input) => {
    owner()
    const store = requireStore()
    const provider = providerOf(input)
    const access = cleanAccess(provider, input)
    if (!store.available()) throw new Error('Захищене сховище Windows недоступне — доступи не збережено')
    // Спершу постачальник має прийняти доступ: хибний пароль не зберігаємо.
    await deps.verify(provider, access)
    owner()
    if (requireStore() !== store) throw new Error('Змінився режим роботи. Перевірте вхід повторно.')
    store.save(provider, access)
    deps.changed(provider)
    deps.onEvent?.('supplier-access-saved', { provider })
    return answer()
  })
  deps.handle(SUPPLIER_ACCESS_REMOVE, (_event, input) => {
    owner()
    const store = requireStore()
    const provider = providerOf(input)
    store.remove(provider)
    deps.changed(provider)
    deps.onEvent?.('supplier-access-removed', { provider })
    return answer()
  })
}
