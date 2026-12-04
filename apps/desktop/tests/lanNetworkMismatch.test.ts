import { expect, it } from 'vitest'
import { describeLanConnectFailure } from '../src/lan/diagnostics'
import { localIpv4, otherNetworkReason } from '../src/lan/networkMismatch'

const shop = [{ address: '192.168.0.117', netmask: '255.255.255.0' }]
const phoneHotspot = [{ address: '192.168.43.17', netmask: '255.255.255.0' }]

it('says nothing when the manager PC is in the network of the main PC', () => {
  expect(otherNetworkReason('http://192.168.0.105:3210', shop)).toBeNull()
  expect(otherNetworkReason('http://192.168.0.105:3210/forsage-lan/bootstrap', shop)).toBeNull()
  // Два підключення (кабель і Wi-Fi): досить одного в мережі каси.
  expect(otherNetworkReason('192.168.0.105', [...phoneHotspot, ...shop])).toBeNull()
  // Широка маска: 10.0.5.7/8 і 10.9.9.9 — одна мережа.
  expect(otherNetworkReason('http://10.9.9.9:3210', [{ address: '10.0.5.7', netmask: '255.0.0.0' }])).toBeNull()
})

it('names both addresses when the manager PC sits in another network (the case of 04.12.2026)', () => {
  const reason = otherNetworkReason('http://192.168.0.105:3210/forsage-lan/bootstrap', phoneHotspot)
  expect(reason).toContain('в іншій мережі')
  expect(reason).toContain('192.168.43.17')
  expect(reason).toContain('192.168.0.105')
  expect(reason).toContain('роздачі з телефона')
  expect(reason).not.toContain('брандмауер')
})

it('tells apart a PC with no network at all', () => {
  expect(otherNetworkReason('http://192.168.0.105:3210', [])).toContain('не підключено до мережі')
})

it('stays silent when the address of the main PC cannot be judged', () => {
  expect(otherNetworkReason('', phoneHotspot)).toBeNull()
  expect(otherNetworkReason('http://127.0.0.1:3210', phoneHotspot)).toBeNull()
  expect(otherNetworkReason('http://kasa.local:3210', phoneHotspot)).toBeNull()
  expect(otherNetworkReason('not a url at all', phoneHotspot)).toBeNull()
})

it('reads own addresses: IPv4 only, no loopback, no «address not given» 169.254', () => {
  expect(localIpv4([
    { family: 'IPv4', internal: true, address: '127.0.0.1', netmask: '255.0.0.0' },
    { family: 'IPv6', internal: false, address: 'fe80::1', netmask: 'ffff:ffff:ffff:ffff::' },
    { family: 'IPv4', internal: false, address: '169.254.12.7', netmask: '255.255.0.0' },
    { family: 'IPv4', internal: false, address: '192.168.43.17', netmask: '255.255.255.0' },
    { family: 4, internal: false, address: '192.168.0.117', netmask: '255.255.255.0' },
    { family: 'IPv4', internal: false, address: '192.168.43.17', netmask: '255.255.255.0' },
  ])).toEqual([{ address: '192.168.43.17', netmask: '255.255.255.0' }, { address: '192.168.0.117', netmask: '255.255.255.0' }])
  // Кабель витягнуто, Wi-Fi вимкнено: лишилась тільки 169.254 — це «мережі немає».
  expect(otherNetworkReason('http://192.168.0.105:3210', localIpv4([{ family: 'IPv4', internal: false, address: '169.254.12.7', netmask: '255.255.0.0' }])))
    .toContain('не підключено до мережі')
})

it('the «other network» reason replaces the firewall guess only for «no answer», never for «refused»', () => {
  const nested = (code: string) => Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error(code), { code }) })
  const other = otherNetworkReason('http://192.168.0.105:3210', phoneHotspot)
  expect(describeLanConnectFailure(new Error('aborted'), true, other)).toBe(other)
  expect(describeLanConnectFailure(nested('UND_ERR_CONNECT_TIMEOUT'), false, other)).toBe(other)
  expect(describeLanConnectFailure(nested('EHOSTUNREACH'), false, other)).toBe(other)
  // Відмовив у зʼєднанні — головний ПК досяжний, отже мережа та сама: причина інша.
  expect(describeLanConnectFailure(nested('ECONNREFUSED'), false, other)).toContain('режим «Головний ПК каси» не ввімкнено')
  // У тій самій мережі все лишається, як було.
  expect(describeLanConnectFailure(new Error('aborted'), true, otherNetworkReason('http://192.168.0.105:3210', shop))).toContain('брандмауер')
})
