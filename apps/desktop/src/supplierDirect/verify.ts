import { elitList } from './elit'
import { autotechnicsLogin, SupplierError, type FetchImpl } from './autotechnics'
import type { DirectProvider, ProviderAccess } from './accessStore'

/**
 * Перевірка доступу перед збереженням на головному ПК (07.12.2026, пакет 181): ОДИН запит до постачальника —
 * вхід (Автотехнікс, GPL) або дані облікового запису (Омега). Неправильний пароль не зберігаємо, щоб потім бланк мовчки
 * не показував порожньо. Адреси й правила — як на сервері (supplierAutotechnics.ts, supplierGpl.ts, supplierApiService.ts).
 */
export const OMEGA_BASE = 'https://public.omega.page/public/api/v1.0'
export const GPL_BASE = 'https://back.online.gpl.ua'

export async function gplLogin(access: { login: string; password: string }, fetchImpl: FetchImpl): Promise<string> {
  let response: Response
  try {
    response = await fetchImpl(GPL_BASE + '/api/v2/auth/login', { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(20_000),
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' }, body: JSON.stringify({ login: access.login, password: access.password }) })
  } catch { throw new SupplierError('GPL не відповів (немає інтернету чи він зайнятий)', 502) }
  const json = await response.json().then(value => value as { success?: boolean; message?: unknown; data?: { token?: unknown } }, () => null)
  if (response.status === 401 || response.status === 403) throw new SupplierError('GPL не прийняв логін або пароль', 422)
  if (response.status === 429) throw new SupplierError('GPL просить зачекати (забагато запитів)', 429)
  if (!response.ok || !json || json.success === false) throw new SupplierError('GPL відхилив запит (код ' + response.status + ')', 502)
  if (typeof json.data?.token !== 'string' || !json.data.token) throw new SupplierError('GPL не видав доступ', 422)
  return json.data.token
}

async function omegaAccount(key: string, fetchImpl: FetchImpl): Promise<void> {
  let response: Response
  try {
    response = await fetchImpl(OMEGA_BASE + '/profile/account', { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(20_000),
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ Key: key }) })
  } catch { throw new SupplierError('Омега не відповіла (немає інтернету чи вона зайнята)', 502) }
  const json = await response.json().then(value => value as { Success?: boolean; Errors?: Array<{ Description?: string; Error?: string }> }, () => null)
  if (!response.ok || !json) throw new SupplierError(`Омега відповіла з помилкою (код ${response.status}). Перевірте ключ.`, 502)
  if (json.Success !== true && !(json.Success === undefined && (json as { Data?: unknown }).Data)) throw new SupplierError('Омега не підтвердила доступ. Перевірте ключ і підписку.', 422)
}

export async function verifyAccess(provider: DirectProvider, access: ProviderAccess, fetchImpl: FetchImpl = fetch): Promise<void> {
  if (provider === 'omega') {
    if (!('key' in access)) throw new Error('Для Омеги потрібен ключ')
    return omegaAccount(access.key, fetchImpl)
  }
  if (!('login' in access)) throw new Error('Потрібні логін і пароль')
  if (provider === 'gpl') { await gplLogin(access, fetchImpl); return }
  if (provider === 'elit') { await elitList(access, [], fetchImpl, 20_000); return }
  await autotechnicsLogin(access, fetchImpl)
}
