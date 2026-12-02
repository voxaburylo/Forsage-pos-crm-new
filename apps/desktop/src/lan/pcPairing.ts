/**
 * 02.12.2026 (власник: «ставлю програму на третій ПК для касира — вона просить вручну ввести IP; ми ж обговорювали,
 * що в одній мережі чи через інтернет програма підключиться сама»).
 * Пошук у мережі (UDP 3211) працює не завжди: брандмауер головного ПК, інша підмережа Wi-Fi. Тоді новий ПК питає головний
 * через інтернет — так само, як телефон (desktop:phone:wifi-pairing): власник чи адміністратор входить на новому ПК своїм
 * логіном, сервер передає запит головному ПК (till-rpc), той відповідає своїми адресами в мережі й кодом підключення.
 * Назва каналу не починається з «desktop:lan:» — інакше сервер не передав би його головному ПК.
 */
export const PC_PAIRING_CHANNEL = 'desktop:pc:pairing'

export interface PcPairing { hosts: string[]; port: number; accessKey: string }

export function pcPairingAnswer(status: { mode: string; addresses?: string[]; port: number; accessKey: string } | undefined): PcPairing {
  if (!status || status.mode !== 'hub') throw new Error('Цей компʼютер не є головним ПК каси. Увімкніть «Головний ПК каси» в налаштуваннях мережі.')
  if (!status.accessKey || status.accessKey.length < 16) throw new Error('На головному ПК ще немає коду підключення. Збережіть налаштування мережі.')
  const hosts = (status.addresses ?? []).filter(address => /^\d{1,3}(?:\.\d{1,3}){3}$/.test(address)).slice(0, 8)
  if (!hosts.length) throw new Error('Головний ПК не бачить своєї адреси в локальній мережі. Перевірте підключення до роутера.')
  return { hosts, port: status.port, accessKey: status.accessKey }
}
