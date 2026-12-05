import { useEffect, useRef, useState, type MutableRefObject } from 'react'
import { toast } from '@/components/ui/Toast'
import { orderApi } from './orderApi'
import { orderFormHasInput, readOrderFormDraft, writeOrderFormDraft } from './orderFormDraft'
import { readOrderSaveAttempt } from './orderSaveAttempt'
import { saveAbandonedForm, type AbandonedForm } from './orderAutoDraft'

/**
 * 05.12.2026, власник: «плюс — завжди нове; кинутий бланк — просто чернетка» (правила — orderAutoDraft.ts).
 *
 * useOpenCleanForm — перед відкриттям бланка нового замовлення: якщо на пристрої лишився покинутий бланк із позиціями,
 * спершу записати його чернеткою, потім відкрити чистий. Не вдалося записати — бланк відкривається з покинутими
 * рядками й плашкою, як раніше (нічого не губиться).
 */
const savedToast = () => toast.success('Незбережений бланк записано в «Замовлення → Чернетки»')

function abandonedBackup(key: string, isNew: boolean): AbandonedForm | null {
  if (!isNew) return null
  try {
    if (readOrderSaveAttempt(key)) return null
    const backup = readOrderFormDraft<AbandonedForm>(key)
    return backup && orderFormHasInput(backup) ? backup : null
  } catch { return null }
}

export function useOpenCleanForm(key: string, isNew: boolean, onCleared: () => void): boolean {
  const [state, setState] = useState(() => ({ key, backup: abandonedBackup(key, isNew) }))
  const current = state.key === key ? state : { key, backup: abandonedBackup(key, isNew) }
  if (current !== state) setState(current)
  const done = useRef(onCleared)
  useEffect(() => { done.current = onCleared })
  const backup = current.backup
  useEffect(() => {
    if (!backup) return
    let alive = true
    saveAbandonedForm(key, backup, body => orderApi.create(body), savedToast)
      .then(() => { if (alive) { setState({ key, backup: null }); done.current() } })
      .catch(() => { if (alive) setState({ key, backup: null }) })
    return () => { alive = false }
  }, [key, backup])
  return !!backup
}

/**
 * Усередині бланка: копія на пристрої при закритті вкладки (як і раніше), а коли з НОВОГО бланка з позиціями пішли
 * без збереження — записати його чернеткою одразу, щоб він «висів» у «Чернетках».
 */
export function useAbandonedFormDraft(options: {
  backupKey: string; isNew: boolean
  readyRef: MutableRefObject<boolean>; finishedRef: MutableRefObject<boolean>; pendingRef: MutableRefObject<unknown>
  snapshotRef: MutableRefObject<AbandonedForm>
}) {
  const ref = useRef(options)
  useEffect(() => { ref.current = options })
  const { backupKey } = options
  useEffect(() => {
    const flush = () => {
      const { readyRef, finishedRef, snapshotRef } = ref.current
      if (readyRef.current && !finishedRef.current) writeOrderFormDraft(backupKey, snapshotRef.current)
    }
    window.addEventListener('pagehide', flush)
    return () => {
      window.removeEventListener('pagehide', flush)
      flush()
      const { isNew, readyRef, finishedRef, pendingRef, snapshotRef } = ref.current
      if (!isNew || !readyRef.current || finishedRef.current || pendingRef.current || !orderFormHasInput(snapshotRef.current)) return
      saveAbandonedForm(backupKey, snapshotRef.current, body => orderApi.create(body), savedToast)
        .catch(() => { /* копія лишилась на пристрої — запишеться при наступному відкритті бланка */ })
    }
  }, [backupKey])
}
