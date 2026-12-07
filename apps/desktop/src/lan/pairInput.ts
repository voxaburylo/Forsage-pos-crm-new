/**
 * Перевірка того, що екран першого запуску нового ПК надсилає в desktop:lan:pair (винесено з main.ts 07.12.2026).
 * Два способи: код підключення з налаштувань головного ПК або — з 07.12.2026 — телефон і пароль власника
 * чи адміністратора (головний ПК сам віддає код, ownerPairing.ts).
 */
export type PairInput =
  | { kind: 'code'; hubAddress: string; accessKey: string; port?: number }
  | { kind: 'owner'; hubAddress: string; phone: string; password: string; port?: number }

export function parsePairInput(input: unknown): PairInput {
  if (!input || typeof input !== 'object') throw new Error('Вкажіть головний ПК та код підключення')
  const candidate = input as Record<string, unknown>
  const portOk = candidate.port === undefined || (Number.isInteger(candidate.port) && Number(candidate.port) >= 1024 && Number(candidate.port) <= 65535)
  if (typeof candidate.hubAddress !== 'string' || !candidate.hubAddress.trim() || candidate.hubAddress.length > 256 || !portOk) {
    throw new Error('Некоректні налаштування підключення')
  }
  const port = candidate.port as number | undefined
  if (candidate.ownerPhone !== undefined || candidate.ownerPassword !== undefined) {
    if (typeof candidate.ownerPhone !== 'string' || !candidate.ownerPhone.trim() || candidate.ownerPhone.length > 64) throw new Error('Вкажіть номер телефону власника чи адміністратора')
    if (typeof candidate.ownerPassword !== 'string' || !candidate.ownerPassword || candidate.ownerPassword.length > 1024) throw new Error('Вкажіть пароль')
    return { kind: 'owner', hubAddress: candidate.hubAddress, phone: candidate.ownerPhone.trim(), password: candidate.ownerPassword, port }
  }
  if (typeof candidate.accessKey !== 'string' || candidate.accessKey.length > 256) throw new Error('Некоректні налаштування підключення')
  return { kind: 'code', hubAddress: candidate.hubAddress, accessKey: candidate.accessKey, port }
}
