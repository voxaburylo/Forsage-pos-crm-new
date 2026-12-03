/**
 * 03.12.2026 (випадок власника: «коли вводимо штрихкод балончика, його підміняє на щітку»).
 *
 * Накладна Гпл 03.12 мала рядок щітки K2 K503, привʼязаний до старої картки «Проникаюча змазка 250мл» (арт. «0725»).
 * Під час проведення каса взяла з рядка назву, артикул і штрихкод і тихо переписала ними чужу картку: змазка стала щіткою,
 * старий штрихкод балончика лишився в щітці додатковим, залишок змішався.
 *
 * Правило: рядок, привʼязаний до картки, не може одночасно змінити їй і назву, і артикул — це вже інший товар. Каса
 * відмовляє рядку з поясненням; змінити картку свідомо можна кнопкою «Картка» в рядку (повна картка товару).
 * Картки зі службовим артикулом AUTO-… (артикулу ще не було) рядок і далі може назвати й дати їм артикул.
 */
const clean = (value: unknown) => String(value ?? '').trim()
const skuKey = (value: unknown) => clean(value).normalize('NFKC').toLocaleUpperCase('uk-UA')
const nameKey = (value: unknown) => clean(value).normalize('NFKC').toLocaleLowerCase('uk-UA').replace(/\s+/g, ' ')

export function linkedRowRenamesCard(card: { name?: unknown; sku?: unknown }, line: { product_name?: unknown; sku?: unknown }): boolean {
  const cardSku = clean(card.sku), lineSku = clean(line.sku)
  if (!lineSku || !cardSku || /^AUTO-/i.test(cardSku)) return false
  return nameKey(line.product_name) !== nameKey(card.name) && skuKey(lineSku) !== skuKey(cardSku)
}

export function linkedRowRenameMessage(card: { name?: unknown; sku?: unknown }, line: { product_name?: unknown; sku?: unknown }): string {
  return `Рядок привʼязано до картки «${clean(card.name)}» (арт. ${clean(card.sku)}), а в рядку інший товар «${clean(line.product_name)}» `
    + `(арт. ${clean(line.sku)}). Каса не перейменовує чужу картку: якщо це інший товар — виберіть правильну картку пошуком у рядку `
    + 'або зробіть рядок новим товаром; якщо той самий — змініть картку кнопкою «Картка».'
}
