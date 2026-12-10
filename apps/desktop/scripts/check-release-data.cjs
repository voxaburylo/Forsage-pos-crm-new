const fs = require('node:fs')
const path = require('node:path')

// Electron Builder copies the entire electronDist, including files next to electron.exe.
// Never remove an export. Refuse this package and let the owner preserve it separately.
function checkReleaseData(root) {
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    if (entry.isSymbolicLink()) throw new Error('Unexpected link in Windows runtime')
    if (/^Вивантаження$/iu.test(entry.name) || /\.(?:xlsx?|xlsm|csv|sqlite3?|db)(?:-wal|-shm)?$|\.bak$|^\.env(?:\.|$)/i.test(entry.name)) {
      throw new Error('Private data in Windows runtime. Preserve exports separately and rebuild from a clean Electron distribution.')
    }
    if (entry.isDirectory()) checkReleaseData(path.join(root, entry.name))
  }
}
module.exports = { checkReleaseData }
