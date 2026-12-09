// Main till only. No HTTP listener, key material or shop data in the bundle.
import { parentPort, workerData } from 'node:worker_threads'
import { db } from './db/supabase.js'
import { pool } from './db/pg.js'
import { authenticateTillDevice } from './services/tillDeviceService.js'
import { devicePushSchema, pushFromMainPc } from './services/tillDevicePush.js'

async function run() {
  const { deviceId, token, tenantId, body } = workerData
  if (workerData.checkConnectionOnly === true && body === null) {
    const pg = await pool.query('SELECT 1 AS ready')
    const api = await db.from('products').select('id').limit(1)
    return pg.rows[0]?.ready === 1 && !api.error ? { ok: true } : { error: 'api' }
  }
  const device = await authenticateTillDevice(deviceId, token)
  if (!device?.created_by || device.tenant_id !== tenantId) return { error: 'device' }
  if (body === null) {
    const result = await db.from('products').select('id').eq('tenant_id', tenantId).limit(1)
    return result.error ? { error: 'api' } : { ok: true }
  }
  const parsed = devicePushSchema.safeParse(body)
  if (!parsed.success || parsed.data.operations.some(op => op.tenant_id !== tenantId)) return { error: 'batch' }
  const answer = await pushFromMainPc(device, parsed.data)
  // A stale cloud generation must never clear the authoritative till queue.
  if (answer.reset_required || answer.results.some(r => r.status === 'discarded')) return { error: 'generation' }
  return { ok: true, answer }
}
if (parentPort) {
  void run().then(result => parentPort!.postMessage(result), () => parentPort!.postMessage({ error: 'offline' }))
    .finally(() => pool.end())
}
