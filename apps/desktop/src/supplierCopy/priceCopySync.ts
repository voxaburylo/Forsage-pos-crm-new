import type { CopyConnection, CopyRow, CopyWarehouse, PriceCopyStore } from './priceCopyStore'

/**
 * Завантаження копії прайсів постачальників на головний ПК (04.12.2026). Один крок — один запит до сервера
 * (заголовок або одна порція до 2 000 рядків), між кроками пауза: ні сервер, ні каса цього не помічають.
 *
 * Порядок:
 *  1. заголовок — які постачальники підключені, їх склади й строки;
 *  2. постачальник, якого ще не копіювали цілком (або копіювали понад тиждень тому), — повний прохід порціями;
 *  3. коли повних проходів не лишилось — зміни від останньої звірки (ціна продажу, залишок, назва), раз на 3 години.
 * Місце, де зупинились, лежить у самому файлі копії: вимкнули ПК чи зник інтернет — продовжимо з тієї ж порції.
 * Прайс, більший за домовлену межу (GPL буває 800+ тис. рядків), у копію не береться.
 */
export const CHANGES_EVERY_MS = 3 * 60 * 60_000
export const FULL_EVERY_MS = 7 * 24 * 60 * 60_000
export const STEP_PAUSE_MS = 10_000
export const IDLE_CHECK_MS = 5 * 60_000
export const OFFLINE_RETRY_MS = 5 * 60_000

export interface ChangeCursor { u: string; c: string; e: string }
export interface CopyHead { now: string; page: number; max_per_connection: number; connections: CopyConnection[]; warehouses: CopyWarehouse[] }

interface CopyState {
  /** Час бази (як його дав сервер), до якого зміни вже застосовано. null — змін ще не брали. */
  since: string | null
  /** Коли (мс) востаннє дійшли до кінця змін. */
  checkedAt: number | null
  full: { connection: string; after: string; pass: number } | null
  changes: { since: string; cursor: ChangeCursor | null; nextSince: string } | null
}
const EMPTY: CopyState = { since: null, checkedAt: null, full: null, changes: null }
const STATE_KEY = 'sync_state'

export type CopyRequest = { mode: 'head' } | { mode: 'full'; connection: string; after: string } | { mode: 'changes'; since: string; cursor: ChangeCursor | null }
export interface PriceCopySyncDeps {
  store: PriceCopyStore
  /** Запит до сервера ключем головного ПК; кидає помилку, коли зв'язку немає. */
  fetch: (request: CopyRequest) => Promise<unknown>
  now?: () => number
  onEvent?: (event: string, details: Record<string, unknown>) => void
}

export type StepResult = 'idle' | 'working'

export function readCopyState(store: PriceCopyStore): CopyState {
  try {
    const parsed = JSON.parse(store.meta(STATE_KEY) ?? 'null') as Partial<CopyState> | null
    if (!parsed || typeof parsed !== 'object') return { ...EMPTY }
    return { since: typeof parsed.since === 'string' ? parsed.since : null, checkedAt: typeof parsed.checkedAt === 'number' ? parsed.checkedAt : null,
      full: parsed.full && typeof parsed.full.connection === 'string' ? { connection: parsed.full.connection, after: String(parsed.full.after ?? ''), pass: Number(parsed.full.pass) || 0 } : null,
      changes: parsed.changes && typeof parsed.changes.since === 'string' && typeof parsed.changes.nextSince === 'string'
        ? { since: parsed.changes.since, cursor: parsed.changes.cursor ?? null, nextSince: parsed.changes.nextSince } : null }
  } catch { return { ...EMPTY } }
}

/** Коли копію востаннє звіряли із сервером (для підпису «копія прайсів від …»); null — копії ще немає. */
export function copyCheckedAt(store: PriceCopyStore): string | null {
  const state = readCopyState(store)
  if (state.checkedAt) return new Date(state.checkedAt).toISOString()
  // Змін ще не брали — тоді час останнього повного проходу.
  return store.fullAt()
}

/** Копією можна користуватись: хоча б один постачальник скопійований цілком. */
export function copyReady(store: PriceCopyStore): boolean {
  return store.fullAt() !== null
}

const isHead = (value: unknown): value is CopyHead => {
  const head = value as CopyHead | null
  return !!head && typeof head.now === 'string' && Array.isArray(head.connections) && Array.isArray(head.warehouses) && Number(head.max_per_connection) > 0
}
const isPage = (value: unknown): value is { rows: CopyRow[]; next: unknown } => !!value && Array.isArray((value as { rows?: unknown }).rows)

/** Один крок завантаження. 'working' — є що робити далі (наступний крок після короткої паузи), 'idle' — усе свіже. */
export async function priceCopyStep(deps: PriceCopySyncDeps): Promise<StepResult> {
  const now = (deps.now ?? Date.now)()
  const { store } = deps
  const state = readCopyState(store)
  const save = () => store.setMeta(STATE_KEY, JSON.stringify(state))

  if (state.full) {
    const answer = await deps.fetch({ mode: 'full', connection: state.full.connection, after: state.full.after })
    if (!isPage(answer)) throw new Error('Сервер віддав незрозумілу порцію прайсу')
    store.applyRows(answer.rows, state.full.pass)
    if (typeof answer.next === 'string' && answer.next) state.full.after = answer.next
    else {
      const removed = store.finishFull(state.full.connection, state.full.pass, new Date(now).toISOString())
      deps.onEvent?.('price-copy-full-done', { connection: state.full.connection, rows: store.connections().find(row => row.id === state.full!.connection)?.rows ?? 0, removed })
      state.full = null
    }
    save()
    return 'working'
  }

  if (state.changes) {
    const answer = await deps.fetch({ mode: 'changes', since: state.changes.since, cursor: state.changes.cursor })
    if (!isPage(answer)) throw new Error('Сервер віддав незрозумілу порцію змін прайсу')
    const result = store.applyRows(answer.rows, now)
    const next = answer.next as ChangeCursor | null
    if (next && typeof next.u === 'string' && typeof next.c === 'string' && typeof next.e === 'string') { state.changes.cursor = next; save(); return 'working' }
    state.since = state.changes.nextSince
    state.checkedAt = now
    state.changes = null
    save()
    deps.onEvent?.('price-copy-changes-done', { written: result.written, removed: result.removed, total: store.count() })
    return 'idle'
  }

  // Нічого не розпочато: чи час звірятись із сервером?
  const stale = store.connections().some(connection => !connection.skipped && (connection.full_at === null || now - Date.parse(connection.full_at) >= FULL_EVERY_MS))
  const due = state.checkedAt === null || now - state.checkedAt >= CHANGES_EVERY_MS
  if (!stale && !due) return 'idle'
  const head = await deps.fetch({ mode: 'head' })
  if (!isHead(head)) throw new Error('Сервер віддав незрозумілий заголовок копії прайсів')
  store.saveHead(head.connections, head.warehouses, head.max_per_connection)
  // Зміни рахуємо від часу, коли почали першу копію: що змінилось під час повного проходу — прийде змінами.
  state.since ??= head.now
  const next = store.connections().find(connection => !connection.skipped && (connection.full_at === null || now - Date.parse(connection.full_at) >= FULL_EVERY_MS))
  if (next) {
    state.full = { connection: next.id, after: '', pass: now }
    deps.onEvent?.('price-copy-full-start', { connection: next.id, name: next.name, total: next.total })
  } else if (store.connections().some(connection => !connection.skipped)) {
    state.changes = { since: state.since, cursor: null, nextSince: head.now }
  } else {
    // Постачальників немає (або всі завеликі): нема що копіювати — перевіримо знову за три години.
    state.since = head.now
    state.checkedAt = now
    save()
    return 'idle'
  }
  save()
  return 'working'
}

export interface PriceCopyRunnerDeps extends PriceCopySyncDeps {
  /** Чи можна зараз іти на сервер (це головний ПК, ключ є, базу не обслуговують). */
  canRun: () => boolean
  setTimer?: (run: () => void, ms: number) => unknown
  clearTimer?: (handle: unknown) => void
}

/** Фонове завантаження: кроки з паузами; без зв'язку — повтор за кілька хвилин. Помилка ніколи не зупиняє касу. */
export class PriceCopyRunner {
  private timer: unknown = null
  private stopped = true
  private busy = false
  private lastError = ''

  constructor(private readonly deps: PriceCopyRunnerDeps) {}

  start(firstDelayMs = 60_000): void {
    if (!this.stopped) return
    this.stopped = false
    this.schedule(firstDelayMs)
  }

  stop(): void {
    this.stopped = true
    if (this.timer !== null) (this.deps.clearTimer ?? (clearTimeout as (handle: unknown) => void))(this.timer)
    this.timer = null
  }

  private schedule(ms: number): void {
    if (this.stopped) return
    const handle = (this.deps.setTimer ?? ((run, delay) => setTimeout(run, delay)))(() => { void this.tick() }, ms)
    ;(handle as { unref?: () => void } | null)?.unref?.()
    this.timer = handle
  }

  /** Один оберт: крок (якщо можна) і призначення наступного. Повертає паузу до наступного — для тестів. */
  async tick(): Promise<number> {
    if (this.busy || this.stopped) return 0
    this.busy = true
    let pause = IDLE_CHECK_MS
    try {
      if (this.deps.canRun()) pause = (await priceCopyStep(this.deps)) === 'working' ? STEP_PAUSE_MS : IDLE_CHECK_MS
      this.lastError = ''
    } catch (error) {
      pause = OFFLINE_RETRY_MS
      const text = error instanceof Error ? error.message : String(error)
      // Без інтернету помилка повторюється — у журнал пишемо лише зміну стану.
      if (text !== this.lastError) { this.lastError = text; this.deps.onEvent?.('price-copy-error', { error: text }) }
    } finally { this.busy = false }
    this.schedule(pause)
    return pause
  }
}
