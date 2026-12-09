// Підказки лише для пошуку. Не змінюють прив’язки товарів або назви в довіднику.
const normalize = (value: string) => value.normalize('NFKC').trim().toLocaleLowerCase('uk')
  .replace(/і/g, 'и').replace(/ё/g, 'е').replace(/э/g, 'е').replace(/ы/g, 'и').replace(/[\s-]+/g, ' ')

const equivalents = [
  ['ручний', 'ручной'], ['авто компресор', 'авто компрессор'], ['вихлопна система', 'выхлопная система'],
  ['паливна система', 'топливная система'], ['охолоджуюча рідина', 'охлаждающая жидкость', 'охолоджувальна рідина'],
  ['гальма', 'тормоза'], ['мастило', 'масло', 'олива'], ['двигун', 'двигатель'],
  ['запалювання', 'зажигание'], ['підвіска', 'подвеска'], ['підшипники', 'подшипники'],
].map(words => words.map(normalize))

export function categoryMatches(name: string, query: string) {
  const text = normalize(name)
  const needle = normalize(query)
  if (text.includes(needle)) return true
  return equivalents.some(group => group.some(term => text.includes(term) &&
    group.some(other => text.replace(term, other).includes(needle))))
}
