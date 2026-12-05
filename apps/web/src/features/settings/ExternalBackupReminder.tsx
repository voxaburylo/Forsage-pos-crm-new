import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { desktopBridge, type ExternalBackupStatus } from '@/lib/desktopBridge'
import { toast } from '@/components/ui/Toast'
import { externalBackupOffer, externalBackupReminder } from './externalBackupModel'

const DISMISSED_KEY = 'forsage.flash-offer-dismissed'
const readDismissed = (): string[] => { try { const value = JSON.parse(localStorage.getItem(DISMISSED_KEY) ?? '[]'); return Array.isArray(value) ? value.map(String) : [] } catch { return [] } }

/**
 * Нагадування власнику на головному екрані: флешку давно не вставляли, касу закривали без неї або запис не вдався.
 * 04.12.2026 («флешку я вставлю пізніше»): флешку ще не вибрано, а диск у комп'ютері вже є — пропонуємо вибрати його одним натиском.
 */
export function ExternalBackupReminder() {
  const navigate = useNavigate()
  const [status, setStatus] = useState<ExternalBackupStatus | null>(null)
  const [dismissed, setDismissed] = useState<string[]>(readDismissed)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    const bridge = desktopBridge()?.externalBackup
    if (!bridge) return
    bridge.status().then(setStatus).catch(() => setStatus(null))
  }, [])
  const offer = externalBackupOffer(status, dismissed)
  const pickDrive = desktopBridge()?.externalBackup?.use
  if (offer && pickDrive) {
    const choose = async () => {
      setBusy(true)
      try { setStatus(await pickDrive(offer)); toast.success('Флешку вибрано, копію записано й перевірено') }
      catch (error) { toast.error(error instanceof Error ? error.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : 'Не вдалося записати копію') }
      finally { setBusy(false) }
    }
    const skip = () => {
      const next = [...dismissed, offer]
      try { localStorage.setItem(DISMISSED_KEY, JSON.stringify(next)) } catch { /* не запам'ятається — спитаємо ще раз */ }
      setDismissed(next)
    }
    return (
      <p data-flash-offer className="mb-6 rounded-xl border border-sky-200 bg-sky-50 p-4 text-sm text-sky-900">
        У комп'ютері є диск {offer}. Писати на нього резервну копію щоразу, коли закривають касу?{' '}
        <button type="button" disabled={busy} className="font-medium underline disabled:opacity-50" onClick={choose}>{busy ? 'Записую копію…' : 'Так, писати копії сюди'}</button>{' · '}
        <button type="button" disabled={busy} className="underline disabled:opacity-50" onClick={skip}>Не питати про цей диск</button>
      </p>
    )
  }
  const text = externalBackupReminder(status)
  if (!text) return null
  return (
    <p role="alert" className="mb-6 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800">
      {text}{' '}
      <button type="button" className="font-medium underline" onClick={() => navigate('/settings?tab=copies')}>Налаштування копій</button>
    </p>
  )
}
