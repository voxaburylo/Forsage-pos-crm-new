import { createHash } from 'node:crypto'
import { z } from 'zod'
import { pool } from '../db/pg.js'
import { AppError } from '../middleware/errorHandler.js'
import { touchWebPresence } from './tillLinkService.js'
import { MAX_RPC_BYTES, RPC_UNCLAIMED_WAIT_MS, RPC_WAIT_MS, sendToTill } from './tillRpcService.js'
import { wakeTill, type TillWake } from './tillWake.js'

/**
 * 04.12.2026 (власник: «ПК менеджера знову відлетів… так, роби автоперехід через інтернет»).
 *
 * ПК менеджера працює з головним ПК напряму, у локальній мережі, і так лишається. Але варто йому опинитися в іншій
 * мережі (інший Wi-Fi, роздача з телефона) — звʼязку немає зовсім. Тепер у такому разі він надсилає ТІ САМІ запечатані
 * запити через сервер. Сервер тут — лише листоноша:
 *   • запит запечатано кодом підключення двох ПК (AES-256-GCM); коду на сервері немає, прочитати чи змінити запит він не може;
 *   • кому передати — сервер дізнається з «номера передачі»: числа, яке обидва ПК обчислюють із того самого коду
 *     (сам код із нього не відновити). Головний ПК повідомляє номер серверу своїм ключем; у базі лежить лише його хеш;
 *   • вхід працівника, його права й кожну дію, як і раніше, перевіряє головний ПК у своїй базі.
 * Запит їде тим самим шляхом, що й запити вебу (till_rpc): каса забирає його своїм ключем і повертає відповідь.
 */
export const LAN_RELAY_CHANNEL = 'desktop:lan:relay'
/** У запиту передачі немає працівника з вебу: хто діє, записано всередині запечатаного пакета й відомо лише головному ПК. */
export const LAN_RELAY_NOBODY = '00000000-0000-0000-0000-000000000000'
const RELAY_ID = /^[a-f0-9]{64}$/
const hash = (relayId: string) => createHash('sha256').update(relayId).digest('hex')
const uuid = z.string().guid()

const hex32 = z.string().regex(/^[a-f0-9]{32}$/)
/** Запечатаний пакет двох ПК: сервер перевіряє лише форму, вміст йому недоступний. */
const envelope = z.object({
  version: z.literal(1), hubNonce: hex32, requestId: hex32, deadline: z.number().int().positive(),
  iv: z.string().min(16).max(24), data: z.string().max(MAX_RPC_BYTES), tag: z.string().min(22).max(32),
}).strict()
export const lanRelayRequestSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('bootstrap') }).strict(),
  z.object({ kind: z.literal('secure'), wire: envelope }).strict(),
])

export function isLanRelayId(value: unknown): value is string {
  return typeof value === 'string' && RELAY_ID.test(value)
}

/**
 * Головний ПК повідомляє свій номер передачі (або null — «через інтернет до мене не можна»: він більше не головний,
 * код підключення замінено). Викликається з «я на звʼязку» ключем самого ПК.
 */
export async function registerLanRelay(tenantId: string, deviceId: string, relayId: unknown): Promise<'ok'> {
  if (!uuid.safeParse(deviceId).success) throw new AppError('VALIDATION_ERROR', 'Некоректний ідентифікатор каси', 422)
  if (relayId === null) {
    await pool.query('UPDATE till_devices SET lan_relay_hash = NULL WHERE tenant_id = $1 AND device_id = $2', [tenantId, deviceId])
    return 'ok'
  }
  if (!isLanRelayId(relayId)) throw new AppError('VALIDATION_ERROR', 'Некоректний номер передачі', 422)
  const value = hash(relayId)
  // Той самий код підключення міг лишитись за старим записом цього ж магазину (базу каси відновили на іншому ПК).
  await pool.query('UPDATE till_devices SET lan_relay_hash = NULL WHERE tenant_id = $1 AND lan_relay_hash = $2 AND device_id <> $3', [tenantId, value, deviceId])
  try {
    await pool.query('UPDATE till_devices SET lan_relay_hash = $3 WHERE tenant_id = $1 AND device_id = $2 AND lan_relay_hash IS DISTINCT FROM $3', [tenantId, deviceId, value])
  } catch (error) {
    // Номер уже записано за іншим магазином — чужий запис не чіпаємо.
    if ((error as { code?: string })?.code === '23505') throw new AppError('CONFLICT', 'Цей код підключення вже використовує інший магазин', 409)
    throw error
  }
  return 'ok'
}

/** Якому магазину належить номер передачі. Невідомий номер — null. */
export async function lanRelayTenant(relayId: string): Promise<string | null> {
  if (!isLanRelayId(relayId)) return null
  const { rows } = await pool.query('SELECT tenant_id FROM till_devices WHERE lan_relay_hash = $1', [hash(relayId)])
  return (rows[0]?.tenant_id as string | undefined) ?? null
}

/**
 * Передати запит ПК менеджера головному ПК і дочекатися відповіді. Головний ПК не на звʼязку — відмова одразу,
 * нічого не збережено. Забрав, але ще виконує — ПК менеджера чекає відповіді за номером запиту (readLanRelay),
 * удруге запит не надсилається.
 */
export async function relayToTill(tenantId: string, input: z.infer<typeof lanRelayRequestSchema>, wake: TillWake = wakeTill,
  waitMs = RPC_WAIT_MS, unclaimedMs = RPC_UNCLAIMED_WAIT_MS) {
  const argsJson = JSON.stringify([input])
  if (argsJson.length > MAX_RPC_BYTES) throw new AppError('VALIDATION_ERROR', 'Завеликий запит для передачі через інтернет.', 413)
  // Як і запит вебу, це позначка «з головним ПК працюють»: він питає сервер кожні 3 с, а не раз на пів хвилини.
  if (!(await touchWebPresence(tenantId, async () => undefined)).online) throw new AppError('TILL_OFFLINE', 'Головний ПК не на зв\'язку із сервером.', 409)
  return sendToTill(tenantId, LAN_RELAY_NOBODY, LAN_RELAY_CHANNEL, argsJson, true, wake, waitMs, unclaimedMs)
}

/** Що сталося із запитом передачі: лише запити передачі цього магазину, запити вебу звідси не видно. */
export async function readLanRelay(tenantId: string, id: string) {
  if (!uuid.safeParse(id).success) throw new AppError('VALIDATION_ERROR', 'Некоректний номер запиту', 422)
  const { rows } = await pool.query('SELECT status, result, error FROM till_rpc WHERE tenant_id = $1 AND id = $2 AND channel = $3', [tenantId, id, LAN_RELAY_CHANNEL])
  const row = rows[0]
  if (!row) throw new AppError('NOT_FOUND', 'Запит не знайдено', 404)
  if (row.status === 'done') return { status: 'done' as const, result: row.result ?? null }
  if (row.status === 'failed') return { status: 'failed' as const, error: String(row.error || 'Головний ПК не зміг виконати дію') }
  return { status: row.status === 'expired' ? 'expired' as const : 'pending' as const }
}
