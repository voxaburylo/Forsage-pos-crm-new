/**
 * Де лежить ключ звʼязку головного ПК із сервером (див. tillDeviceLink.ts): у базі каси, зашифрований захищеним
 * сховищем Windows — прочитати його може лише той самий користувач Windows на тому самому ПК.
 * Винесено з main.ts 04.12.2026 без змін у поведінці (правило власника: великі файли ділити).
 */
export interface DeviceKey { token: string; tenant_id: string }

interface KeyDatabase {
  prepare(sql: string): { get(...values: unknown[]): unknown; run(...values: unknown[]): unknown }
}
export interface DeviceKeyStoreDeps {
  /** База каси, якщо вже відкрита. */
  database(): KeyDatabase | null
  /** База каси або помилка з поясненням — для запису. */
  requireDatabase(): KeyDatabase
  safeStorage: { isEncryptionAvailable(): boolean; encryptString(value: string): Buffer; decryptString(value: Buffer): string }
  platform?: string
  now?: () => Date
}

const READ = "SELECT value_json FROM app_meta WHERE key='till_device_link'"
const REMOVE = "DELETE FROM app_meta WHERE key='till_device_link'"
const WRITE = "INSERT INTO app_meta(key,value_json,updated_at) VALUES('till_device_link',?,?) ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json,updated_at=excluded.updated_at"

export function createDeviceKeyStore(deps: DeviceKeyStoreDeps) {
  const protectedStorage = () => (deps.platform ?? process.platform) === 'win32' && deps.safeStorage.isEncryptionAvailable()
  return {
    readKey(): DeviceKey | null {
      const row = deps.database()?.prepare(READ).get() as { value_json: string } | undefined
      if (!row || !protectedStorage()) return null
      const stored = JSON.parse(row.value_json) as { key?: string; tenant_id?: string }
      if (typeof stored.key !== 'string' || typeof stored.tenant_id !== 'string') return null
      return { token: deps.safeStorage.decryptString(Buffer.from(stored.key, 'base64')), tenant_id: stored.tenant_id }
    },
    writeKey(key: DeviceKey | null): void {
      const db = deps.requireDatabase()
      if (!key) { db.prepare(REMOVE).run(); return }
      if (!protectedStorage()) throw new Error('Захищене сховище Windows недоступне: ключ зв’язку не збережено')
      db.prepare(WRITE).run(JSON.stringify({ key: deps.safeStorage.encryptString(key.token).toString('base64'), tenant_id: key.tenant_id }), (deps.now?.() ?? new Date()).toISOString())
    },
  }
}
