import { useState } from 'react'
import { RotateCcw } from 'lucide-react'
import { Button } from '@/components/ui'
import type { DesktopDatabaseBackup } from '@/lib/desktopBridge'

// 07.12.2026 (власник: «огромний список копій займає купу місця, нехай згортається»): копій на ПК буває до 40
// (24 щогодинні + щоденні за 14 днів). Видно три найсвіжіші (каса віддає список від нових до старих), решта — під кнопкою.
export const BACKUPS_SHOWN_FOLDED = 3

export function formatBackupMoment(value: string): string {
  const parsed = new Date(value)
  return Number.isNaN(parsed.getTime()) ? value : parsed.toLocaleString('uk-UA')
}

function formatSize(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} МБ`
  return `${Math.max(1, Math.round(bytes / 1024))} КБ`
}

export function BackupCopiesList({ backups, onRestore, defaultExpanded = false }: {
  backups: DesktopDatabaseBackup[]
  onRestore: (backup: DesktopDatabaseBackup) => void
  defaultExpanded?: boolean
}) {
  const [expanded, setExpanded] = useState(defaultExpanded)
  const shown = expanded ? backups : backups.slice(0, BACKUPS_SHOWN_FOLDED)
  return (
    <div className="divide-y divide-slate-100 rounded-lg border border-slate-200">
      {shown.map((backup) => (
        <div key={backup.fileName} className="flex items-center justify-between gap-3 px-3 py-2" data-backup-copy>
          <div className="min-w-0">
            <p className="truncate text-sm font-medium text-slate-800">{formatBackupMoment(backup.createdAt)}</p>
            <p className="text-xs text-slate-500">{formatSize(backup.sizeBytes)}</p>
          </div>
          <Button
            type="button"
            size="sm"
            variant="danger-outline"
            icon={<RotateCcw size={14} />}
            onClick={() => onRestore(backup)}
          >
            Відновити
          </Button>
        </div>
      ))}
      {backups.length > BACKUPS_SHOWN_FOLDED && (
        <button
          type="button"
          className="w-full px-3 py-2 text-left text-sm font-medium text-slate-700 hover:bg-slate-50"
          aria-expanded={expanded}
          onClick={() => setExpanded(value => !value)}
        >
          {expanded ? 'Згорнути список' : `Показати всі копії (${backups.length})`}
        </button>
      )}
    </div>
  )
}
