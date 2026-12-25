import type { LineItem } from './invoiceFormModel'

/**
 * Категорія рядка накладної. Винесено з InvoiceFormPage 03.12.2026 (правило власника: файл понад ~1500 рядків —
 * зачеплену частину в окремий файл): той самий список стояв двічі — у таблиці на ПК і в картках на телефоні.
 * «__ai_category__» — нова папка, яку запропонував розбір накладної; «__create_category__» — створити папку.
 */
export function InvoiceCategorySelect({ item, categories, onSelect, className, title }: {
  item: Pick<LineItem, 'category_id' | 'ai_category_name'>
  categories: ReadonlyArray<{ id: string; name: string }>
  onSelect: (value: string) => void
  className: string
  title?: string
}) {
  return (
    <select value={item.category_id || (item.ai_category_name ? '__ai_category__' : '')} onChange={event => onSelect(event.target.value)}
      title={title} className={className}>
      {item.ai_category_name && <option value="__ai_category__">{item.ai_category_name} (нова категорія)</option>}
      <option value="">Без категорії</option>
      {categories.map(category => <option key={category.id} value={category.id}>{category.name}</option>)}
      <option value="__create_category__">+ Створити категорію</option>
    </select>
  )
}
