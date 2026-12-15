import { useEffect, useState } from 'react'
import { CloudUpload } from 'lucide-react'
import { Button, Card } from '@/components/ui'
import { SyncHealthModal } from '@/components/SyncHealthModal'
import { useDesktopSyncHealth } from '@/hooks/useDesktopSyncHealth'
import { useAuthStore } from '@/stores/authStore'
import { getDesktopSyncStatus } from '@/lib/desktopSyncApi'
import { useCopiesSection } from './SettingsTabs'
import type { DesktopSyncStatus } from '@/lib/desktopBridge'

/** Diagnostics are opt-in; the background queue never interrupts shop work. */
export function ServerCopyStatusCard() {
  const role = useAuthStore(state => state.session?.user?.app_metadata?.role)
  const allowed = role === 'owner' || role === 'admin'
  const [open, setOpen] = useState(false)
  const { status, refresh } = useDesktopSyncHealth(allowed && open)
  const visible = useCopiesSection()
  const [snapshot, setSnapshot] = useState<DesktopSyncStatus | null | undefined>()
  // One local read per visit. Poll only inside the explicit diagnostics dialog.
  useEffect(() => {
    if (!allowed || !visible || open) return
    let active = true
    void getDesktopSyncStatus().then(value => { if (active) setSnapshot(value) }).catch(() => { if (active) setSnapshot(null) })
    return () => { active = false }
  }, [allowed, visible, open])
  if (!allowed) return null
  const recent = open ? status : snapshot
  return (
    <Card className="mt-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="flex items-center gap-2 text-sm font-semibold text-gray-900"><CloudUpload size={18} />Синхронізація Supabase · копія для вебперегляду</h3>
          {recent?.stuck || recent?.last_error ? <p role="alert" className="mt-1 text-sm font-medium text-red-700">
            Помилка синхронізації. Перевірте стан копії.
          </p> : recent === null && !open && <p role="status" className="mt-1 text-sm text-amber-800">Стан копії поки недоступний.</p>}
        </div>
        <Button type="button" variant="secondary" onClick={() => setOpen(true)}>Переглянути стан</Button>
      </div>
      {open && <SyncHealthModal open onClose={() => setOpen(false)} status={status} onConfigured={refresh} />}
    </Card>
  )
}
