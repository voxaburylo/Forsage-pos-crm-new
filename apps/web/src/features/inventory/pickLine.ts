/**
 * Що збирати з полиці. Окремий файл: перевірки екрана підміняють pickingApi цілком, а правило має лишатись справжнім.
 * (07.12.2026, перевірка власника «шукай ще проблеми»): товар зі складу, не робота і не скасований.
 * Було: збірка рахувала й роботу («Заміна зчеплення» — «Зібрано 1 з 2», її не зібрати ніколи), і скасовану позицію
 * складу — тоді «усе зібрано» не наставало і збірку не можна було завершити.
 */
export function isPickLine(item: { source_type?: string | null; item_status?: string | null; item_type?: string | null }): boolean {
  return item.source_type === 'warehouse' && item.item_type !== 'service' && item.item_status !== 'canceled' && item.item_status !== 'returned'
}
