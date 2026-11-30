/**
 * Чи це той самий постачальник і той самий номер накладної на різних фото / частинах (30.11.2026).
 *
 * Власник надіслав три фото однієї накладної й отримав відмову: «На фото різні постачальники або номери накладної.
 * Неповну накладну не створено». Реквізити порівнювались буква в букву, а ШІ читає кожне фото окремо:
 * «ТОВ "Автокомфорт"» і «Автокомфорт», «№ 123 від 30.11.2026» і «123», «РН-000123» і «РН-123» — для програми це були
 * «різні» накладні. Тепер порівнюється зміст:
 *   постачальник — без форми власності (ТОВ, ФОП, ПП…), лапок, розділових знаків і регістру; латинські літери, схожі на
 *     кириличні, вважаються тими самими; одна-дві хибні літери розпізнавання в довгому слові не рахуються; коротша назва,
 *     що цілком входить у довшу («Автокомфорт» і «Автокомфорт Плюс»), — та сама;
 *   номер — за цифрами, без «№», «від <дата>», провідних нулів і префікса.
 * Справжня розбіжність — НЕ відмова: береться перше значення, а в чернетку накладної йде помітна примітка (так само, як
 * 25–27.11.2026 зроблено для підсумків). Накладну перевіряє й проводить людина.
 *
 * Копія: apps/web/src/features/ai/aiInvoiceIdentity.ts (однаковість коду звіряє aiInvoiceIdentity.test.ts на сервері).
 */
const LOOKALIKE: Record<string, string> = { a: 'а', b: 'в', c: 'с', e: 'е', h: 'н', i: 'і', k: 'к', m: 'м', o: 'о', p: 'р', t: 'т', x: 'х', y: 'у' }
const LEGAL_FORMS = new Set(['тов', 'тзов', 'фоп', 'пп', 'прат', 'пат', 'ат', 'чп', 'ооо', 'ип', 'сп', 'спд', 'фо', 'мпп', 'кп', 'дп', 'llc', 'ltd', 'inc', 'gmbh'].map(word => fold(word)))

function fold(text: string): string {
  return text.normalize('NFKC').toLowerCase().replace(/[a-z]/g, letter => LOOKALIKE[letter] ?? letter).replace(/ё/g, 'е').replace(/ъ/g, 'ь')
}

/** Слова назви постачальника без форми власності. */
export function supplierWords(name: string): string[] {
  const words = fold(name).split(/[^\p{L}\p{N}]+/u).filter(Boolean)
  const core = words.filter(word => !LEGAL_FORMS.has(word))
  return core.length ? core : words
}

function distance(a: string, b: string, limit: number): number {
  if (Math.abs(a.length - b.length) > limit) return limit + 1
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index)
  for (let i = 1; i <= a.length; i++) {
    const current = [i]
    for (let j = 1; j <= b.length; j++) current[j] = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
    previous = current
  }
  return previous[b.length]
}

/** Одне слово, прочитане двічі: однакове або з однією-двома хибними літерами в довгому слові. */
function sameWord(a: string, b: string): boolean {
  if (a === b) return true
  const shorter = Math.min(a.length, b.length)
  const allowed = shorter >= 10 ? 2 : shorter >= 6 ? 1 : 0
  return allowed > 0 && distance(a, b, allowed) <= allowed
}

export function sameSupplier(a: string, b: string): boolean {
  const first = supplierWords(a), second = supplierWords(b)
  if (!first.length || !second.length) return first.length === second.length
  if (first.join('') === second.join('') || sameWord(first.join(''), second.join(''))) return true
  // Значущі слова (від трьох літер; ініціали не рахуються) коротшої назви всі є в довшій.
  const significant = (words: string[]) => { const long = words.filter(word => word.length >= 3); return long.length ? long : words }
  const [small, large] = [significant(first), significant(second)].sort((x, y) => x.length - y.length)
  return small.every(word => large.some(other => sameWord(word, other)))
}

/** Цифри номера накладної: без дати «від …», без провідних нулів у кожній групі. Порожньо — цифр немає. */
export function invoiceNumberDigits(value: string): string {
  // Усе після слова «від» / «от» — дата («від 30.11.2026», «від 30 листопада 2026 р.»), до номера не належить.
  const text = fold(value)
    .replace(/(^|[^\p{L}])(?:від|от|вид)(?=$|[^\p{L}]).*$/u, ' ')
    .replace(/\d{1,2}[./]\d{1,2}[./]\d{4}/g, ' ')
  return (text.match(/\d+/g) ?? []).map(run => run.replace(/^0+(?=\d)/, '')).join('-')
}

export function sameInvoiceNumber(a: string, b: string): boolean {
  const first = invoiceNumberDigits(a), second = invoiceNumberDigits(b)
  if (first || second) return first === second
  return fold(a).replace(/[^\p{L}\p{N}]+/gu, '') === fold(b).replace(/[^\p{L}\p{N}]+/gu, '')
}

export type InvoiceIdentityKey = 'supplier_name' | 'invoice_number'
export interface InvoiceIdentity { supplier_name?: string; invoice_number?: string }

/**
 * Додати реквізит із чергового фото / частини. Той самий за змістом — лишається перше значення. Інший — теж лишається
 * перше, а повертається текст примітки для людини (null — розбіжності немає).
 */
export function mergeInvoiceIdentity(merged: InvoiceIdentity, key: InvoiceIdentityKey, value: string, where: string): string | null {
  const text = value.trim()
  if (!text) return null
  const kept = merged[key]
  if (kept === undefined) { merged[key] = text; return null }
  if (kept === text || (key === 'supplier_name' ? sameSupplier(kept, text) : sameInvoiceNumber(kept, text))) return null
  return key === 'supplier_name'
    ? where + ': постачальника прочитано як «' + text + '», а раніше — «' + kept + '». Узято «' + kept + '» — перевірте, що це одна накладна.'
    : where + ': номер накладної прочитано як «' + text + '», а раніше — «' + kept + '». Узято «' + kept + '» — перевірте, що це одна накладна.'
}
