/**
 * PROF PROFIT RADAR — расчётное ядро.
 *
 * Чистые функции без побочных эффектов и без обращения к DOM.
 * Единицы: деньги — рубли, период — месяц (если не указано иное).
 *
 * Модель (см. docs/ARCHITECTURE.md):
 *   продажи      = новые клиенты × (1 + повторные, % / 100)
 *   чек нетто    = средний чек × (1 − скидка, % / 100)
 *   выручка      = чек нетто × продажи
 *   маржа        = выручка × (1 − переменные, % / 100)
 *   прибыль      = маржа − постоянные расходы
 *   рентабельность = прибыль / выручка
 */

/** Метаданные рычагов сценария: фиксированный порядок = порядок декомпозиции waterfall. */
export const LEVERS = [
  {
    key: 'avgCheckPct',
    label: 'Средний чек',
    unit: '%',
    min: 0, max: 50, step: 1,
    hint: 'Допродажи, комплекты, переход на более дорогой тариф',
    costDefault: { oneTime: 35000, monthly: 0 },
    costNote: 'Скрипты допродаж, обучение команды, упаковка офферов',
  },
  {
    key: 'clientsPct',
    label: 'Новые клиенты',
    unit: '%',
    min: 0, max: 100, step: 1,
    hint: 'Реклама, партнёрства, каналы привлечения',
    costDefault: { oneTime: 20000, monthly: null }, // monthly считается от CAC: см. scenarioCosts()
    costNote: 'Бюджет на привлечение = прирост клиентов × стоимость привлечения (CAC)',
  },
  {
    key: 'repeatPct',
    label: 'Повторные покупки',
    unit: 'п.п.',
    min: 0, max: 30, step: 1,
    hint: 'Возврат клиентов: рассылки, программа лояльности, care-сервис',
    costDefault: { oneTime: 30000, monthly: 15000 },
    costNote: 'Программа удержания: сервис, CRM-маркетинг',
  },
  {
    key: 'discountCut',
    label: 'Снижение скидок',
    unit: 'п.п.',
    min: 0, max: 15, step: 0.5,
    hint: 'Аргументация ценности вместо уступок, правила скидок',
    costDefault: { oneTime: 25000, monthly: 0 },
    costNote: 'Обучение продажам, регламент скидок',
  },
  {
    key: 'cogsCut',
    label: 'Переменные затраты',
    unit: 'п.п.',
    min: 0, max: 10, step: 0.5,
    hint: 'Пересмотр закупок, логистики, эквайринга',
    costDefault: { oneTime: 40000, monthly: 0 },
    costNote: 'Аудит закупок и переговоры с поставщиками',
  },
  {
    key: 'fixedCut',
    label: 'Постоянные расходы',
    unit: '%',
    min: 0, max: 30, step: 1,
    hint: 'Отсечение неэффективных расходов и подписок',
    costDefault: { oneTime: 50000, monthly: 0 },
    costNote: 'Управленческий учёт и аудит расходов',
  },
];

export const LEVER_BY_KEY = Object.fromEntries(LEVERS.map((l) => [l.key, l]));
export const LEVER_ORDER = LEVERS.map((l) => l.key);

const LIMITS = {
  avgCheck: { min: 0, max: 100_000_000, def: 3500 },
  clients: { min: 0, max: 10_000_000, def: 120 },
  repeat: { min: 0, max: 300, def: 60 },      // % — коэффициент повторных покупок
  discount: { min: 0, max: 90, def: 8 },      // % от чека
  cogs: { min: 0, max: 95, def: 32 },         // % от выручки
  fixed: { min: 0, max: 1_000_000_000, def: 290_000 },
};

/** Нормализация и клампинг входа. Возвращает полный объект входов модели. */
export function sanitizeInputs(raw = {}) {
  const out = {};
  for (const key of Object.keys(LIMITS)) {
    const { min, max, def } = LIMITS[key];
    let v = Number(raw[key]);
    if (!Number.isFinite(v)) v = def;
    v = Math.min(max, Math.max(min, v));
    out[key] = v;
  }
  return out;
}

/** Ограничение значения рычага его диапазоном; NaN → 0. */
export function clampLever(key, value) {
  const meta = LEVER_BY_KEY[key];
  if (!meta) return 0;
  let v = Number(value);
  if (!Number.isFinite(v)) v = 0;
  return Math.min(meta.max, Math.max(meta.min, v));
}

/**
 * Расчёт модели по входам. Все поля числовые, обычно после sanitizeInputs().
 * @returns {{sales:number, netCheck:number, revenue:number, gross:number,
 *            cogsAbs:number, fixedShare:number, profit:number, margin:number}}
 */
export function computeModel(inputs) {
  const i = sanitizeInputs(inputs);
  const sales = i.clients * (1 + i.repeat / 100);
  const netCheck = i.avgCheck * (1 - i.discount / 100);
  const revenue = netCheck * sales;
  const gross = revenue * (1 - i.cogs / 100);
  const cogsAbs = revenue - gross;
  const profit = gross - i.fixed;
  const margin = revenue > 0 ? profit / revenue : 0;
  const fixedShare = revenue > 0 ? i.fixed / revenue : 0;
  return { sales, netCheck, revenue, gross, cogsAbs, fixedShare, profit, margin };
}

/**
 * Применить рычаги к базовым входам и вернуть новые входы.
 * avgCheckPct/clientsPct/fixedCut — относительные, остальные — в п.п.
 */
export function applyLevers(inputs, levers = {}) {
  const i = sanitizeInputs(inputs);
  const l = {};
  for (const key of LEVER_ORDER) l[key] = clampLever(key, levers[key] ?? 0);

  const avgCheck = i.avgCheck * (1 + l.avgCheckPct / 100);
  const clients = i.clients * (1 + l.clientsPct / 100);
  const repeat = i.repeat + l.repeatPct;
  const discount = Math.max(0, i.discount - l.discountCut);
  const cogs = Math.max(0, i.cogs - l.cogsCut);
  const fixed = i.fixed * (1 - l.fixedCut / 100);

  return sanitizeInputs({ avgCheck, clients, repeat, discount, cogs, fixed });
}

/**
 * Затраты на внедрение сценария.
 *
 * Правило учёта бюджета (см. docs/ARCHITECTURE.md):
 * - **Автооценка** (поле бюджета пусто/null): разовые и ежемесячные затраты
 *   складываются по активным (значение > 0) рычагам из costDefault; для
 *   «Новых клиентов» monthly = clientsPct/100 × клиенты × CAC.
 * - **Ручной бюджет** (пользователь задал число в конструкторе) — это бюджет
 *   всего СЦЕНАРИЯ: учитывается один раз, независимо от числа рычагов
 *   (не суммируется и не умножается по рычагам).
 * - Поля независимы: если задан только один из двух бюджетов, второй считается
 *   автооценкой по активным рычагам.
 */
export function scenarioCosts(inputs, levers, cac, overrides = {}) {
  const ov = overrides ?? {}; // null — валидное «авто» состояние из UI
  const i = sanitizeInputs(inputs);
  const l = {};
  for (const key of LEVER_ORDER) l[key] = clampLever(key, levers[key] ?? 0);

  let oneTimeAuto = 0;
  let monthlyAuto = 0;
  const breakdown = [];

  for (const key of LEVER_ORDER) {
    if (l[key] <= 0) continue;
    const meta = LEVER_BY_KEY[key];
    let cOne = meta.costDefault.oneTime;
    let cMonthly = meta.costDefault.monthly;
    if (key === 'clientsPct') {
      cMonthly = (l[key] / 100) * i.clients * (Number(cac) > 0 ? Number(cac) : 0);
    }
    oneTimeAuto += cOne;
    monthlyAuto += cMonthly;
    breakdown.push({ lever: key, oneTime: cOne, monthly: cMonthly });
  }

  const hasOneTime = ov.oneTime != null && ov.oneTime !== '';
  const hasMonthly = ov.monthly != null && ov.monthly !== '';
  const oneTime = hasOneTime ? (Number(ov.oneTime) || 0) : oneTimeAuto;
  const monthly = hasMonthly ? (Number(ov.monthly) || 0) : monthlyAuto;
  return { oneTime, monthly, breakdown };
}

/**
 * Полный расчёт сценария: входы, модель, эффекты и декомпозиция вкладов рычагов.
 *
 * Вклады считаются последовательно в фиксированном порядке LEVER_ORDER
 * (каждый следующий рычаг — поверх уже применённых), поэтому сумма вкладов
 * точно равна разнице «сценарий − база». Порядок влияет на разложение
 * (взаимное усиление рычагов), но не на итог — см. ARCHITECTURE.md.
 *
 * @returns объект ScenarioResult
 */
export function computeScenario(baselineInputs, scenario) {
  const levers = {};
  for (const key of LEVER_ORDER) levers[key] = clampLever(key, scenario?.levers?.[key] ?? 0);

  const base = sanitizeInputs(baselineInputs);
  const baseModel = computeModel(base);
  const inputs = applyLevers(base, levers);
  const model = computeModel(inputs);

  const costs = scenarioCosts(base, levers, scenario?.cac, scenario?.costOverrides);

  const deltaMonthly = model.profit - baseModel.profit;       // эффект рычагов, ₽/мес
  const netMonthly = deltaMonthly - costs.monthly;            // нетто после ежемесячных затрат
  const paybackMonths = netMonthly > 0 ? costs.oneTime / netMonthly : null;
  const firstYearNet = netMonthly * 12 - costs.oneTime;       // нетто за первый год
  const steadyYearNet = netMonthly * 12;                      // нетто за год после внедрения

  // Декомпозиция вкладов (последовательно, в порядке LEVER_ORDER).
  const contributions = [];
  let cumulative = base;
  let prevProfit = baseModel.profit;
  for (const key of LEVER_ORDER) {
    if (levers[key] <= 0) continue;
    cumulative = applyLevers(cumulative, { [key]: levers[key] });
    const p = computeModel(cumulative).profit;
    contributions.push({ lever: key, value: levers[key], delta: p - prevProfit });
    prevProfit = p;
  }

  return {
    name: scenario?.name ?? 'Сценарий',
    levers, inputs, model, costs,
    deltaMonthly, netMonthly, paybackMonths, firstYearNet, steadyYearNet,
    contributions,
    baseModel,
  };
}

/**
 * Кривая чувствительности: прибыль/мес при изменении одного входа.
 * from/to — диапазон, steps — число точек (включая края).
 * Если изменение задаётся в п.п. (repeat/discount/cogs), значения трактуются как п.п.
 */
export function sensitivity(inputs, key, from, to, steps = 25) {
  const base = sanitizeInputs(inputs);
  const points = [];
  for (let n = 0; n <= steps; n++) {
    const t = from + ((to - from) * n) / steps;
    const patched = { ...base, [key]: t };
    const { profit } = computeModel(patched);
    points.push({ x: t, profit });
  }
  return { key, points, baselineProfit: computeModel(base).profit, baselineX: base[key] };
}
