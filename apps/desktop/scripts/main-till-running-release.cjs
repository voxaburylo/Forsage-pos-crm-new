// Яка збірка зараз працює на касі — з «чорної скриньки» (logs/blackbox), подія "build" на початку сеансу.
// 03.12.2026: скринька ділить сеанс на частини по 1 МБ (…-<run>-000000.jsonl, -000001, …), а "build" є лише в ПЕРШІЙ.
// stage-main-till.cjs читав тільки найновіший файл, тож через годину-дві роботи каси (≈1 МБ записів) вже не знаходив збірку
// й відмовляв «збірка на касі (невідома)», хоча каса вміла ставити оновлення. Тепер шукаємо в усіх частинах того самого сеансу.
const fs = require('node:fs')
const path = require('node:path')

// 25.12.2026: дата в назві частини — день запису, тож після півночі той самий сеанс має іншу дату. Сеанс — лише за номером.
const PART = /^blackbox-\d{4}-\d{2}-\d{2}-(.+)-(\d{6})\.jsonl$/

function buildIn(file) {
  try {
    for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
      let event
      try { event = JSON.parse(line) } catch { continue }
      if (event && event.event === 'build' && event.details && typeof event.details.release === 'string') return event.details.release
    }
  } catch { /* файл зник або зайнятий — шукаємо далі */ }
  return null
}

/** Випуск збірки, що працює зараз (найновіший сеанс), або null. */
function runningRelease(ownerRoot) {
  try {
    const dir = path.join(ownerRoot, 'logs', 'blackbox')
    const files = fs.readdirSync(dir).filter(name => name.endsWith('.jsonl'))
      .map(name => ({ name, at: fs.statSync(path.join(dir, name)).mtimeMs })).sort((a, b) => b.at - a.at)
    if (!files.length) return null
    const newest = files[0].name
    const match = PART.exec(newest)
    // Частини того самого сеансу — від першої (там "build") до найновішої.
    const parts = match ? files.map(file => file.name).filter(name => { const other = PART.exec(name); return other && other[1] === match[1] }).sort() : [newest]
    for (const name of parts) {
      const release = buildIn(path.join(dir, name))
      if (release) return release
    }
    return null
  } catch { return null }
}

module.exports = { runningRelease }
