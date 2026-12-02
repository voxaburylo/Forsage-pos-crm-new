import { spawn } from 'node:child_process'
import path from 'node:path'

/**
 * Запуск помічника оновлення (Windows PowerShell), який має пережити вихід програми й справді виконатись.
 *
 * 30.11.2026: оновлення головної каси при перезапуску зупинило касу на 17 хвилин. Помічника запускали
 * `spawn(powershell, …, { detached: true })`. Досліди показали:
 *  - з `detached: true` (процес без консолі) powershell.exe виходить за ~90 мс із кодом 0, НЕ виконавши команду;
 *  - без `detached` виконує, але Node тримає дочірні процеси в завданні Windows «закрити разом із батьком» —
 *    програма виходить, і помічника закривають.
 * Тому помічник не спрацьовував ніколи: теки не мінялись, результату не було, а кожен наступний запуск каси знову
 * «ставив оновлення» й виходив.
 *
 * Робочий спосіб (перевірено з Node і з зібраної програми, батько вже завершився): прихований проміжний
 * `cmd.exe /c start "" /b powershell …`. cmd — звичайний дочірній процес (має приховану консоль), а запущений ним
 * powershell — «онук»: він успадковує консоль, але не входить у завдання батька й живе після виходу програми.
 * Чекаємо завершення cmd (код 0): лише тоді відомо, що онука запущено, і програмі можна виходити.
 *
 * Командний рядок cmd.exe обмежений 8 191 символом, а скрипт оновлення ПК менеджера в base64 — близько 30 000.
 * Тому скрипт іде змінною середовища FORSAGE_HELPER_SCRIPT (base64, UTF-8), а в командному рядку — сталий короткий
 * запускач, який її виконує. Скрипти — сталі частини програми, ззовні в них нічого не підставляється.
 *
 * Перевірка під справжнім Electron — scripts/update-helper-launch-electron-smoke.cjs (у CI).
 */
export const HELPER_SCRIPT_ENV = 'FORSAGE_HELPER_SCRIPT'
/** Одна змінна середовища Windows — до 32 767 символів; лишаємо запас. */
export const HELPER_SCRIPT_LIMIT = 30_000
export const HELPER_BOOTSTRAP = '& ([ScriptBlock]::Create([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($env:' + HELPER_SCRIPT_ENV + '))))'

export function powershellPath(systemRoot: string | undefined): string {
  if (!systemRoot || !path.isAbsolute(systemRoot) || /["%!^&|<>]/.test(systemRoot)) throw Error('Windows PowerShell location is unavailable')
  return path.join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
}

/** Рядок для `cmd.exe /d /s /c "…"`: сталий запускач у base64 (жодних символів, які cmd трактує по-своєму). */
export function helperCommandLine(systemRoot: string | undefined): string {
  const encoded = Buffer.from(HELPER_BOOTSTRAP, 'utf16le').toString('base64')
  return `start "" /b "${powershellPath(systemRoot)}" -NoLogo -NoProfile -NonInteractive -EncodedCommand ${encoded}`
}

/** Робоча тека помічника: тека Windows — ніколи не тека програми, яку він міняє. */
export function helperWorkingDirectory(systemRoot: string | undefined): string {
  powershellPath(systemRoot)
  return path.join(String(systemRoot), 'System32')
}

export function helperScriptValue(script: string): string {
  const value = Buffer.from(script, 'utf8').toString('base64')
  if (value.length > HELPER_SCRIPT_LIMIT) throw Error('Update helper script exceeds the environment variable limit')
  return value
}

/**
 * Запустити скрипт помічника так, щоб він пережив вихід цієї програми. Повертається, коли помічника вже запущено.
 * `env` — середовище помічника (завдання передається змінною середовища); до нього додається сам скрипт.
 */
export async function launchSurvivingPowerShell(input: { systemRoot: string | undefined; script: string; env: NodeJS.ProcessEnv; timeoutMs?: number }): Promise<void> {
  if (process.platform !== 'win32') throw Error('Update helper is available only on Windows')
  const line = helperCommandLine(input.systemRoot)
  const cmd = path.join(String(input.systemRoot), 'System32', 'cmd.exe')
  // НЕ detached (інакше cmd теж лишиться без консолі) і без оболонки Node: аргументи передаються як є.
  // 01.12.2026: перша жива установка впала «тека app зайнята»: ярлик і фонове завдання запускають касу з робочою текою =
  // тека програми, помічник успадковував її як свою робочу й сам не давав її перенести. Робоча тека помічника — Windows.
  const child = spawn(cmd, ['/d', '/s', '/c', '"' + line + '"'], { windowsHide: true, windowsVerbatimArguments: true, stdio: 'ignore',
    cwd: helperWorkingDirectory(input.systemRoot),
    env: { ...input.env, [HELPER_SCRIPT_ENV]: helperScriptValue(input.script) } })
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(Error('Update helper launcher did not finish')), input.timeoutMs ?? 15_000)
    child.once('error', error => { clearTimeout(timer); reject(error) })
    child.once('exit', code => { clearTimeout(timer); if (code === 0) resolve(); else reject(Error('Update helper launcher exited with code ' + code)) })
  })
}
