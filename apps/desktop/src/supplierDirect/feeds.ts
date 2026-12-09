import { setImmediate as yieldLoop } from 'node:timers/promises'
import { autotechnicsLogin, AUTOTECHNICS_BASE, numberCode, SupplierError } from './autotechnics'
import { GPL_BASE, gplLogin, OMEGA_BASE } from './verify'
import { createRowScanner, gplOffer, omegaOffer, priceRowToOffer, type GplItem, type OfferRow, type OmegaItem } from './feedRows'
import type { ProviderAccess } from './accessStore'

export type Page = { rows: OfferRow[]; total: number; last: boolean; size: number }

export async function readPage(provider: 'omega' | 'gpl', access: ProviderAccess, page: number,
  session: { token?: string }, fetchImpl: typeof fetch = fetch): Promise<Page> {
  const omega = provider === 'omega'
  const common = { redirect: 'error' as const, signal: AbortSignal.timeout(60_000) }
  let response: Response
  if (omega && 'key' in access) {
    response = await fetchImpl(OMEGA_BASE + '/product/pricelist/paged', {
      ...common, method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ From: page - 1, Count: 1000, AddSupplierRests: false, IsPrepay: false, Key: access.key }),
    })
  } else if (!omega && 'login' in access) {
    session.token ??= await gplLogin(access, fetchImpl)
    response = await fetchImpl(GPL_BASE + '/api/v2/prices?page=' + page + '&perPage=100&priceDelimiter=.', {
      ...common, method: 'GET', headers: { Accept: 'application/json', Authorization: 'Bearer ' + session.token },
    })
    if (response.status === 401) session.token = undefined
  } else throw new Error('Невірний тип підключення')
  if (!response.ok) throw new SupplierError('Прайс недоступний (код ' + response.status + ')', response.status)
  const data = await response.json() as { Result?: OmegaItem[]; Total?: number; Success?: boolean; data?: GplItem[]; meta?: { total?: number; lastPage?: number }; success?: boolean }
  const total = Number(omega ? data.Total : data.meta?.total)
  const lastPage = omega ? Math.ceil(total / 1000) : Number(data.meta?.lastPage)
  const list = omega ? data.Result : data.data
  if (data.Success === false || data.success === false || !Array.isArray(list) || !list.length ||
      !Number.isSafeInteger(total) || total <= 0 || !Number.isSafeInteger(lastPage) || lastPage < page) throw new Error('Неповна сторінка прайсу')
  // The job cursor starts at one. Omega's From starts at zero, unlike GPL.
  if (omega && list.length !== Math.min(1000, total - (page - 1) * 1000)) throw new Error('Неповна сторінка прайсу')
  const rows = list.map(item => omega ? omegaOffer(item as OmegaItem, n => n) : gplOffer(item as GplItem))
    .filter((row): row is OfferRow => row !== null)
  return { rows, total, last: page === lastPage, size: list.length }
}

export async function downloadPrice(access: { login: string; password: string }, write: (rows: OfferRow[]) => void,
  active: () => boolean, fetchImpl: typeof fetch = fetch): Promise<number> {
  const token = await autotechnicsLogin(access, fetchImpl)
  const post = (route: string, body: string, timeout: number) => fetchImpl(AUTOTECHNICS_BASE + '/api/v2/ecom/' + route, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(timeout),
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: 'Bearer ' + token }, body,
  })
  const response = await post('location/list', '{"page":1}', 20_000)
  if (!response.ok) throw new Error('Не вдалося отримати склади')
  const json = await response.json() as { data?: { rows?: Array<{ code?: string; name2?: string }> } }
  const warehouses = new Map<string, string>()
  for (const row of json.data?.rows ?? []) {
    const code = String(row.code ?? '').trim()
    if (!code) continue
    warehouses.set(numberCode(code), code)
    if (row.name2) warehouses.set(numberCode(row.name2), code)
  }
  if (!warehouses.size || !active()) throw new Error('Немає підтверджених складів')
  const price = await post('item/item-data', '{}', 660_000)
  if (!price.ok || !price.body) throw new Error('Прайс не отримано')
  const decoder = new TextDecoder()
  let count = 0, failed = false
  const pending: OfferRow[] = []
  const scanner = createRowScanner(row => {
    const item = priceRowToOffer(row, warehouses)
    if (item) pending.push(item)
  }, () => { failed = true })
  for await (const bytes of price.body as unknown as AsyncIterable<Uint8Array>) {
    if (!active()) throw new Error('Підключення змінено')
    scanner.push(decoder.decode(bytes, { stream: true }))
    if (pending.length >= 500) {
      count += pending.length
      write(pending.splice(0))
      await yieldLoop()
    }
  }
  scanner.push(decoder.decode())
  if (!scanner.complete() || failed || !active() || !(count + pending.length)) throw new Error('Обірваний прайс')
  if (pending.length) write(pending)
  return count + pending.length
}
