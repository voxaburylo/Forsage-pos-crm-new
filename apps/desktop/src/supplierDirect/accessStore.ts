import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'

/**
 * Доступи до постачальників на ГОЛОВНОМУ ПК (07.12.2026, пакет 181; слова власника «програми повинні працювати напряму
 * без версель», «роби роботу без інтернета також»).
 *
 * Досі ключ Омеги й логіни GPL та Автотехнікса лежали лише в хмарній базі, і користувався ними лише сервер на Vercel —
 * коли Vercel призупинили, головний ПК не мав чим питати постачальників. Тепер власник один раз вводить їх на головному ПК.
 *
 * Де: %LOCALAPPDATA%\Forsage\keys\supplier-access.bin, зашифровано захищеним сховищем Windows (прочитати може лише той
 * самий користувач Windows на цьому ПК). НЕ в базі каси — тож доступи не потрапляють у щогодинні копії, на флешку чи в
 * хмарну копію. Назовні (екран, ПК менеджера, веб) — лише ознака «збережено» й скорочений логін, ніколи пароль чи ключ.
 */
export const SUPPLIER_ACCESS_FILE = path.join('keys', 'supplier-access.bin')
export const DIRECT_PROVIDERS = ['autotechnics', 'omega', 'gpl', 'elit'] as const
export type DirectProvider = typeof DIRECT_PROVIDERS[number]

export type ProviderAccess = { login: string; password: string } | { key: string }
type StoredAccess = Partial<Record<DirectProvider, ProviderAccess & { saved_at: string }>>

export interface ProtectedStorage {
  isEncryptionAvailable(): boolean
  encryptString(value: string): Buffer
  decryptString(value: Buffer): string
}

export interface AccessStatus { provider: DirectProvider; saved: boolean; hint: string | null; saved_at: string | null }

/** Що можна показати про доступ: кінець ключа чи початок логіна — щоб власник упізнав, але не прочитав. */
export function accessHint(access: ProviderAccess): string {
  if ('key' in access) return '…' + access.key.slice(-4)
  const login = access.login.trim()
  return login.length <= 3 ? login.slice(0, 1) + '…' : login.slice(0, 3) + '…'
}

/** Перевірка введеного: зайві пробіли прибираємо, порожнє чи задовге — відмова зрозумілими словами. */
export function cleanAccess(provider: DirectProvider, input: unknown): ProviderAccess {
  const value = (input ?? {}) as { key?: unknown; login?: unknown; password?: unknown }
  if (provider === 'omega') {
    const key = String(value.key ?? '').trim()
    if (!/^[A-Za-z0-9_-]{8,200}$/.test(key)) throw new Error('Ключ Омеги — від 8 знаків: латинські літери, цифри, «-» чи «_»')
    return { key }
  }
  const login = String(value.login ?? '').trim()
  const password = String(value.password ?? '')
  if (!login || login.length > 200) throw new Error('Вкажіть логін')
  if (password.length < 4 || password.length > 200) throw new Error('Вкажіть пароль (щонайменше 4 знаки)')
  return { login, password }
}

export class SupplierAccessStore {
  private readonly filePath: string

  constructor(root: string, private readonly storage: ProtectedStorage, private readonly platform: string = process.platform, private readonly now: () => Date = () => new Date()) {
    this.filePath = path.join(root, SUPPLIER_ACCESS_FILE)
  }

  /** Шифрування Windows доступне — інакше доступи не зберігаємо взагалі (відкритим текстом на диск не пишемо). */
  available(): boolean { return this.platform === 'win32' && this.storage.isEncryptionAvailable() }

  private read(): StoredAccess {
    if (!existsSync(this.filePath) || !this.available()) return {}
    try {
      const parsed = JSON.parse(this.storage.decryptString(readFileSync(this.filePath))) as StoredAccess
      return parsed && typeof parsed === 'object' ? parsed : {}
    } catch {
      // Файл іншого користувача Windows чи пошкоджений: доступів немає, власник введе їх знову.
      return {}
    }
  }

  private write(value: StoredAccess): void {
    if (!this.available()) throw new Error('Захищене сховище Windows недоступне — доступи постачальників не збережено')
    mkdirSync(path.dirname(this.filePath), { recursive: true })
    // Спершу тимчасовий файл, потім заміна: обрив живлення посеред запису не лишить напівфайл.
    const pending = this.filePath + '.pending'
    writeFileSync(pending, this.storage.encryptString(JSON.stringify(value)))
    renameSync(pending, this.filePath)
  }

  get(provider: DirectProvider): ProviderAccess | null {
    const stored = this.read()[provider]
    if (!stored) return null
    if ('key' in stored && typeof stored.key === 'string' && stored.key) return { key: stored.key }
    if ('login' in stored && typeof stored.login === 'string' && typeof stored.password === 'string' && stored.login && stored.password) return { login: stored.login, password: stored.password }
    return null
  }

  save(provider: DirectProvider, access: ProviderAccess): void {
    const current = this.read()
    current[provider] = { ...access, saved_at: this.now().toISOString() }
    this.write(current)
  }

  remove(provider: DirectProvider): void {
    const current = this.read()
    delete current[provider]
    if (Object.keys(current).length) this.write(current)
    else rmSync(this.filePath, { force: true })
  }

  status(): AccessStatus[] {
    const stored = this.read()
    return DIRECT_PROVIDERS.map(provider => {
      const access = this.get(provider)
      return { provider, saved: Boolean(access), hint: access ? accessHint(access) : null, saved_at: access ? stored[provider]?.saved_at ?? null : null }
    })
  }
}
