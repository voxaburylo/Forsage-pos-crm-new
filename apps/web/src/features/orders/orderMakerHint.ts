import { MAKER_CODES } from './makerCodes'

const knownMakers = new Set(Object.values(MAKER_CODES).flat().filter(maker => maker.length >= 3))
export function explicitMaker(text: string): string | undefined {
  const names = text.toUpperCase().split(/[^A-Z0-9]+/).filter(word => knownMakers.has(word))
  return new Set(names).size === 1 ? names[0] : undefined
}
