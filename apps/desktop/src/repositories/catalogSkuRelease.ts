/**
 * 03.12.2026, власник: «в оприходуванні міняю штрихкод чи артикул — не дає зберегти. Нехай буде повна заміна:
 * редагую картку, інший артикул, дублі не створюються, а йде заміна».
 *
 * Артикул у базі унікальний разом із ВИДАЛЕНИМИ картками (і на касі, і на сервері: UNIQUE(tenant_id, sku)).
 * Після злиття дублів видалена картка тримає справжній артикул, і живій картці його не дати. Тепер видалена картка
 * віддає артикул: їй лишається позначений код «<артикул>~видалено-<8 знаків id>». Жива інша картка з тим самим
 * артикулом — справжній дубль, тут відмова (дублі обʼєднуються в «Очищенні номенклатури»).
 *
 * Та сама позначка — у server/src/services/sync/archivedSku.ts (сервер звільняє свій рядок, коли отримає живу картку).
 */
export function archivedSkuMark(sku: string, id: string): string {
  return `${String(sku).trim()}~видалено-${String(id).replace(/-/g, '').slice(0, 8)}`
}

type Holder = { id: string; name: string; sku: string; deleted_at: string | null }

/** Звільнити артикул від видалених карток для картки productId; жива інша картка — відмова. */
export function claimSkuFromArchived(sku: string, productId: string, find: (sku: string) => Holder | null, release: (holder: Holder) => void): void {
  // Кілька видалених карток можуть мати той самий артикул у різному написанні (регістр, кирилиця) — звільняємо всі.
  for (let guard = 0; guard < 10; guard++) {
    const other = find(sku)
    if (!other || other.id === productId) return
    if (!other.deleted_at) throw new Error(`Артикул «${sku}» уже має інший товар: «${other.name}». Це, імовірно, дубль — залиште старий артикул або обʼєднайте картки.`)
    release(other)
  }
  throw new Error(`Артикул «${sku}» тримають забагато видалених карток. Змініть артикул.`)
}
