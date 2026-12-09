import type { LanSession } from './localNetwork'
import type { LanCopyStore } from './copyStore'
import { COPY_GROUPS, COPY_TABLES, type CopyGroup, type CopyPage } from './copyTables'

/**
 * 08.12.2026: ПК менеджера сам підтягує копію з головного ПК (copyTables.ts), поки звʼязок є. Лише в локальній
 * мережі: через інтернет копія не ходить (сервер на тарифі з лімітом, а копія товарів — кілька мегабайтів).
 * Замовлення, клієнти й резерви — раз на 2 хв, довідник товарів — раз на 15 хв.
 */
export const COPY_EXPORT_CHANNEL = 'desktop:lan-copy:export'
export const COPY_EVERY_MS: Record<CopyGroup, number> = { orders: 2 * 60_000, catalog: 15 * 60_000 }
/** Захист від нескінченного циклу, якщо головний ПК відповідає некоректно. */
const MAX_PAGES_PER_TABLE = 200

export interface CopySyncDeps {
  store: LanCopyStore
  status: () => { mode: string; connected: boolean; viaInternet?: boolean }
  session: () => LanSession | null
  invoke: (channel: string, args: unknown[], session: LanSession) => Promise<unknown>
  now?: () => number
  onEvent?: (event: string, details: Record<string, unknown>) => void
}

function checkedPage(value: unknown, table: string): CopyPage {
  const page = value as CopyPage | null
  if (!page || page.table !== table || !Array.isArray(page.columns) || !Array.isArray(page.rows)
    || page.columns.some(column => typeof column !== 'string') || page.rows.some(row => !Array.isArray(row) || row.length !== page.columns.length)
    || (page.next !== null && typeof page.next !== 'string') || typeof page.at !== 'string') {
    throw new Error(`Головний ПК повернув некоректну частину копії (${table})`)
  }
  return page
}

export class LanCopySync {
  private flight: Promise<void> | null = null
  private lastTry: Partial<Record<CopyGroup, number>> = {}

  constructor(private readonly deps: CopySyncDeps) {}

  private now(): number { return this.deps.now?.() ?? Date.now() }

  /** Групи, яким пора оновитись (ще не було копії або минув строк від останньої спроби). */
  due(): CopyGroup[] {
    const stamps = this.deps.store.stamps()
    return COPY_GROUPS.filter(group => {
      const last = Math.max(this.lastTry[group] ?? 0, Date.parse(stamps[group] ?? '') || 0)
      return this.now() - last >= COPY_EVERY_MS[group]
    })
  }

  /** Один прохід: тихо нічого не робить без звʼязку, без входу працівника або через інтернет. */
  tick(): Promise<void> {
    if (this.flight) return this.flight
    const status = this.deps.status()
    const session = this.deps.session()
    if (status.mode !== 'client' || !status.connected || status.viaInternet || !session) return Promise.resolve()
    const groups = this.due()
    if (!groups.length) return Promise.resolve()
    this.flight = (async () => {
      let updating: CopyGroup | undefined
      try {
        for (const group of groups) {
          updating = group
          this.lastTry[group] = this.now()
          const started = this.now()
          const pages: CopyPage[] = []
          let at = ''
          for (const spec of COPY_TABLES.filter(candidate => candidate.group === group)) {
            let after = ''
            for (let index = 0; ; index++) {
              if (index >= MAX_PAGES_PER_TABLE) throw new Error(`Забагато частин копії (${spec.table})`)
              const page = checkedPage(await this.deps.invoke(COPY_EXPORT_CHANNEL, [{ table: spec.table, after }], session), spec.table)
              const tenantIndex = page.columns.indexOf('tenant_id')
              if (tenantIndex < 0 || page.rows.some(row => row[tenantIndex] !== session.tenant_id)) throw new Error('Копія належить іншому магазину')
              pages.push(page)
              if (!at) at = page.at
              if (page.next === null) break
              if (page.next <= after) throw new Error(`Головний ПК повернув частини копії не по порядку (${spec.table})`)
              after = page.next
            }
          }
          await this.deps.store.install(group, pages, at || new Date(this.now()).toISOString())
          this.deps.onEvent?.('lan-copy-updated', { group, rows: pages.reduce((sum, page) => sum + page.rows.length, 0), ms: this.now() - started })
        }
      } catch (error) {
        if (updating) this.lastTry[updating] = this.now() - COPY_EVERY_MS[updating] + 30_000
        throw error
      }
    })().finally(() => { this.flight = null })
    return this.flight
  }

  settle(): Promise<void> {
    return (this.flight ?? Promise.resolve()).catch(() => undefined)
  }
}
