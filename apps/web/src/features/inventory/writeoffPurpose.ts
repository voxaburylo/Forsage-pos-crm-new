/**
 * 17.12.2026 (слово власника «1.А»): одна вкладка «Списання» з причинами «На шиномонтаж», «На магазин», «Взяв працівник».
 *
 * У базі причина лишається одна з п’яти (damage/expiry/loss/audit/other — так її перевіряють хмара, сервер і каса).
 * Нові причини — це «Інше» з позначкою на початку нотатки, тим самим способом, яким «Для потреб магазину» вже писала
 * «Для потреб магазину — Ім’я: коментар». Тому міграції й нової збірки каси не треба, а старі акти читаються так само.
 */
import type { WriteoffReason } from '@/types/writeoff'

export type WriteoffPurpose = WriteoffReason | 'tire' | 'shop' | 'staff'

/** Порядок у виборі «Причина» нового акта. */
export const WRITEOFF_PURPOSES: readonly WriteoffPurpose[] = ['damage', 'expiry', 'loss', 'tire', 'shop', 'staff', 'audit', 'other']

export const PURPOSE_LABEL: Record<WriteoffPurpose, string> = {
  damage: 'Пошкодження',
  expiry: 'Прострочення',
  loss: 'Нестача',
  tire: 'На шиномонтаж',
  shop: 'На магазин',
  staff: 'Взяв працівник',
  audit: 'Інвентаризація',
  other: 'Інше',
}

export const PURPOSE_COLOR: Record<WriteoffPurpose, 'red' | 'orange' | 'blue' | 'gray' | 'green' | 'yellow'> = {
  damage: 'red', expiry: 'orange', loss: 'red', tire: 'green', shop: 'blue', staff: 'yellow', audit: 'blue', other: 'gray',
}

/** Позначки на початку нотатки. «Для потреб магазину — …» пише каса для «Взяв працівник» (warehouseRepository.createConsumption). */
const PREFIX: Record<'tire' | 'shop' | 'staff', string> = {
  tire: 'На шиномонтаж',
  shop: 'На магазин',
  staff: 'Для потреб магазину —',
}

/**
 * 21.12.2026: «Взяв працівник» каса записує окремою дією, яку дозволяє лише власнику, адміну, менеджеру й касиру
 * (desktopAuthorization.ts, desktop:warehouse:create-consumption) — комірнику цю причину не показуємо, щоб не було відмови.
 */
const STAFF_TAKE_ROLES: readonly string[] = ['owner', 'admin', 'manager', 'cashier']

export function writeoffPurposesFor(role: string | null | undefined): readonly WriteoffPurpose[] {
  return STAFF_TAKE_ROLES.includes(role ?? '') ? WRITEOFF_PURPOSES : WRITEOFF_PURPOSES.filter(purpose => purpose !== 'staff')
}

export function isWriteoffPurpose(value: unknown): value is WriteoffPurpose {
  return typeof value === 'string' && (WRITEOFF_PURPOSES as readonly string[]).includes(value)
}

/** Що записати в акт для вибраної причини («Взяв працівник» пише каса сама — через окрему дію). */
export function writeoffPayload(purpose: Exclude<WriteoffPurpose, 'staff'>, note: string): { reason: WriteoffReason; notes: string | null } {
  const text = note.trim()
  if (purpose === 'tire' || purpose === 'shop') return { reason: 'other', notes: text ? `${PREFIX[purpose]}: ${text}` : PREFIX[purpose] }
  return { reason: purpose, notes: text || null }
}

/** Причина для показу: старі акти «Інше» з такою позначкою теж показуються новою причиною. */
export function writeoffPurposeOf(writeoff: { reason: WriteoffReason; notes?: string | null }): WriteoffPurpose {
  if (writeoff.reason !== 'other') return writeoff.reason
  const notes = (writeoff.notes ?? '').trim().toLowerCase()
  // 21.12.2026 (QA А5): позначка — лише ціле слово з «:» або кінцем, інакше «На магазині розбили…» ставало «На магазин».
  for (const key of ['staff', 'tire', 'shop'] as const) {
    const prefix = PREFIX[key].toLowerCase()
    const rest = notes.slice(prefix.length)
    if (notes.startsWith(prefix) && (rest === '' || prefix.endsWith('—') || /^\s*:/.test(rest))) return key
  }
  return 'other'
}

/** Нотатка без позначки — щоб у списку не писати «На шиномонтаж» двічі. */
export function writeoffNoteText(writeoff: { reason: WriteoffReason; notes?: string | null }): string {
  const notes = (writeoff.notes ?? '').trim()
  const purpose = writeoffPurposeOf(writeoff)
  if (purpose !== 'tire' && purpose !== 'shop' && purpose !== 'staff') return notes
  return notes.slice(PREFIX[purpose].length).replace(/^\s*:\s*/, '').trim()
}

/** У базі (і на касі) фільтр — за причиною; нові причини — це «Інше», тому список «Інше» дочищаємо тут. */
export function storedReasonOf(purpose: WriteoffPurpose): WriteoffReason {
  return purpose === 'tire' || purpose === 'shop' || purpose === 'staff' ? 'other' : purpose
}
