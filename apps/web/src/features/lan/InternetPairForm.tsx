import { useState } from 'react'
import { desktopBridge } from '@/lib/desktopBridge'
import { pairWithFirstHost, pairingViaInternet } from './internetPairing'

/**
 * 02.12.2026 (власник: «новий ПК не повинен просити вводити IP вручну»): якщо пошук у мережі не знайшов головний ПК —
 * підключення через інтернет логіном власника чи адміністратора (internetPairing.ts). Код і адресу вводити не треба.
 */
export function InternetPairForm({ onPaired, disabled }: { onPaired: () => void; disabled?: boolean }) {
  const [phone, setPhone] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function connect() {
    if (busy) return
    setBusy(true); setError('')
    try {
      const pair = desktopBridge()?.lan?.pair
      if (!pair) throw new Error('Ця версія програми не підтримує підключення. Потрібне оновлення.')
      await pairWithFirstHost(await pairingViaInternet(phone, password), pair)
      setPassword('')
      onPaired()
    } catch (reason) {
      setPassword('')
      setError(reason instanceof Error ? reason.message : 'Не вдалося підключитися через інтернет')
    } finally { setBusy(false) }
  }

  return (
    <div className="space-y-3 rounded-lg border border-emerald-200 bg-emerald-50 p-3" data-internet-pair>
      <p className="text-sm font-semibold text-emerald-900">Підключити через інтернет — без адреси й коду</p>
      <p className="text-xs text-emerald-900">Увійдіть як власник або адміністратор. Програма сама дізнається адресу головного ПК і код підключення.
        Головний ПК має бути ввімкнений, а обидва компʼютери — в одній мережі магазину.</p>
      <input value={phone} onChange={event => setPhone(event.target.value)} placeholder="Номер телефону" inputMode="tel" autoComplete="off"
        aria-label="Номер телефону власника" className="block w-full rounded-lg border p-3" disabled={busy || disabled} />
      <input type="password" value={password} onChange={event => setPassword(event.target.value)} placeholder="Пароль" autoComplete="off"
        aria-label="Пароль власника" className="block w-full rounded-lg border p-3" disabled={busy || disabled}
        onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); void connect() } }} />
      {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      <button type="button" onClick={() => void connect()} disabled={busy || disabled || !phone.trim() || !password}
        className="w-full rounded-lg bg-emerald-600 py-3 font-semibold text-white disabled:opacity-50">{busy ? 'Підключаю…' : 'Підключити через інтернет'}</button>
    </div>
  )
}
