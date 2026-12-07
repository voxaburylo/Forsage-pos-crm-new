import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { BACKUPS_SHOWN_FOLDED, BackupCopiesList } from './BackupCopiesList'

// 07.12.2026 (знімок власника з ПК менеджера: «огромний список копій займає купу місця, нехай згортається»).
const copies = (count: number) => Array.from({ length: count }, (_, index) => ({
  fileName: `forsage-${index}.db.zst`,
  filePath: `C:/backups/forsage-${index}.db.zst`,
  sizeBytes: 916 * 1024,
  createdAt: new Date(Date.UTC(2026, 11, 7, 17 - index)).toISOString(),
}))
const rows = (html: string) => html.split('data-backup-copy').length - 1

describe('the local backup list is folded', () => {
  it('shows only the newest copies and a button with the full count', () => {
    const html = renderToStaticMarkup(<BackupCopiesList backups={copies(24)} onRestore={() => undefined} />)
    expect(BACKUPS_SHOWN_FOLDED).toBe(3)
    expect(rows(html)).toBe(3)
    expect(html).toContain('Показати всі копії (24)')
    expect(html).toContain('aria-expanded="false"')
  })

  it('unfolded, every copy is listed with a way to fold it back', () => {
    const html = renderToStaticMarkup(<BackupCopiesList backups={copies(24)} onRestore={() => undefined} defaultExpanded />)
    expect(rows(html)).toBe(24)
    expect(html).toContain('Згорнути список')
  })

  it('a short list has no fold button', () => {
    const html = renderToStaticMarkup(<BackupCopiesList backups={copies(3)} onRestore={() => undefined} />)
    expect(rows(html)).toBe(3)
    expect(html).not.toContain('Показати всі')
  })
})
