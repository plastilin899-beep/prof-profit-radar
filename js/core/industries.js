/**
 * Демо-данные отраслей и бенчмарки.
 *
 * Значения — реалистичные ориентиры для малого бизнеса в РФ (демо, не статистика):
 * inputs — стартовые цифры для предпросмотра; bench — «здоровые» ориентиры,
 * относительно которых движок ищет точки роста; cac — оценка стоимости
 * привлечения клиента для расчёта бюджета маркетинга.
 *
 * Бенчмарки — медианные ориентиры «хорошего» уровня для отрасли,
 * а не гарантированные нормативы.
 */

export const INDUSTRIES = [
  {
    id: 'beauty',
    name: 'Салон красоты',
    emoji: '💅',
    cac: 500,
    inputs: { avgCheck: 3500, clients: 120, repeat: 60, discount: 8, cogs: 32, fixed: 290000 },
    bench: { repeat: 75, discountMax: 5, cogs: 28, check: 4300, fixedShare: 0.45, margin: 0.22 },
  },
  {
    id: 'cafe',
    name: 'Кафе / кофейня',
    emoji: '☕',
    cac: 150,
    inputs: { avgCheck: 850, clients: 1300, repeat: 25, discount: 2, cogs: 36, fixed: 620000 },
    bench: { repeat: 40, discountMax: 2, cogs: 33, check: 950, fixedShare: 0.5, margin: 0.18 },
  },
  {
    id: 'ecom',
    name: 'Интернет-магазин',
    emoji: '📦',
    cac: 700,
    inputs: { avgCheck: 4200, clients: 300, repeat: 20, discount: 12, cogs: 58, fixed: 340000 },
    bench: { repeat: 30, discountMax: 8, cogs: 55, check: 4800, fixedShare: 0.3, margin: 0.15 },
  },
  {
    id: 'auto',
    name: 'Автосервис',
    emoji: '🔧',
    cac: 900,
    inputs: { avgCheck: 12000, clients: 80, repeat: 50, discount: 5, cogs: 40, fixed: 600000 },
    bench: { repeat: 65, discountMax: 3, cogs: 36, check: 13500, fixedShare: 0.45, margin: 0.18 },
  },
  {
    id: 'fitness',
    name: 'Фитнес-студия',
    emoji: '🏋️',
    cac: 600,
    inputs: { avgCheck: 2800, clients: 110, repeat: 65, discount: 10, cogs: 22, fixed: 300000 },
    bench: { repeat: 78, discountMax: 5, cogs: 20, check: 3300, fixedShare: 0.55, margin: 0.16 },
  },
  {
    id: 'b2b',
    name: 'B2B-услуги',
    emoji: '🤝',
    cac: 15000,
    inputs: { avgCheck: 65000, clients: 10, repeat: 75, discount: 5, cogs: 30, fixed: 480000 },
    bench: { repeat: 85, discountMax: 3, cogs: 28, check: 72000, fixedShare: 0.45, margin: 0.25 },
  },
];

export const INDUSTRY_BY_ID = Object.fromEntries(INDUSTRIES.map((i) => [i.id, i]));

/** «Своя» отрасль: без бенчмарков, только ручной ввод. */
export const CUSTOM_INDUSTRY = {
  id: 'custom',
  name: 'Своя отрасль',
  emoji: '🧭',
  cac: 500,
  inputs: { avgCheck: 5000, clients: 100, repeat: 30, discount: 5, cogs: 40, fixed: 400000 },
  bench: null,
};
