import * as nodeFs from 'node:fs'

/**
 * Файлова система БЕЗ «розкриття» asar-архівів — для коду, що копіює й звіряє саму програму.
 *
 * 30.11.2026: перше справжнє «оновлення при перезапуску» на головній касі не встановилось:
 *   «ENOENT,  not found in …\updates\main-till\app\resources\app.asar».
 * Усередині Electron звичайний модуль fs сприймає файл *.asar як теку (архів): прочитати, порахувати SHA-256 чи
 * скопіювати сам файл app.asar ним не можна. Тести йшли під звичайним Node й цього не бачили; під Electron це ловить
 * scripts/main-till-update-electron-smoke.cjs.
 *
 * У Electron — його модуль 'original-fs' (той самий fs без asar); поза Electron (тести, скрипти) — звичайний fs.
 * Використовувати всюди, де шлях може вести на *.asar: оновлення головної каси, тека програми ПК менеджера.
 */
export function plainFs(): typeof nodeFs {
  if (!process.versions.electron || typeof require !== 'function') return nodeFs
  try { return require('original-fs') as typeof nodeFs } catch { return nodeFs }
}
