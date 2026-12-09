import { expect, it } from 'vitest'
import { parseCloudConfig } from '../src/link/directCloud'
import { isDesktopChannelAllowed } from '../src/security/desktopAuthorization'
import { webRpcChannelAllowed } from '../src/lan/webRpcChannels'
import { isLanProxyChannel } from '../src/lan/localNetwork'

const project = 'https://store.supabase.co'
const source = 'SUPABASE_URL=' + project + '\nSUPABASE_SERVICE_KEY=fixture\nDATABASE_URL=postgresql://postgres.store:fixture@sample.pooler.supabase.com:6543/postgres?sslmode=disable\nOTHER=ignored'
it('pins the store project and does not import unrelated server settings or TLS overrides', () => {
  const config = parseCloudConfig(source, project)
  expect(Object.keys(config).sort()).toEqual(['DATABASE_URL', 'SUPABASE_SERVICE_KEY', 'SUPABASE_URL'])
  expect(new URL(config.DATABASE_URL).search).toBe('')
  expect(() => parseCloudConfig(source, 'https://other.supabase.co')).toThrow(/Supabase/)
  expect(() => parseCloudConfig(source.replace('postgres.store', 'postgres.other'), project)).toThrow(/Supabase/)
})
it('allows cloud setup only to a local owner, and keeps LAN copy channels out of web requests', () => {
  const channel = 'desktop:link:configure-cloud'
  expect(isDesktopChannelAllowed(channel, 'owner')).toBe(true)
  for (const role of ['admin', 'manager', 'cashier']) expect(isDesktopChannelAllowed(channel, role)).toBe(false)
  expect(isLanProxyChannel(channel)).toBe(false)
  for (const action of [channel, 'desktop:lan-copy:export', 'desktop:orders:accept-customer']) expect(webRpcChannelAllowed(action)).toBe(false)
})
