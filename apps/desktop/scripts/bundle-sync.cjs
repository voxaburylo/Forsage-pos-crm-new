const fs = require('node:fs')
const path = require('node:path')
const esbuild = require(path.resolve(__dirname, '../../../node_modules/esbuild'))
const server = path.resolve(__dirname, '../../../server/src')
const out = path.resolve(__dirname, '../dist/link')
fs.mkdirSync(out, { recursive: true })
esbuild.buildSync({
  entryPoints: [path.join(server, 'localSyncWorker.ts')],
  outfile: path.join(out, 'localSyncWorker.cjs'), bundle: true, platform: 'node', format: 'cjs',
  target: 'node22', external: ['pg-native'], logLevel: 'warning',
})
fs.copyFileSync(path.join(server, 'db/supabase-prod-ca.crt'), path.join(out, 'supabase-prod-ca.crt'))
