/**
 * 10.12.2026, власник: «під чатом зробити зрозумілі кнопки, типу розсортуй по категоріях». Кнопка одразу надсилає
 * помічнику готове завдання; відповідь — бланк із галочками й «Підтвердити» (AiBulkForm), а після нього «Наступні ▸».
 */
export const AI_QUICK_ACTIONS: ReadonlyArray<{ label: string; text: string }> = [
  { label: 'Розклади по категоріях', text: 'Розклади по наших категоріях товари без категорії: перші 50 (фільтр no_category), бланком. Бери наявні категорії; нову — лише коли жодна не підходить.' },
  { label: 'Порядок у назвах', text: 'Наведи порядок у назвах: перші 50 товарів із брудними назвами (messy_names), бланком. Артикул — у поле артикулу, нічого не вигадуй.' },
  { label: 'Знайди дублі', text: 'Знайди дублі товарів і покажи бланк обʼєднання: точні й сумнівні окремо.' },
  { label: 'Назви українською', text: 'Переклади українською російські назви товарів: перші 50 (russian_names), бланком. Артикули, бренди й розміри не змінюй.' },
  { label: 'Опис і характеристики', text: 'Зроби опис і характеристики товарам у наявності, де їх ще немає, — фоновою задачею.' },
]

export function AiQuickActions({ disabled, onPick }: { disabled: boolean; onPick: (text: string, label: string) => void }) {
  return (
    <div className="mt-3 flex gap-2 overflow-x-auto pb-1 sm:flex-wrap sm:overflow-visible" data-ai-quick-actions>
      {AI_QUICK_ACTIONS.map(action => (
        <button key={action.label} type="button" disabled={disabled} onClick={() => onPick(action.text, action.label)}
          className="shrink-0 rounded-full border border-purple-200 bg-purple-50 px-3 py-1.5 text-xs font-semibold text-purple-800 hover:bg-purple-100 disabled:opacity-40">
          {action.label}
        </button>
      ))}
    </div>
  )
}
