import patterns from './vinPatterns.json'

// МВС України, CC BY 4.0. See vinPatterns.json for the source and
// scripts/build-vin-patterns.mjs for the sample sizes and ambiguity filters.
type Pattern = { make: string; model?: string }
const prefixes = new Map<string, Pattern | null>()
for (const [label, codes] of Object.entries(patterns.codes)) {
  const [make, model] = label.split('|')
  const value = label === '?' ? null : { make, model }
  for (const code of codes.split(' ')) prefixes.set(code, value)
}

export function registryVehicle(vin: string): Pattern | null | undefined {
  if (vin.length < 8 || vin.length > 17 || !/^[A-HJ-NPR-Z0-9]+$/.test(vin)) return
  if (vin.length >= 11) {
    const plant = prefixes.get(vin.slice(0, 8) + '*' + vin[10])
    if (plant !== undefined) return plant
  }
  for (let len = 8; len >= 5; len--) {
    const match = prefixes.get(vin.slice(0, len))
    // A more specific, conflicting group vetoes the broader one.
    if (match !== undefined) return match
  }
}

export function registryMake(wmi: string) {
  return prefixes.get(wmi)?.make
}
