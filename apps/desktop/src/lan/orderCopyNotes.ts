import type { LocalDatabase } from '../db/localDatabase'
import type { CopyPage } from './copyTables'

// Synthetic columns are ignored by older manager PCs. Never export app_meta wholesale:
// e.g. receipts, employee data and cached answers must stay on the till.
const fields = {
  copy_split_origin: 'order-origin:',
  copy_split_rest: 'order-rest:',
  copy_partial_call: 'partial-call:',
}

export function orderCopyProjection(columns: string[]) {
  const projections = Object.entries(fields).map(([field,prefix])=>{
    columns.push(field)
    return `(SELECT value_json FROM app_meta WHERE key = '${prefix}' || customer_orders.tenant_id || ':' || customer_orders.id) AS ${field}`
  })
  return ['*', ...projections].join(', ')
}

export function replaceOrderCopyNotes(db: LocalDatabase, pages: CopyPage[], at: string) {
  // The replica is a dedicated file. Replace its annotations atomically with the order group.
  const drop = db.prepare('DELETE FROM app_meta WHERE key GLOB ?')
  for (const prefix of Object.values(fields)) drop.run(prefix+'*')
  const put = db.prepare('INSERT INTO app_meta (key,value_json,updated_at) VALUES (?,?,?)')
  for (const page of pages) {
    if (page.table !== 'customer_orders') continue
    const tenant = page.columns.indexOf('tenant_id'), id = page.columns.indexOf('id')
    for (const [name,prefix] of Object.entries(fields)) {
      const index = page.columns.indexOf(name)
      if (index < 0) continue
      for (const row of page.rows) {
        const value = row[index]
        if (typeof value === 'string' && value.length <= 1024 && typeof row[id]==='string' && typeof row[tenant]==='string') {
          put.run(prefix+row[tenant]+':'+row[id],value,at)
        }
      }
    }
  }
}
