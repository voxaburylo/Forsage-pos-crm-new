import { useEffect, useState } from 'react'
import type { Customer } from '@/types/customer'
import { searchCustomersOffline } from '@/lib/offlineDB'
import { customerApi } from './customerApi'

type SearchResult = { key: string; customers: Customer[]; failed: boolean }

/** Previous matches are never actionable during debounce, retry or a change of operator. */
export function useQuickCustomerSearch(open: boolean, scope: string, offline: boolean) {
  const [query, setText] = useState('')
  const [attempt, setAttempt] = useState(0)
  const [answer, setAnswer] = useState<SearchResult>()
  const search = query.trim()
  const key = open && search.length >= 2 ? JSON.stringify([scope, offline, search, attempt]) : ''
  const result = key && answer?.key === key ? answer : undefined

  function setQuery(value: string) {
    if (value.trim() !== search) {
      setAnswer(undefined)
      setAttempt(previous => previous + 1)
    }
    setText(value)
  }

  useEffect(() => {
    if (!key) {
      setAnswer(undefined)
      return
    }
    let active = true
    const timer = setTimeout(async () => {
      try {
        const rows = offline ? await searchCustomersOffline(search, 6, scope) as Customer[]
          : (await customerApi.list({ search, per_page: 6 })).data
        if (!Array.isArray(rows)) throw new Error('Invalid customer list')
        if (active) setAnswer({ key, customers: rows, failed: false })
      } catch {
        if (active) setAnswer({ key, customers: [], failed: true })
      }
    }, 300)
    return () => { active = false; clearTimeout(timer) }
  }, [key, offline, scope, search])

  return {
    query, setQuery,
    results: result?.customers ?? [],
    searching: Boolean(key && !result),
    searchError: result?.failed ?? false,
    retry: () => setAttempt(previous => previous + 1),
  }
}
