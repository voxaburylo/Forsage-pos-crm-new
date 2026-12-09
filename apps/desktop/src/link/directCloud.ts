import { Worker } from 'node:worker_threads'
import { mkdirSync, readFileSync, renameSync, writeFileSync, existsSync, statSync } from 'node:fs'
import path from 'node:path'
import { parseEnv } from 'node:util'
import type { DeviceKey } from './deviceKeyStore'

type Credentials = { SUPABASE_URL: string; DATABASE_URL: string; SUPABASE_SERVICE_KEY: string }
type Protection = { isEncryptionAvailable(): boolean; encryptString(text: string): Buffer; decryptString(bytes: Buffer): string }
const errors: Record<string, string> = {
  device: 'Supabase не підтвердив реєстрацію цього головного ПК. Чергу збережено.',
  api: 'Не вдалося перевірити доступ до даних Supabase.',
  batch: 'Перевірте магазин і формат документів. Чергу збережено.',
  generation: 'Версія хмарної бази змінилася. Звірте копію перед передаванням. Чергу збережено.',
  offline: 'Немає підтвердження Supabase. Дані збережені локально, передавання повториться.',
}

export function parseCloudConfig(source: string, expected: string): Credentials {
  try {
    const values = parseEnv(source)
    const project = new URL(values.SUPABASE_URL ?? '')
    const pg = new URL(values.DATABASE_URL ?? '')
    const ref = project.hostname.split('.')[0]
    const pooler = pg.hostname.endsWith('.pooler.supabase.com') && decodeURIComponent(pg.username).endsWith('.' + ref)
    if (project.origin !== new URL(expected).origin || project.protocol !== 'https:' || !/^[a-z0-9]+\.supabase\.co$/.test(project.hostname)
      || !['postgresql:', 'postgres:'].includes(pg.protocol) || !pg.password || !values.SUPABASE_SERVICE_KEY
      || (pg.hostname !== 'db.' + project.hostname && !pooler)) throw Error()
    pg.search = '' // no connection-string override of certificate validation
    return { SUPABASE_URL: project.origin, DATABASE_URL: pg.href, SUPABASE_SERVICE_KEY: values.SUPABASE_SERVICE_KEY }
  } catch { throw new Error('Виберіть файл налаштувань сервера для цього проєкту Supabase.') }
}

export function runCloudWorker(config: Credentials, key: DeviceKey, deviceId: string, body: unknown): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(path.join(__dirname, 'localSyncWorker.cjs'), {
      workerData: { deviceId, tenantId: key.tenant_id, token: key.token, body },
      env: { ...config, NODE_ENV: 'production', PG_POOL_MAX: '3', FORSAGE_SUPABASE_CA: readFileSync(path.join(__dirname, 'supabase-prod-ca.crt'), 'utf8') },
    })
    let done = false
    const finish = (message: { ok?: boolean; answer?: unknown; error?: string }) => {
      if (done) return
      done = true
      clearTimeout(timer)
      if (message.ok) resolve(message.answer)
      else reject(new Error(errors[message.error ?? 'offline'] ?? errors.offline))
      void worker.terminate()
    }
    const timer = setTimeout(() => finish({}), body === null ? 20_000 : 180_000)
    worker.once('error', () => finish({}))
    worker.once('exit', () => finish({}))
    worker.once('message', finish)
  })
}

export class DirectCloud {
  private readonly file: string
  constructor(root: string, private readonly crypto: Protection, private readonly project: () => string) {
    this.file = path.join(root, 'keys', 'supabase-sync.bin')
  }
  configured() { return existsSync(this.file) }
  async configure(file: string, key: DeviceKey, device: string) {
    if (process.platform !== 'win32' || !this.crypto.isEncryptionAvailable()) throw new Error('Захищене сховище Windows недоступне')
    if (statSync(file).size > 256_000) throw new Error('Виберіть файл налаштувань сервера')
    const config = parseCloudConfig(readFileSync(file, 'utf8'), this.project())
    await runCloudWorker(config, key, device, null)
    const bytes = this.crypto.encryptString(JSON.stringify(config))
    mkdirSync(path.dirname(this.file), { recursive: true })
    writeFileSync(this.file + '.tmp', bytes)
    renameSync(this.file + '.tmp', this.file)
  }
  push(key: DeviceKey, device: string, body: unknown) {
    let config: Credentials
    try {
      config = JSON.parse(this.crypto.decryptString(readFileSync(this.file)))
      if (config.SUPABASE_URL !== new URL(this.project()).origin) throw Error()
    } catch { throw new Error('Перевірте захищені налаштування Supabase на головному ПК. Чергу збережено.') }
    return runCloudWorker(config, key, device, body)
  }
}
