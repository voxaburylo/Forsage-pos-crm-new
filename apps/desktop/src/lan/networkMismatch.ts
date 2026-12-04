import { isIP } from 'node:net'
import { networkInterfaces } from 'node:os'

/**
 * 04.12.2026 (власник: «ПК менеджера знову відлетів і оновлення не встановились»).
 * Головний ПК був справний: слухав порт, брандмауер пропускав, адреса не мінялась. А ПК менеджера стояв в іншій мережі
 * (інший Wi-Fi чи роздача з телефона) — з головного ПК його не було видно взагалі, останній звʼязок був 02.12.
 * Запит на адресу головного ПК з чужої мережі просто не отримує відповіді, і програма казала «найчастіше це брандмауер
 * Windows на головному ПК» — відправляла шукати не там. Тут — перевірка, яку ПК менеджера може зробити сам:
 * чи є в нього хоч одна адреса в тій самій підмережі, що й головний ПК. Нічого не змінює, лише читає свої адреси.
 */
export interface LocalIpv4 { address: string; netmask: string }

const numeric = (ip: string) => ip.split('.').reduce((acc, part) => (acc * 256 + Number(part)) >>> 0, 0)

/** Адреси цього ПК у локальних мережах. 169.254.x.x — це «мережа не видала адресу», тобто підключення немає. */
export function localIpv4(entries: Array<{ family?: string | number; internal?: boolean; address?: string; netmask?: string }> =
  Object.values(networkInterfaces()).flatMap(value => value ?? [])): LocalIpv4[] {
  const result: LocalIpv4[] = []
  for (const entry of entries) {
    const address = String(entry.address ?? ''), netmask = String(entry.netmask ?? '')
    if ((entry.family !== 'IPv4' && entry.family !== 4) || entry.internal || isIP(address) !== 4 || isIP(netmask) !== 4) continue
    if (address.startsWith('169.254.') || address.startsWith('127.')) continue
    if (!result.some(item => item.address === address)) result.push({ address, netmask })
  }
  return result
}

function hubHost(hubAddress: string): string | null {
  try {
    const raw = String(hubAddress ?? '').trim()
    if (!raw) return null
    const host = new URL(raw.includes('://') ? raw : `http://${raw}`).hostname
    return isIP(host) === 4 ? host : null
  } catch { return null }
}

/**
 * Пояснення, якщо цей ПК не в мережі головного ПК; null — у тій самій мережі (або адресу головного не розібрати),
 * тоді причину шукають далі (брандмауер, вимкнений ПК).
 */
export function otherNetworkReason(hubAddress: string, locals: LocalIpv4[] = localIpv4()): string | null {
  const host = hubHost(hubAddress)
  if (!host || host.startsWith('127.')) return null
  if (!locals.length) {
    return 'Немає зв’язку з головним ПК: цей компʼютер не підключено до мережі (немає ні Wi-Fi, ні кабелю від роутера). '
      + 'Підключіть його до мережі магазину — звʼязок відновиться сам.'
  }
  const hub = numeric(host)
  if (locals.some(local => { const mask = numeric(local.netmask); return mask !== 0 && ((numeric(local.address) & mask) >>> 0) === ((hub & mask) >>> 0) })) return null
  const here = locals.map(local => local.address).slice(0, 3).join(', ')
  return `Немає зв’язку з головним ПК: цей компʼютер зараз в іншій мережі (тут адреса ${here}, головний ПК — ${host}). `
    + 'Найчастіше його підключили до іншого Wi-Fi або до роздачі з телефона. Підключіть його до тієї самої мережі, що й каса '
    + '(Wi-Fi магазину або кабель від того самого роутера), — звʼязок і оновлення відновляться самі.'
}
