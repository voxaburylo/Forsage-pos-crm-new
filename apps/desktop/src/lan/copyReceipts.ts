import type { LocalDatabase } from '../db/localDatabase'
import type { CopyPage } from './copyTables'

export function replaceCopyReceipts(db: LocalDatabase, pages: CopyPage[]) {
  db.prepare("DELETE FROM app_meta WHERE key GLOB 'copy-received:*'").run()
  const put = db.prepare('INSERT INTO app_meta(key,value_json,updated_at) VALUES (?,?,?)')
  for (const page of pages) {
    if (page.table !== 'customer_order_items') continue
    const [tenant,order,line,at,qty] = ['tenant_id','order_id','id','updated_at','partial_received_qty'].map(c=>page.columns.indexOf(c))
    if (qty<0) continue
    for (const row of page.rows) {
      const n=row[qty], stamp=row[at]
      if (typeof n !== 'number' || !Number.isFinite(n) || n<=0 || typeof stamp!=='string') continue
      if ([tenant,order,line].every(index=>typeof row[index]==='string'))
        put.run('copy-received:'+row[tenant]+':'+row[order]+':'+row[line],String(n),stamp)
    }
  }
}
