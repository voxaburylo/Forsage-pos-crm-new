// 12.12.2026 (слово власника: «коли додаємо авто — швидкий пошук марки й моделі: почав писати volksw, а воно підтягує»).
// Довідник популярних марок і моделей для підказок у бланку замовлення. Працює без інтернету.
// Пошук і латиницею, і кирилицею: «фольк», «шкода», «пасат», «октавія» — порівнюємо за звучанням (carKey).

export interface CarBrand { name: string; aliases?: string[]; models: string[] }

export const CAR_BRANDS: CarBrand[] = [
  { name: 'Volkswagen', aliases: ['vw', 'фольксваген', 'фольц', 'фольк', 'фолькс'], models: ['Golf', 'Golf Plus', 'Passat', 'Passat CC', 'Polo', 'Jetta', 'Bora', 'Vento', 'Tiguan', 'Touareg', 'Touran', 'Caddy', 'Transporter', 'Multivan', 'Crafter', 'Sharan', 'Amarok', 'Arteon', 'T-Roc', 'Beetle', 'Scirocco', 'Up', 'ID.4'] },
  { name: 'Skoda', aliases: ['шкода'], models: ['Octavia', 'Fabia', 'Superb', 'Rapid', 'Kodiaq', 'Karoq', 'Yeti', 'Roomster', 'Scala', 'Kamiq', 'Felicia', 'Enyaq'] },
  { name: 'Renault', aliases: ['рено'], models: ['Megane', 'Logan', 'Sandero', 'Duster', 'Kangoo', 'Clio', 'Scenic', 'Laguna', 'Fluence', 'Trafic', 'Master', 'Captur', 'Koleos', 'Kadjar', 'Symbol', 'Arkana', 'Dokker', 'Lodgy', 'Zoe'] },
  { name: 'Toyota', models: ['Camry', 'Corolla', 'RAV4', 'Land Cruiser', 'Land Cruiser Prado', 'Auris', 'Avensis', 'Yaris', 'Highlander', 'Hilux', 'Prius', 'C-HR', 'Sequoia', 'Tundra'] },
  { name: 'Hyundai', aliases: ['хендай', 'хундай', 'хюндаі'], models: ['Accent', 'Elantra', 'Sonata', 'Tucson', 'Santa Fe', 'i10', 'i20', 'i30', 'i40', 'ix35', 'Getz', 'Matrix', 'Creta', 'Kona', 'H-1', 'Ioniq'] },
  { name: 'Kia', models: ['Sportage', 'Ceed', 'Rio', 'Sorento', 'Optima', 'Cerato', 'Picanto', 'Soul', 'Carens', 'Venga', 'Niro', 'Stinger', 'K5', 'Carnival'] },
  { name: 'Ford', models: ['Focus', 'Fiesta', 'Mondeo', 'Fusion', 'Kuga', 'Transit', 'Transit Connect', 'Galaxy', 'S-Max', 'C-Max', 'EcoSport', 'Escape', 'Explorer', 'Edge', 'Ranger', 'Mustang'] },
  { name: 'Opel', models: ['Astra', 'Vectra', 'Corsa', 'Insignia', 'Zafira', 'Meriva', 'Omega', 'Combo', 'Vivaro', 'Movano', 'Mokka', 'Antara', 'Frontera', 'Kadett', 'Grandland', 'Crossland'] },
  { name: 'Audi', aliases: ['ауди'], models: ['A3', 'A4', 'A5', 'A6', 'A7', 'A8', 'A1', 'Q3', 'Q5', 'Q7', 'Q8', 'TT', '80', '100', 'e-tron'] },
  { name: 'BMW', aliases: ['бмв', 'бэха', 'беха'], models: ['3 Series', '5 Series', '7 Series', '1 Series', 'X1', 'X3', 'X5', 'X6', 'X7', 'E39', 'E46', 'E60', 'E90', 'F10', 'F30'] },
  { name: 'Mercedes-Benz', aliases: ['mercedes', 'мерседес', 'мерс', 'mb'], models: ['C-Class', 'E-Class', 'S-Class', 'A-Class', 'B-Class', 'ML', 'GLE', 'GLC', 'GLK', 'GL', 'GLS', 'G-Class', 'CLA', 'CLS', 'Vito', 'Viano', 'Sprinter', 'W124', 'W210', 'W211', 'W212'] },
  { name: 'Nissan', models: ['Qashqai', 'X-Trail', 'Juke', 'Note', 'Micra', 'Almera', 'Primera', 'Leaf', 'Navara', 'Pathfinder', 'Murano', 'Tiida', 'Rogue', 'Patrol', 'Sentra'] },
  { name: 'Mitsubishi', aliases: ['міцубісі', 'мітсубісі', 'мицубиси', 'митсубиси'], models: ['Lancer', 'Outlander', 'Pajero', 'Pajero Sport', 'ASX', 'Colt', 'Galant', 'L200', 'Eclipse Cross', 'Grandis', 'Space Star'] },
  { name: 'Mazda', models: ['3', '6', 'CX-5', 'CX-3', 'CX-7', 'CX-9', 'CX-30', '2', '5', '323', '626', 'MX-5'] },
  { name: 'Chevrolet', models: ['Aveo', 'Lacetti', 'Cruze', 'Captiva', 'Epica', 'Spark', 'Niva', 'Orlando', 'Malibu', 'Volt', 'Bolt', 'Tahoe', 'Trax'] },
  { name: 'Daewoo', aliases: ['деу', 'дэу', 'део', 'деу ланос'], models: ['Lanos', 'Sens', 'Nexia', 'Matiz', 'Nubira', 'Leganza', 'Gentra', 'Tacuma', 'Espero'] },
  { name: 'ZAZ', models: ['Lanos', 'Sens', 'Forza', 'Vida', 'Tavria', 'Slavuta'] },
  { name: 'Peugeot', aliases: ['пежо'], models: ['206', '207', '208', '301', '307', '308', '406', '407', '508', '2008', '3008', '5008', 'Partner', 'Expert', 'Boxer', 'Bipper'] },
  { name: 'Citroen', models: ['C4', 'C3', 'C5', 'C1', 'Berlingo', 'C4 Picasso', 'C-Elysee', 'Jumper', 'Jumpy', 'Xsara', 'Nemo', 'C-Crosser'] },
  { name: 'Honda', models: ['Accord', 'Civic', 'CR-V', 'HR-V', 'Jazz', 'Pilot', 'Odyssey', 'FR-V'] },
  { name: 'Lexus', models: ['RX', 'NX', 'ES', 'IS', 'GS', 'LX', 'GX', 'LS', 'UX', 'CT'] },
  { name: 'Fiat', models: ['Doblo', 'Punto', 'Panda', '500', 'Tipo', 'Linea', 'Ducato', 'Scudo', 'Fiorino', 'Bravo', 'Stilo', 'Qubo'] },
  { name: 'Dacia', aliases: ['дачія', 'дачия'], models: ['Logan', 'Sandero', 'Duster', 'Lodgy', 'Dokker', 'Spring'] },
  { name: 'Seat', models: ['Leon', 'Ibiza', 'Toledo', 'Altea', 'Cordoba', 'Alhambra', 'Ateca', 'Arona', 'Tarraco'] },
  { name: 'Subaru', models: ['Forester', 'Outback', 'Impreza', 'Legacy', 'XV', 'Tribeca'] },
  { name: 'Suzuki', models: ['Grand Vitara', 'Vitara', 'SX4', 'Swift', 'Jimny', 'Liana', 'Splash', 'Ignis'] },
  { name: 'Volvo', models: ['XC90', 'XC60', 'XC70', 'XC40', 'S40', 'S60', 'S80', 'V40', 'V50', 'V60', 'V70'] },
  { name: 'Land Rover', aliases: ['ленд ровер', 'лендровер', 'ленд-ровер'], models: ['Range Rover', 'Range Rover Sport', 'Range Rover Evoque', 'Discovery', 'Discovery Sport', 'Freelander', 'Defender'] },
  { name: 'Jeep', aliases: ['джип'], models: ['Grand Cherokee', 'Cherokee', 'Compass', 'Renegade', 'Wrangler', 'Patriot'] },
  { name: 'Porsche', models: ['Cayenne', 'Macan', 'Panamera', '911', 'Taycan'] },
  { name: 'Infiniti', models: ['QX50', 'QX56', 'QX60', 'QX70', 'QX80', 'FX35', 'FX37', 'G35', 'Q50'] },
  { name: 'Mini', models: ['Cooper', 'Countryman', 'One', 'Clubman'] },
  { name: 'Lada', aliases: ['ваз', 'vaz', 'жигулі', 'жигули'], models: ['2101', '2106', '2107', '2109', '2110', 'Priora', 'Kalina', 'Granta', 'Niva', 'Vesta', 'Largus'] },
  { name: 'Geely', aliases: ['джилі', 'джили'], models: ['CK', 'MK', 'Emgrand', 'Coolray', 'Atlas'] },
  { name: 'Chery', models: ['Tiggo', 'Amulet', 'QQ', 'Elara', 'Jaggi', 'Arrizo'] },
  { name: 'Great Wall', aliases: ['грейт вол', 'грейт волл'], models: ['Hover', 'Haval', 'Wingle', 'Safe'] },
  { name: 'SsangYong', aliases: ['санг йонг', 'ссанг йонг', 'санйонг'], models: ['Kyron', 'Rexton', 'Actyon', 'Korando', 'Tivoli'] },
  { name: 'Tesla', models: ['Model 3', 'Model S', 'Model X', 'Model Y'] },
  { name: 'Alfa Romeo', models: ['159', '156', '147', 'Giulietta', 'Giulia', 'Stelvio', 'MiTo'] },
  { name: 'Jaguar', aliases: ['ягуар'], models: ['XF', 'XE', 'XJ', 'F-Pace', 'E-Pace', 'X-Type', 'S-Type'] },
  { name: 'Smart', models: ['ForTwo', 'ForFour'] },
  { name: 'Iveco', models: ['Daily'] },
]

const CYRILLIC: Record<string, string> = {
  а: 'a', б: 'b', в: 'v', г: 'g', ґ: 'g', д: 'd', е: 'e', ё: 'e', є: 'ie', ж: 'zh', з: 'z', и: 'i', і: 'i', ї: 'i', й: 'i',
  к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'h', ц: 'ts', ч: 'ch',
  ш: 'sh', щ: 'shch', ъ: '', ы: 'i', ь: '', э: 'e', ю: 'iu', я: 'ia',
}

/** Ключ «за звучанням»: латиниця й кирилиця пишуться однаково («пасат» = «Passat», «октавія» = «Octavia»). */
export function carKey(text: string): string {
  let out = ''
  for (const char of text.toLowerCase().normalize('NFD')) {
    if (char in CYRILLIC) out += CYRILLIC[char]
    else if ((char >= 'a' && char <= 'z') || (char >= '0' && char <= '9')) out += char
  }
  out = out.split('ph').join('f')
  let sounded = ''
  for (let at = 0; at < out.length; at++) {
    const char = out[at]
    const next = out[at + 1] ?? ''
    if (char === 'c') sounded += next === 'h' ? 's' : 'eiy'.includes(next) && next ? 's' : 'k'
    else if (char === 'q') sounded += 'k'
    else if (char === 'x') sounded += 'ks'
    else if (char === 'w') sounded += 'v'
    else if (char === 'y') sounded += 'i'
    else if (char === 'z') sounded += 's'
    else sounded += char
  }
  // Повтори літер прибираємо («Passat» = «пасат»), «sh» → «s», «ts» → «s» («Getz» = «гетц»).
  return collapse(collapse(sounded).split('sh').join('s').split('ts').join('s'))
}

function collapse(text: string): string {
  let out = ''
  for (const char of text) if (out[out.length - 1] !== char) out += char
  return out
}

function words(text: string): string[] {
  return text.trim().split(' ').map(word => word.trim()).filter(Boolean)
}

function startsLike(candidate: string, query: string): boolean {
  const q = carKey(query)
  if (!q) return false
  if (carKey(candidate).startsWith(q)) return true
  return words(candidate).some(word => carKey(word).startsWith(q))
}

const POPULAR = 8

/** Марка за точною назвою чи її іншим написанням («фольксваген», «VOLKSWAGEN», «vw»). */
export function findCarBrand(text: string): CarBrand | undefined {
  const key = carKey(text)
  if (!key) return undefined
  return CAR_BRANDS.find(brand => carKey(brand.name) === key || (brand.aliases ?? []).some(alias => carKey(alias) === key))
}

export function brandSuggestions(text: string, limit = POPULAR): string[] {
  const value = text.trim()
  if (!value) return CAR_BRANDS.slice(0, limit).map(brand => brand.name)
  const exact = findCarBrand(value)
  if (exact && exact.name.toLowerCase() === value.toLowerCase()) return []
  return CAR_BRANDS
    .filter(brand => startsLike(brand.name, value) || (brand.aliases ?? []).some(alias => startsLike(alias, value)))
    .slice(0, limit)
    .map(brand => brand.name)
}

export function modelSuggestions(brandText: string, text: string, limit = POPULAR): string[] {
  const brand = findCarBrand(brandText)
  if (!brand) return []
  const value = text.trim()
  if (!value) return brand.models.slice(0, limit)
  if (brand.models.some(model => model.toLowerCase() === value.toLowerCase())) return []
  return brand.models.filter(model => startsLike(model, value)).slice(0, limit)
}

/** Марка на початку рядка «Volkswagen Golf 2008» — перші одне-три слова. */
export function splitCarText(text: string): { brand?: CarBrand; rest: string } {
  const parts = words(text)
  for (let take = Math.min(3, parts.length); take >= 1; take--) {
    const brand = findCarBrand(parts.slice(0, take).join(' '))
    if (brand) return { brand, rest: parts.slice(take).join(' ') }
  }
  return { rest: text.trim() }
}

/** Одне поле «Марка, модель, рік»: спершу марки, після марки й пробілу — її моделі. */
export function carTextSuggestions(text: string, limit = POPULAR): string[] {
  if (!text.trim()) return brandSuggestions('', limit).map(name => name + ' ')
  const { brand, rest } = splitCarText(text)
  if (!brand) return words(text).length === 1 ? brandSuggestions(text, limit).map(name => name + ' ') : []
  const endsWithSpace = text.endsWith(' ')
  if (!rest) return brand.models.slice(0, limit).map(model => `${brand.name} ${model} `)
  // Модель уже дописана (далі пробіл — людина пише рік) — не заважаємо.
  if (endsWithSpace && brand.models.some(model => carKey(model) === carKey(rest))) return []
  if (words(rest).some(word => word.length === 4 && Number(word) > 1900)) return []
  return modelSuggestions(brand.name, rest, limit).map(model => `${brand.name} ${model} `)
}

/** Назва марки й моделі з довідника, якщо збігаються («VOLKSWAGEN» → «Volkswagen», «GOLF» → «Golf»). */
export function tidyCarName(brandText: string, modelText = ''): { make: string; model: string } {
  const brand = findCarBrand(brandText)
  const make = brand?.name ?? titleCase(brandText)
  const model = brand?.models.find(name => carKey(name) === carKey(modelText)) ?? (modelText === modelText.toUpperCase() ? titleCase(modelText) : modelText)
  return { make, model: model.trim() }
}

function titleCase(text: string): string {
  return text.trim().toLowerCase().split(' ').map(word => word ? word[0].toUpperCase() + word.slice(1) : word).join(' ')
}
