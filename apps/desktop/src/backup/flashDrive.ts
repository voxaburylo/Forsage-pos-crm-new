import { statSync } from 'node:fs'
import path from 'node:path'

/**
 * Де шукати флешку (04.12.2026, слово власника: «флешку я вставлю пізніше»).
 *  - Windows дає тій самій флешці різні букви (E:, F:…). Папку з копіями впізнаємо за її назвою на іншому диску.
 *  - Поки флешку не вибрано, показуємо власнику диски, які з'явились у комп'ютері, — вибрати одним натиском.
 * Перебираємо лише D:…Z: — це миттєві перевірки наявності теки, без запитів до системи й без вікон.
 */
const isDirectory = (value: string) => { try { return statSync(value).isDirectory() } catch { return false } }
const key = (value: string) => { const resolved = path.resolve(value).toLowerCase(); return resolved.endsWith(path.sep) ? resolved : resolved + path.sep }
const driveRootOf = (value: string) => key(path.parse(path.resolve(value)).root)

/** Корені дисків, які могли б бути флешкою: D:…Z: (C: — диск програми, A:/B: не чіпаємо). Не Windows — порожньо. */
export function driveRoots(): string[] {
  if (process.platform !== 'win32') return []
  return 'DEFGHIJKLMNOPQRSTUVWXYZ'.split('').map(letter => letter + ':' + path.sep)
}

/** Диски, що зараз підключені й не є диском програми. */
export function driveCandidates(dataRoot: string, roots: string[] = driveRoots()): string[] {
  return roots.filter(root => key(root) !== driveRootOf(dataRoot) && isDirectory(root))
}

/**
 * Вибрану папку не видно: шукаємо її на інших дисках — той самий шлях від кореня диска й усередині тека з копіями.
 * Знайдено рівно одну — це та сама флешка з іншою буквою. Жодної чи кілька — null (не вгадуємо).
 */
export function relocateExternalFolder(folder: string, dataRoot: string, markerName: string, roots: string[] = driveRoots()): string | null {
  const resolved = path.resolve(folder)
  // Від якого кореня відлічувати шлях: від того диска зі списку, на якому папка лежала (інакше — від кореня її диска).
  const home = [...roots, path.parse(resolved).root].find(root => key(resolved).startsWith(key(root)))!
  const rest = path.resolve(resolved).slice(path.resolve(home).length)
  const found = roots
    .filter(root => key(root) !== key(home) && key(root) !== driveRootOf(dataRoot))
    .map(root => path.join(root, rest))
    .filter(candidate => isDirectory(path.join(candidate, markerName)))
  return found.length === 1 ? found[0] : null
}
