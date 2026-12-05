import type { ReactNode } from 'react'

/**
 * 05.12.2026 (огляд зручності, слово власника «Роби все»): на телефоні пояснення збірки (три кроки й «Важливо…»)
 * займали весь перший екран, а черга замовлень починалась нижче. Тепер на телефоні вони згорнуті під
 * «Як працює збірка»; на ПК — як були.
 */
export function PickingIntro({ children }: { children: ReactNode }) {
  return (
    <>
      <div className="space-y-4 max-sm:hidden">{children}</div>
      <details className="rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm sm:hidden" data-picking-intro>
        <summary className="cursor-pointer font-semibold text-gray-700">Як працює збірка</summary>
        <div className="mt-3 space-y-3">{children}</div>
      </details>
    </>
  )
}
