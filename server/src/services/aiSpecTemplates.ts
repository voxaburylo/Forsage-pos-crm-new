/**
 * Шаблони характеристик товару за категорією — копія apps/web/src/features/products/productSpecs.ts (ті самі ключі й варіанти).
 * Фонова задача «опис і характеристики» (29.11.2026) заповнює лише ці поля: саме їх показує картка товару.
 * Згенеровано зі шаблонів вебу; сторож — aiDescribeJob.test.ts (розбіжність із вебом валить тест).
 */
export type SpecTemplateField = { key: string; label: string; type: 'number' | 'text' | 'select' | 'area'; unit?: string; options?: string[] }
export type ServerSpecTemplate = { match: string[]; label: string; fields: SpecTemplateField[] }

export const SERVER_SPEC_TEMPLATES: ServerSpecTemplate[] = [
  {
    "match": [
      "шин"
    ],
    "label": "🚗 Характеристики шини",
    "fields": [
      {
        "key": "width",
        "label": "Ширина",
        "type": "number",
        "unit": "мм"
      },
      {
        "key": "profile",
        "label": "Профіль",
        "type": "number",
        "unit": "%"
      },
      {
        "key": "rim",
        "label": "Діаметр диска",
        "type": "number",
        "unit": "\""
      },
      {
        "key": "season",
        "label": "Сезон",
        "type": "select",
        "options": [
          "Літня",
          "Зимова",
          "Всесезонна"
        ]
      },
      {
        "key": "load_index",
        "label": "Індекс навант.",
        "type": "text"
      },
      {
        "key": "speed_index",
        "label": "Індекс швидкості",
        "type": "select",
        "options": [
          "N",
          "P",
          "Q",
          "R",
          "S",
          "T",
          "U",
          "H",
          "V",
          "W",
          "Y",
          "ZR"
        ]
      },
      {
        "key": "runflat",
        "label": "RunFlat",
        "type": "select",
        "options": [
          "Ні",
          "Так"
        ]
      }
    ]
  },
  {
    "match": [
      "акумулятор",
      "аккумулятор",
      "акб"
    ],
    "label": "🔋 Характеристики акумулятора",
    "fields": [
      {
        "key": "capacity",
        "label": "Ємність",
        "type": "number",
        "unit": "Ач"
      },
      {
        "key": "cca",
        "label": "Пусковий струм",
        "type": "number",
        "unit": "А"
      },
      {
        "key": "voltage",
        "label": "Напруга",
        "type": "select",
        "options": [
          "12",
          "24"
        ]
      },
      {
        "key": "case_type",
        "label": "Тип корпусу",
        "type": "select",
        "options": [
          "Європа",
          "Азія",
          "Америка"
        ]
      },
      {
        "key": "polarity",
        "label": "Полярність",
        "type": "select",
        "options": [
          "Пряма (+ зліва)",
          "Зворотна (+ справа)"
        ]
      },
      {
        "key": "terminals",
        "label": "Клеми",
        "type": "select",
        "options": [
          "Стандартні (конус)",
          "Тонкі (Азія)",
          "Під болт",
          "Бокові (Америка)"
        ]
      },
      {
        "key": "bottom_mount",
        "label": "Нижнє кріплення",
        "type": "select",
        "options": [
          "Є (бортик)",
          "Немає"
        ]
      },
      {
        "key": "length",
        "label": "Довжина",
        "type": "number",
        "unit": "мм"
      },
      {
        "key": "width",
        "label": "Ширина",
        "type": "number",
        "unit": "мм"
      },
      {
        "key": "height",
        "label": "Висота",
        "type": "number",
        "unit": "мм"
      },
      {
        "key": "technology",
        "label": "Технологія",
        "type": "select",
        "options": [
          "AGM",
          "EFB",
          "WET",
          "GEL",
          "Ca/Ca"
        ]
      },
      {
        "key": "start_stop",
        "label": "Для Start-Stop",
        "type": "select",
        "options": [
          "Ні",
          "Так"
        ]
      },
      {
        "key": "warranty_m",
        "label": "Гарантія",
        "type": "number",
        "unit": "міс"
      }
    ]
  },
  {
    "match": [
      "лампоч",
      "освітлен",
      "лампи",
      "lamp"
    ],
    "label": "💡 Характеристики лампи",
    "fields": [
      {
        "key": "bulb_type",
        "label": "Тип цоколя",
        "type": "select",
        "options": [
          "H1",
          "H3",
          "H4",
          "H7",
          "H8",
          "H11",
          "H15",
          "HB3",
          "HB4",
          "9005",
          "9006",
          "W5W",
          "T10",
          "P21W",
          "P21/5W",
          "R5W",
          "BAY15d",
          "W21W",
          "LED-H4",
          "LED-H7",
          "LED-H11"
        ]
      },
      {
        "key": "voltage",
        "label": "Напруга",
        "type": "select",
        "options": [
          "12V",
          "24V"
        ]
      },
      {
        "key": "wattage",
        "label": "Потужність",
        "type": "number",
        "unit": "Вт"
      },
      {
        "key": "lumen",
        "label": "Світловий потік",
        "type": "number",
        "unit": "лм"
      },
      {
        "key": "color_temp",
        "label": "Кольорова темп.",
        "type": "number",
        "unit": "K"
      },
      {
        "key": "light_color",
        "label": "Колір світла",
        "type": "select",
        "options": [
          "Білий",
          "Жовтий",
          "Блакитний",
          "RGB"
        ]
      },
      {
        "key": "quantity",
        "label": "К-сть в упаковці",
        "type": "number"
      }
    ]
  },
  {
    "match": [
      "масл",
      "олив",
      "мотор"
    ],
    "label": "🛢 Характеристики оливи",
    "fields": [
      {
        "key": "viscosity",
        "label": "В'язкість SAE",
        "type": "select",
        "options": [
          "0W-16",
          "0W-20",
          "0W-30",
          "0W-40",
          "5W-20",
          "5W-30",
          "5W-40",
          "5W-50",
          "10W-30",
          "10W-40",
          "10W-60",
          "15W-40",
          "20W-50",
          "75W-80",
          "75W-90",
          "80W-90",
          "ATF"
        ]
      },
      {
        "key": "api",
        "label": "Стандарт API",
        "type": "select",
        "options": [
          "SN",
          "SN+",
          "SP",
          "CF",
          "CK-4",
          "CI-4"
        ]
      },
      {
        "key": "acea",
        "label": "Стандарт ACEA",
        "type": "select",
        "options": [
          "A1/B1",
          "A3/B3",
          "A3/B4",
          "A5/B5",
          "C1",
          "C2",
          "C3",
          "C4",
          "C5",
          "E6",
          "E7",
          "E9"
        ]
      },
      {
        "key": "volume",
        "label": "Об'єм",
        "type": "select",
        "options": [
          "0.5 л",
          "1 л",
          "2 л",
          "4 л",
          "5 л",
          "10 л",
          "20 л",
          "60 л",
          "208 л"
        ]
      },
      {
        "key": "synthetic",
        "label": "Тип основи",
        "type": "select",
        "options": [
          "Синтетика",
          "Напівсинтетика",
          "Мінералка"
        ]
      },
      {
        "key": "approved",
        "label": "Допуски виробників",
        "type": "area"
      },
      {
        "key": "ilsac",
        "label": "Стандарт ILSAC",
        "type": "select",
        "options": [
          "GF-5",
          "GF-6A",
          "GF-6B",
          "GF-7"
        ]
      },
      {
        "key": "engine_type",
        "label": "Для двигуна",
        "type": "select",
        "options": [
          "Бензин",
          "Дизель",
          "Бензин і дизель",
          "Газ"
        ]
      }
    ]
  },
  {
    "match": [
      "фільтр масл"
    ],
    "label": "🔧 Характеристики масляного фільтра",
    "fields": [
      {
        "key": "height",
        "label": "Висота",
        "type": "number",
        "unit": "мм"
      },
      {
        "key": "outer_d",
        "label": "Зовн. діаметр",
        "type": "number",
        "unit": "мм"
      },
      {
        "key": "thread",
        "label": "Різьба",
        "type": "text"
      },
      {
        "key": "bypass_psi",
        "label": "Тиск байпасу",
        "type": "number",
        "unit": "psi"
      }
    ]
  },
  {
    "match": [
      "фільтр повітр"
    ],
    "label": "💨 Характеристики повітряного фільтра",
    "fields": [
      {
        "key": "length",
        "label": "Довжина",
        "type": "number",
        "unit": "мм"
      },
      {
        "key": "width",
        "label": "Ширина",
        "type": "number",
        "unit": "мм"
      },
      {
        "key": "height",
        "label": "Висота",
        "type": "number",
        "unit": "мм"
      },
      {
        "key": "shape",
        "label": "Форма",
        "type": "select",
        "options": [
          "Прямокутний",
          "Круглий",
          "Конічний",
          "Панельний"
        ]
      }
    ]
  },
  {
    "match": [
      "фільтр паливн"
    ],
    "label": "⛽ Характеристики паливного фільтра",
    "fields": [
      {
        "key": "fuel_type",
        "label": "Тип палива",
        "type": "select",
        "options": [
          "Бензин",
          "Дизель"
        ]
      },
      {
        "key": "inlet_d",
        "label": "Діаметр вхід",
        "type": "number",
        "unit": "мм"
      },
      {
        "key": "outlet_d",
        "label": "Діаметр вихід",
        "type": "number",
        "unit": "мм"
      },
      {
        "key": "max_pres",
        "label": "Макс. тиск",
        "type": "number",
        "unit": "бар"
      }
    ]
  },
  {
    "match": [
      "фільтр салон"
    ],
    "label": "🌿 Характеристики салонного фільтра",
    "fields": [
      {
        "key": "length",
        "label": "Довжина",
        "type": "number",
        "unit": "мм"
      },
      {
        "key": "width",
        "label": "Ширина",
        "type": "number",
        "unit": "мм"
      },
      {
        "key": "height",
        "label": "Висота",
        "type": "number",
        "unit": "мм"
      },
      {
        "key": "activated",
        "label": "Активоване вугілля",
        "type": "select",
        "options": [
          "Ні",
          "Так"
        ]
      }
    ]
  },
  {
    "match": [
      "гальмівні колодк"
    ],
    "label": "🛑 Характеристики гальмівних колодок",
    "fields": [
      {
        "key": "axle",
        "label": "Вісь",
        "type": "select",
        "options": [
          "Передня",
          "Задня"
        ]
      },
      {
        "key": "material",
        "label": "Матеріал",
        "type": "select",
        "options": [
          "Органіка",
          "Напівметалева",
          "Кераміка"
        ]
      },
      {
        "key": "width",
        "label": "Ширина",
        "type": "number",
        "unit": "мм"
      },
      {
        "key": "height",
        "label": "Висота",
        "type": "number",
        "unit": "мм"
      },
      {
        "key": "thickness",
        "label": "Товщина",
        "type": "number",
        "unit": "мм"
      },
      {
        "key": "with_sensor",
        "label": "З датчиком зносу",
        "type": "select",
        "options": [
          "Ні",
          "Так"
        ]
      }
    ]
  },
  {
    "match": [
      "гальмівні диск"
    ],
    "label": "⭕ Характеристики гальмівного диска",
    "fields": [
      {
        "key": "axle",
        "label": "Вісь",
        "type": "select",
        "options": [
          "Передня",
          "Задня"
        ]
      },
      {
        "key": "diameter",
        "label": "Діаметр",
        "type": "number",
        "unit": "мм"
      },
      {
        "key": "thickness",
        "label": "Товщина нова",
        "type": "number",
        "unit": "мм"
      },
      {
        "key": "min_thick",
        "label": "Мін. товщина",
        "type": "number",
        "unit": "мм"
      },
      {
        "key": "hole_count",
        "label": "К-сть отворів",
        "type": "number"
      },
      {
        "key": "type",
        "label": "Тип",
        "type": "select",
        "options": [
          "Суцільний",
          "Вентильований",
          "Перфорований",
          "З насічками"
        ]
      }
    ]
  },
  {
    "match": [
      "свічк"
    ],
    "label": "⚡ Характеристики свічки запалювання",
    "fields": [
      {
        "key": "thread",
        "label": "Різьба",
        "type": "select",
        "options": [
          "M10",
          "M12",
          "M14",
          "M18"
        ]
      },
      {
        "key": "hex",
        "label": "Ключ",
        "type": "select",
        "options": [
          "14мм",
          "16мм",
          "21мм"
        ]
      },
      {
        "key": "gap",
        "label": "Зазор",
        "type": "number",
        "unit": "мм"
      },
      {
        "key": "reach",
        "label": "Довжина різьби",
        "type": "number",
        "unit": "мм"
      },
      {
        "key": "electrode",
        "label": "Матеріал електрода",
        "type": "select",
        "options": [
          "Нікель",
          "Платина",
          "Іридій",
          "Подвійний платина",
          "Іридій+платина"
        ]
      },
      {
        "key": "heat_range",
        "label": "Калильне число",
        "type": "number"
      }
    ]
  },
  {
    "match": [
      "амортизатор"
    ],
    "label": "🌀 Характеристики амортизатора",
    "fields": [
      {
        "key": "axle",
        "label": "Вісь",
        "type": "select",
        "options": [
          "Передня",
          "Задня"
        ]
      },
      {
        "key": "side",
        "label": "Сторона",
        "type": "select",
        "options": [
          "Ліва",
          "Права",
          "Ліва/Права"
        ]
      },
      {
        "key": "type",
        "label": "Тип",
        "type": "select",
        "options": [
          "Масляний",
          "Газовий",
          "Газомасляний",
          "Пневматичний"
        ]
      },
      {
        "key": "length_min",
        "label": "Довжина стиснутий",
        "type": "number",
        "unit": "мм"
      },
      {
        "key": "length_max",
        "label": "Довжина розтягнут.",
        "type": "number",
        "unit": "мм"
      },
      {
        "key": "upper_mount",
        "label": "Верхнє кріплення",
        "type": "select",
        "options": [
          "Штир",
          "Вухо",
          "Ковзаюче"
        ]
      },
      {
        "key": "lower_mount",
        "label": "Нижнє кріплення",
        "type": "select",
        "options": [
          "Штир",
          "Вухо"
        ]
      }
    ]
  },
  {
    "match": [
      "ремін",
      "ланцюг",
      "грм"
    ],
    "label": "⚙️ Характеристики ременя/ланцюга ГРМ",
    "fields": [
      {
        "key": "type",
        "label": "Тип",
        "type": "select",
        "options": [
          "Ремінь",
          "Ланцюг"
        ]
      },
      {
        "key": "teeth",
        "label": "К-сть зубів",
        "type": "number"
      },
      {
        "key": "width",
        "label": "Ширина",
        "type": "number",
        "unit": "мм"
      },
      {
        "key": "length",
        "label": "Довжина",
        "type": "number",
        "unit": "мм"
      },
      {
        "key": "material",
        "label": "Матеріал",
        "type": "select",
        "options": [
          "Гума",
          "HNBR",
          "HSN"
        ]
      }
    ]
  }
]

export function specTemplateFor(category: string | null | undefined): ServerSpecTemplate | null {
  const lower = String(category ?? '').toLowerCase()
  if (!lower) return null
  return SERVER_SPEC_TEMPLATES.find(row => row.match.some(word => lower.includes(word))) ?? null
}
