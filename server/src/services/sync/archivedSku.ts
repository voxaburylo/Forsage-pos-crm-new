/**
 * 03.12.2026, власник: зміна артикулу картки — повна заміна, без дублів. Артикул у products унікальний разом із
 * ВИДАЛЕНИМИ картками (UNIQUE(tenant_id, sku)). Каса звільняє артикул у своїй видаленій картці (catalogSkuRelease.ts),
 * а видалену картку на сервер не надсилає (оновлення картки зняло б із неї позначку «видалена»). Тому сервер,
 * отримавши живу картку з артикулом, який тримає його видалений рядок, сам ставить тому рядку ту саму позначку.
 * Живий рядок з цим артикулом не чіпається — тоді запис упаде на унікальності, як і раніше.
 */
export function archivedSkuMark(sku: string, id: string): string {
  return `${String(sku).trim()}~видалено-${String(id).replace(/-/g, '').slice(0, 8)}`
}

type Query = (text: string, values: unknown[]) => Promise<{ rows: any[] }>

export async function releaseArchivedSku(query: Query, tenantId: string, productId: string, sku: string): Promise<number> {
  const holders = (await query(
    `SELECT id, sku FROM products WHERE tenant_id = $1 AND sku = $2 AND id <> $3 AND deleted_at IS NOT NULL FOR UPDATE`,
    [tenantId, sku, productId],
  )).rows
  for (const holder of holders) {
    await query('UPDATE products SET sku = $3 WHERE id = $1 AND tenant_id = $2 AND deleted_at IS NOT NULL',
      [holder.id, tenantId, archivedSkuMark(holder.sku, holder.id)])
  }
  return holders.length
}
