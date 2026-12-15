import { useEffect, useState } from 'react'
import { useAuthStore } from '@/stores/authStore'
import { customerApi } from './customerApi'
import { customerPhoneFromSearch, exactPhoneMatches } from './customerCreateModel'

/** A preview only. Creation still resolves duplicates in the database, including offline. */
export function CustomerPhoneNotice({ phone, quick = false }: { phone: string; quick?: boolean }) {
  const owner = useAuthStore(s => s.session?.user?.id)
  const number = customerPhoneFromSearch(phone)
  const key = owner + ':' + number
  const [result, setResult] = useState<{ key: string; text: string }>()
  useEffect(() => {
    setResult(undefined)
    if (!number || !owner) return
    let current = true
    const timer = window.setTimeout(async () => {
      try {
        const page = await customerApi.list({ search: number.slice(-10), per_page: 8 })
        if (!current) return
        const matches = exactPhoneMatches(page.data, number)
        if (matches.length) setResult({ key, text: matches.length > 1
          ? 'Є кілька карток із цим телефоном. Перевірте клієнта через пошук.'
          : 'Цей телефон уже в базі — ' + (matches[0].full_name?.trim() || matches[0].phone) +
            (quick ? '. Буде вибрано наявну картку.' : '. Перевірте клієнта перед додаванням авто чи штрихкоду.') })
      } catch {
        if (current) setResult({ key, text: 'Не вдалося перевірити телефон. Перевірте клієнта перед збереженням.' })
      }
    }, 300)
    return () => { current = false; window.clearTimeout(timer) }
  }, [number, owner, key, quick])
  return result?.key === key ? <p role="status" className="mt-2 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">{result.text}</p> : null
}
