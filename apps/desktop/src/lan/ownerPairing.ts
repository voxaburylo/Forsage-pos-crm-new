import { createPublicKey, diffieHellman, generateKeyPairSync, hkdfSync, type KeyObject } from 'node:crypto'

/**
 * 07.12.2026, рішення власника: «новий ПК — автоматичне підключення» (вибрано «логін власника»).
 * Інтернет-шлях (internetPairing.ts у вебі) до 06.01.2027 недоступний: сервер на паузі. Тому новий ПК підключається
 * до головного прямо в локальній мережі: власник чи адміністратор вводить на новому ПК свій телефон і пароль,
 * головний ПК сам перевіряє їх і віддає код підключення. Код більше не треба переписувати з налаштувань.
 *
 * Пароль мережею відкритим текстом не йде: обидва ПК домовляються про одноразовий ключ (X25519) і шифрують
 * запит та відповідь тим самим AES-256-GCM, що й решта мережевої роботи (secureTransport.ts). Ключ головного ПК
 * новий після кожного запуску мережі. Перебір паролів обмежує OwnerPairLimiter.
 * Обмеження: пристрій у тій самій мережі, що видає себе за головний ПК, може виманити пароль (немає сертифіката,
 * яким головний ПК довів би, що це він). Тому підключати новий ПК — лише в мережі магазину.
 */
export const OWNER_PAIR_PATH = '/forsage-lan/owner-pair'
const X25519_SPKI_PREFIX = Buffer.from('302a300506032b656e032100', 'hex')
const PAIR_INFO = 'forsage-lan/owner-pair/1'

export interface PairKeys { privateKey: KeyObject; publicKey: string }

/** Пара ключів головного ПК для підключення нових ПК (публічна частина — 32 байти base64). */
export function createPairKeys(): PairKeys {
  const { privateKey, publicKey } = generateKeyPairSync('x25519')
  return { privateKey, publicKey: rawPublicKey(publicKey) }
}

function rawPublicKey(key: KeyObject): string {
  const der = key.export({ format: 'der', type: 'spki' })
  return Buffer.from(der.subarray(der.length - 32)).toString('base64')
}

function importPublicKey(raw: unknown): KeyObject {
  if (typeof raw !== 'string' || !/^[A-Za-z0-9+/]{43}=$/.test(raw)) throw new Error('LAN_PAIR_INVALID')
  const bytes = Buffer.from(raw, 'base64')
  if (bytes.length !== 32 || bytes.toString('base64') !== raw) throw new Error('LAN_PAIR_INVALID')
  return createPublicKey({ key: Buffer.concat([X25519_SPKI_PREFIX, bytes]), format: 'der', type: 'spki' })
}

/**
 * Спільний «код» цього одного підключення: 32 шістнадцяткові знаки, як справжній код підключення, — тож
 * шифрування й перевірка конверта ті самі (sealLanEnvelope / openLanEnvelope). Привʼязаний до одноразового числа головного ПК.
 */
export function pairSessionCode(ownPrivateKey: KeyObject, otherPublicKey: unknown, hubNonce: string): string {
  if (!/^[a-f0-9]{32}$/.test(hubNonce)) throw new Error('LAN_PAIR_INVALID')
  const shared = diffieHellman({ privateKey: ownPrivateKey, publicKey: importPublicKey(otherPublicKey) })
  return Buffer.from(hkdfSync('sha256', shared, Buffer.from(hubNonce, 'hex'), PAIR_INFO, 16)).toString('hex')
}

/**
 * Хто може підключити новий ПК. 07.12.2026 (власник: «ввести пароль сотрудника и работать»): не лише власник
 * і адміністратор, а й будь-який працівник, якому дозволено працювати з інших ПК (allowedUsers.ts).
 * Шиномонтажник у програму не входить — і новий ПК не підключає.
 */
export function canPairOtherPc(role: unknown, allowedOnOtherPcs = false): boolean {
  if (role === 'owner' || role === 'admin') return true
  return allowedOnOtherPcs && typeof role === 'string' && role !== '' && role !== 'tire_worker'
}

/**
 * Захист від перебору паролів: не більше MAX_FAILURES невдалих спроб за WINDOW_MS на весь головний ПК.
 * Окремий від екрана входу каси: невдала спроба підключення не блокує касира.
 */
export class OwnerPairLimiter {
  static readonly MAX_FAILURES = 5
  static readonly WINDOW_MS = 15 * 60_000
  private failures: number[] = []
  constructor(private readonly now: () => number = Date.now) {}
  assertAllowed(): void {
    const now = this.now()
    this.failures = this.failures.filter(at => now - at < OwnerPairLimiter.WINDOW_MS)
    if (this.failures.length >= OwnerPairLimiter.MAX_FAILURES) {
      const minutes = Math.max(1, Math.ceil((this.failures[0] + OwnerPairLimiter.WINDOW_MS - now) / 60_000))
      throw new Error(`Забагато невдалих спроб підключення. Спробуйте через ${minutes} хв.`)
    }
  }
  fail(): void { this.failures.push(this.now()) }
  succeed(): void { this.failures = [] }
}

/**
 * Що новий ПК надсилає головному (усередині зашифрованого конверта). Номер телефону можна не вказувати —
 * як і на екрані входу, працівника визначає сам пароль (номер потрібен, лише коли однаковий пароль мають двоє).
 */
export function ownerPairRequest(value: unknown): { phone: string; password: string } {
  const input = value as { action?: unknown; phone?: unknown; password?: unknown } | null
  if (input?.action !== 'owner-pair') throw new Error('Некоректний запит підключення')
  const phone = typeof input.phone === 'string' ? input.phone.trim() : ''
  const password = typeof input.password === 'string' ? input.password : ''
  if (phone.length > 64) throw new Error('Некоректний номер телефону')
  if (!password || password.length > 1024) throw new Error('Вкажіть пароль')
  return { phone, password }
}
