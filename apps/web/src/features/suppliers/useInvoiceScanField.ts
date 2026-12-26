import { useEffect, useRef } from 'react'

interface Deps {
  /** Поле пошуку товару, якщо воно зараз на екрані. */
  field: () => HTMLInputElement | null | undefined
  setText: (text: string) => void
  /** Знайти код і додати товар. Помилку зв'язку обробляє сам. */
  lookup: (code: string) => Promise<void>
}

/**
 * Скан у пошуку приходу. Код забираємо з поля одразу й шукаємо по черзі: поле завжди вільне для наступного скану, тож
 * швидкий сканер чи повільна відповідь не гублять товар (26.12.2026: раніше код стояв у полі, доки йшов пошук, і
 * наступний скан міг стертися разом із ним).
 */
export function useInvoiceScanField({ field, setText, lookup }: Deps) {
  const queue = useRef<Promise<void>>(Promise.resolve())
  const latest = useRef(lookup)
  useEffect(() => { latest.current = lookup })

  const scan = (code: string) => {
    setText('')
    queue.current = queue.current.then(() => latest.current(code)).catch(() => undefined)
  }

  /** Код не знайдено: повертаємо його в поле («+ Новий рядок» бере набране), якщо там ще не почали наступний. */
  const putBack = (code: string): boolean => {
    const input = field()
    if (input?.value) return false
    setText(code)
    window.setTimeout(() => { const now = field(); if (now && now.value === code && now === document.activeElement) now.select() }, 0)
    return true
  }

  return { scan, putBack }
}
