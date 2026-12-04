import { BrowserWindow } from 'electron'

/**
 * 28.11.2026 (власник: «и окно загрузки»): маленьке вікно «Оновлення програми…» з полосою, поки каса ставить
 * підготовлену версію при запуску. Без мосту до програми, без мережі: лише показ тексту й відсотка.
 */
const PAGE = `<!doctype html><html lang="uk"><head><meta charset="utf-8"><title>Форсаж — оновлення</title>
<style>body{margin:0;font-family:Segoe UI,Arial,sans-serif;background:#111827;color:#fff;display:flex;flex-direction:column;
justify-content:center;height:100vh;padding:0 32px;box-sizing:border-box;user-select:none}
h1{margin:0 0 6px;font-size:26px}p{margin:0 0 18px;color:#d1d5db;font-size:14px}
.bar{height:8px;background:#374151;border-radius:4px;overflow:hidden}.fill{height:100%;width:0;background:#10b981;transition:width .2s}
small{display:block;margin-top:10px;color:#9ca3af;font-size:12px}</style></head>
<body><h1>ФОРСАЖ</h1><p id="t">Оновлення програми…</p><div class="bar"><div class="fill" id="f"></div></div>
<small>__NOTE__</small>
<script>window.setProgress=function(p,t){document.getElementById('f').style.width=Math.round(p*100)+'%';document.getElementById('t').textContent=t}</script>
</body></html>`

export interface UpdateSplash { progress(fraction: number, text: string): void; close(): void }

const UPDATE_NOTE = "Не вимикайте комп'ютер. Каса відкриється сама."
const escapeHtml = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/** note — рядок під смугою; 04.12.2026 цим самим вікном показуємо «Копія на флешку…» при закритті каси. */
export async function openUpdateSplash(title: string, note = UPDATE_NOTE): Promise<UpdateSplash> {
  const window = new BrowserWindow({
    width: 480, height: 220, resizable: false, minimizable: false, maximizable: false, fullscreenable: false,
    frame: false, center: true, alwaysOnTop: true, show: false, backgroundColor: '#111827', title,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, javascript: true },
  })
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  window.webContents.on('will-navigate', event => event.preventDefault())
  await window.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(PAGE.replace('__NOTE__', () => escapeHtml(note))))
  window.show()
  let last = 0
  return {
    progress(fraction, text) {
      if (window.isDestroyed()) return
      const now = Date.now()
      if (now - last < 100 && fraction < 1) return
      last = now
      void window.webContents.executeJavaScript(`window.setProgress(${Math.max(0, Math.min(1, fraction))}, ${JSON.stringify(title + ': ' + text)})`).catch(() => undefined)
    },
    close() { if (!window.isDestroyed()) window.destroy() },
  }
}
