import { z } from 'zod'
import { AppError } from '../middleware/errorHandler.js'
import { logger } from '../lib/logger.js'

/**
 * Бронь товару — на сайт (27.11.2026). Сайт підтвердив контракт:
 *   `products.reserved.set { replace_all, items: [{ program_product_id, qty }] }` — до 1000 позицій за виклик;
 *   зміни — одразу, повний список — раз на 3–10 хв, не частіше разу на хвилину.
 * Сайт сам рахує вільний залишок = залишок − бронь. У базі сайту напряму нічого не змінюємо — лише цей виклик шлюзу.
 * Бронь рахує каса (siteReserveFeed на касі) і віддає з «я на зв'язку»; сервер лише передає.
 */
export const SITE_RESERVE_CHUNK = 1000
export const SITE_RESERVE_FULL_MIN_MS = 60_000

const itemSchema = z.object({ program_product_id: z.string().uuid(), qty: z.number().finite().min(0).max(1_000_000) })
export const siteReservePushSchema = z.object({ mode: z.enum(['full', 'changes']), items: z.array(itemSchema).max(50_000) })
export type SiteReservePush = z.infer<typeof siteReservePushSchema>
export type SiteReserveItem = z.infer<typeof itemSchema>
/** ok — сайт прийняв; skipped — звʼязок із сайтом не налаштовано (нема куди слати); retry — повторити пізніше. */
export type SiteReserveOutcome = 'ok' | 'skipped' | 'retry'

type Gateway = (action: string, params: Record<string, unknown>) => Promise<unknown>
const defaultGateway: Gateway = async (action, params) => (await import('./siteGatewayService.js')).callSiteGateway(action, params)

const round = (qty: number) => Math.round(qty * 1000) / 1000

/** Порції по 1000. Повний список: перша порція замінює все на сайті (і порожня — знімає всі броні), решта додає. */
export function reserveCalls(push: SiteReservePush): Array<{ replace_all: boolean; items: SiteReserveItem[] }> {
  const items = push.items.map(item => ({ program_product_id: item.program_product_id, qty: round(item.qty) }))
  const calls: Array<{ replace_all: boolean; items: SiteReserveItem[] }> = []
  for (let start = 0; start < items.length || (start === 0 && push.mode === 'full'); start += SITE_RESERVE_CHUNK) {
    calls.push({ replace_all: push.mode === 'full' && start === 0, items: items.slice(start, start + SITE_RESERVE_CHUNK) })
    if (!items.length) break
  }
  return calls
}

const lastFullAt = new Map<string, number>()

/** Передати бронь каси на сайт. Ніколи не кидає: «я на зв'язку» каси не має падати через сайт. */
export async function forwardSiteReserves(tenantId: string, raw: unknown, deps: { gateway?: Gateway; now?: () => number } = {}): Promise<SiteReserveOutcome> {
  const parsed = siteReservePushSchema.safeParse(raw)
  if (!parsed.success) return 'skipped'
  const push = parsed.data
  const now = (deps.now ?? Date.now)()
  // Сайт просить повний список не частіше разу на хвилину; каса повторить із наступним «я на зв'язку».
  if (push.mode === 'full' && now - (lastFullAt.get(tenantId) ?? -Infinity) < SITE_RESERVE_FULL_MIN_MS) return 'retry'
  if (push.mode === 'changes' && !push.items.length) return 'ok'
  try {
    for (const call of reserveCalls(push)) await (deps.gateway ?? defaultGateway)('products.reserved.set', call)
    if (push.mode === 'full') lastFullAt.set(tenantId, now)
    return 'ok'
  } catch (error) {
    const code = error instanceof AppError ? error.code : undefined
    if (code === 'SITE_GATEWAY_NOT_CONFIGURED') return 'skipped'
    logger.warn({ code }, '[site-reserves] products.reserved.set failed')
    return 'retry'
  }
}

/** Для тестів. */
export function resetSiteReserveThrottle(): void { lastFullAt.clear() }
