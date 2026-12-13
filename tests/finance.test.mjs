import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  computeModel, applyLevers, computeScenario, scenarioCosts,
  sanitizeInputs, clampLever, sensitivity, LEVER_ORDER, LEVERS,
} from '../js/core/finance.js';

const BASE = { avgCheck: 3500, clients: 120, repeat: 60, discount: 8, cogs: 32, fixed: 290000 };

/** Сравнение с допуском на погрешность плавающей точки. */
function closeTo(actual, expected, eps = 1e-6, msg = '') {
  assert.ok(Math.abs(actual - expected) < eps, `${msg} expected ~${expected}, got ${actual}`);
}


describe('computeModel — базовые формулы', () => {
  test('ручной расчёт салона красоты сходится', () => {
    const m = computeModel(BASE);
    // продажи = 120 × 1.6 = 192; чек нетто = 3500 × 0.92 = 3220
    closeTo(m.sales, 192);
    closeTo(m.netCheck, 3220);
    closeTo(m.revenue, 618240);
    closeTo(m.gross, m.revenue * 0.68);                   // минус 32% переменных
    closeTo(m.profit, m.revenue * 0.68 - 290000);
    closeTo(m.margin, m.profit / m.revenue);
  });

  test('рентабельность ноль выручки — 0, без деления на ноль', () => {
    const m = computeModel({ ...BASE, avgCheck: 0 });
    assert.strictEqual(m.revenue, 0);
    assert.strictEqual(m.margin, 0);
    assert.strictEqual(m.profit, -BASE.fixed);
  });

  test('скидка 100% обнуляет выручку, модель не падает', () => {
    const m = computeModel({ ...BASE, discount: 90 });
    closeTo(m.netCheck, 350);
    assert.ok(m.profit < 0);
  });

  test('отрицательная прибыль допустима и отражается в рентабельности', () => {
    const m = computeModel({ ...BASE, fixed: 10_000_000 });
    assert.ok(m.profit < 0);
    assert.ok(m.margin < 0);
  });

  test('sanitizeInputs: мусор → значения по умолчанию, диапазоны клампятся', () => {
    const s = sanitizeInputs({ avgCheck: 'abc', discount: 500, cogs: -10 });
    assert.strictEqual(s.avgCheck, 3500);
    assert.strictEqual(s.discount, 90);
    assert.strictEqual(s.cogs, 0);
    assert.ok(Object.keys(s).length >= 6);
  });

  test('огромные числа не ломают модель', () => {
    const m = computeModel({ avgCheck: 1e6, clients: 1e5, repeat: 100, discount: 0, cogs: 10, fixed: 1e6 });
    assert.ok(Number.isFinite(m.profit));
    closeTo(m.revenue, 2e11, 1);
  });
});

describe('applyLevers — применение рычагов', () => {
  test('относительные и абсолютные рычаги считаются по правилам', () => {
    const i = applyLevers(BASE, { avgCheckPct: 10, clientsPct: 20, repeatPct: 10, discountCut: 3, cogsCut: 2, fixedCut: 10 });
    closeTo(i.avgCheck, 3850);                            // 3500 × 1.10
    closeTo(i.clients, 144);                              // 120 × 1.20
    assert.strictEqual(i.repeat, 70);                     // 60 + 10 п.п.
    assert.strictEqual(i.discount, 5);                    // 8 − 3 п.п.
    assert.strictEqual(i.cogs, 30);                       // 32 − 2 п.п.
    closeTo(i.fixed, 261000);                             // 290000 × 0.9
  });

  test('скидка и переменные не уходят ниже нуля', () => {
    const i = applyLevers({ ...BASE, discount: 1, cogs: 1 }, { discountCut: 15, cogsCut: 10 });
    assert.strictEqual(i.discount, 0);
    assert.strictEqual(i.cogs, 0);
  });

  test('клампинг рычагов: NaN → 0, выше максимума → максимум', () => {
    assert.strictEqual(clampLever('avgCheckPct', NaN), 0);
    assert.strictEqual(clampLever('avgCheckPct', 500), 50);
    assert.strictEqual(clampLever('avgCheckPct', -5), 0);
    assert.strictEqual(clampLever('unknown', 42), 0);
  });

  test('нулевой сценарий не меняет модель', () => {
    const base = computeModel(BASE);
    const zero = computeModel(applyLevers(BASE, {}));
    closeTo(base.profit, zero.profit);
  });
});

describe('scenarioCosts — затраты на внедрение', () => {
  test('бюджет маркетинга считается от CAC', () => {
    const costs = scenarioCosts(BASE, { clientsPct: 20 }, 500);
    // +20% от 120 клиентов = 24 клиента × 500 ₽ CAC
    assert.strictEqual(costs.monthly, 12000);
    assert.ok(costs.oneTime > 0); // разовый блок из costDefault
    assert.strictEqual(costs.breakdown.length, 1);
  });

  test('явные переопределения затрат перекрывают значения по умолчанию', () => {
    const costs = scenarioCosts(BASE, { avgCheckPct: 10 }, 0, { oneTime: 1000, monthly: 200 });
    assert.strictEqual(costs.oneTime, 1000);
    assert.strictEqual(costs.monthly, 200);
  });

  test('пустой сценарий — нулевые затраты', () => {
    const costs = scenarioCosts(BASE, {}, 500);
    assert.strictEqual(costs.oneTime, 0);
    assert.strictEqual(costs.monthly, 0);
    assert.strictEqual(costs.breakdown.length, 0);
  });

  test('регрессия: costOverrides=null не ломает расчёт (начальное состояние UI)', () => {
    const costs = scenarioCosts(BASE, { avgCheckPct: 10 }, 0, null);
    assert.strictEqual(costs.oneTime, 35000);
    const res = computeScenario(BASE, { levers: { avgCheckPct: 10 }, cac: 0, costOverrides: null });
    assert.ok(Number.isFinite(res.firstYearNet));
    assert.strictEqual(res.costs.oneTime, 35000);
  });
});

describe('математика: совместное влияние и отсутствие двойного учёта', () => {
  test('скидка обнуляется ровно до нуля: чек нетто = полный чек (скидка учтена один раз)', () => {
    const i = applyLevers({ ...BASE, discount: 8 }, { discountCut: 8 });
    assert.strictEqual(i.discount, 0);
    const m = computeModel(i);
    assert.strictEqual(m.netCheck, BASE.avgCheck);
    // выручка = полный чек × продажи, без второй скидки
    assert.strictEqual(m.revenue, BASE.avgCheck * m.sales);
  });

  test('затраты на внедрение не входят в модель сценария (учёт ровно один раз)', () => {
    const res = computeScenario(BASE, { levers: { avgCheckPct: 10 }, cac: 0 });
    const pureModel = computeModel(res.inputs);
    assert.strictEqual(res.model.profit, pureModel.profit); // модель без затрат
    assert.strictEqual(res.costs.oneTime, 35000);           // затраты отдельно
    assert.strictEqual(res.netMonthly, res.deltaMonthly - res.costs.monthly);
    assert.strictEqual(res.firstYearNet, res.netMonthly * 12 - res.costs.oneTime); // разовые вычтены один раз
  });

  test('совместное влияние: сценарий с двумя рычагами = применению обоих сразу', () => {
    const combo = computeScenario(BASE, { levers: { avgCheckPct: 10, clientsPct: 20 }, cac: 0 });
    const direct = computeModel(applyLevers(BASE, { avgCheckPct: 10, clientsPct: 20 }));
    assert.strictEqual(combo.model.profit, direct.profit);
    // мультипликативность: совместный эффект больше суммы изолированных (перекрёстное усиление)
    const iso1 = computeScenario(BASE, { levers: { avgCheckPct: 10 } }).deltaMonthly;
    const iso2 = computeScenario(BASE, { levers: { clientsPct: 20 } }).deltaMonthly;
    assert.ok(combo.deltaMonthly > iso1 + iso2,
      `совместный ${combo.deltaMonthly} > сумма ${iso1 + iso2}`);
    // и декомпозиция это отражает с точностью до порядка
    assert.ok(Math.abs(combo.contributions.reduce((s, c) => s + c.delta, 0) - combo.deltaMonthly) < 1e-6);
  });
});

describe('computeScenario — полный сценарий', () => {
  test('эффект, нетто, окупаемость и первый год считаются согласованно', () => {
    const res = computeScenario(BASE, { name: 'Тест', levers: { avgCheckPct: 10 }, cac: 0 });
    const deltaManual = computeModel(applyLevers(BASE, { avgCheckPct: 10 })).profit - computeModel(BASE).profit;
    assert.strictEqual(res.deltaMonthly, deltaManual);
    assert.strictEqual(res.netMonthly, deltaManual); // monthly = 0 у этого рычага
    assert.strictEqual(res.paybackMonths, 35000 / res.netMonthly);
    assert.strictEqual(res.firstYearNet, res.netMonthly * 12 - 35000);
    assert.strictEqual(res.steadyYearNet, res.netMonthly * 12);
  });

  test('сумма вкладов waterfall точно равна эффекту сценария', () => {
    const res = computeScenario(BASE, {
      levers: { avgCheckPct: 15, clientsPct: 25, repeatPct: 10, discountCut: 3, cogsCut: 2, fixedCut: 10 },
      cac: 300,
    });
    const sum = res.contributions.reduce((s, c) => s + c.delta, 0);
    closeTo(sum, res.deltaMonthly);
    assert.strictEqual(res.contributions.length, 6);
    // порядок вкладов = порядок LEVER_ORDER
    assert.deepStrictEqual(res.contributions.map((c) => c.lever), LEVER_ORDER);
  });

  test('убыточный сценарий: нетто отрицательное, окупаемость null, без NaN', () => {
    const res = computeScenario(BASE, { levers: { clientsPct: 100 }, cac: 20000 });
    assert.ok(res.netMonthly < 0);
    assert.strictEqual(res.paybackMonths, null);
    assert.ok(res.firstYearNet < 0);
    assert.ok(Number.isFinite(res.firstYearNet));
  });

  test('базовые показатели сценария воспроизводятся в baseModel', () => {
    const res = computeScenario(BASE, { levers: { repeatPct: 5 } });
    assert.strictEqual(res.baseModel.profit, computeModel(BASE).profit);
  });
});

describe('sensitivity — кривая чувствительности', () => {
  test('возвращает ожидаемое число точек с концами диапазона', () => {
    const s = sensitivity(BASE, 'avgCheckPct' in {} ? 'avgCheck' : 'avgCheck', 0, 50, 10);
    assert.strictEqual(s.points.length, 11);
    assert.strictEqual(s.points[0].x, 0);
    assert.strictEqual(s.points[10].x, 50);
    assert.ok(s.points.every((p) => Number.isFinite(p.profit)));
    // прибыль монотонно растёт по чеку
    for (let i = 1; i < s.points.length; i++) {
      assert.ok(s.points[i].profit >= s.points[i - 1].profit);
    }
  });

  test('точка текущего значения присутствует и совпадает с базой', () => {
    const s = sensitivity(BASE, 'avgCheck', 0, 10000, 20);
    const near = s.points.find((p) => Math.abs(p.x - 3500) < 250);
    assert.ok(near, 'точка около текущего чека должна быть в сетке');
    assert.ok(Math.abs(near.profit - s.baselineProfit) < 500);
  });
});

describe('метаданные рычагов', () => {
  test('у каждого рычага есть корректный диапазон и затраты по умолчанию', () => {
    for (const l of LEVERS) {
      assert.ok(l.min < l.max, `${l.key}: min<max`);
      assert.ok(l.step > 0);
      assert.ok(Number.isFinite(l.costDefault.oneTime) && l.costDefault.oneTime >= 0);
      assert.ok(l.hint.length > 5 && l.costNote.length > 5);
    }
    assert.strictEqual(new Set(LEVER_ORDER).size, LEVER_ORDER.length);
  });
});

describe('регрессия аудита Pixel: бюджет сценария учитывается один раз, а не по числу рычагов', () => {
  const OVR = { oneTime: 50000, monthly: 20000 };
  const two = { avgCheckPct: 10, repeatPct: 5 };
  const three = { avgCheckPct: 10, repeatPct: 5, discountCut: 2 };

  test('2 рычага + ручной бюджет: разовые и ежемесячные ровно как задано', () => {
    const c = scenarioCosts(BASE, two, 500, OVR);
    assert.strictEqual(c.oneTime, 50000); // дефект был: 2 × 50000
    assert.strictEqual(c.monthly, 20000); // дефект был: 2 × 20000
  });

  test('3 рычага + тот же бюджет: затраты не растут с числом рычагов', () => {
    const c2 = scenarioCosts(BASE, two, 500, OVR);
    const c3 = scenarioCosts(BASE, three, 500, OVR);
    assert.strictEqual(c3.oneTime, c2.oneTime);
    assert.strictEqual(c3.monthly, c2.monthly);
  });

  test('computeScenario: нетто и первый год согласованы с однократным бюджетом', () => {
    const r = computeScenario(BASE, { name: 'Т', levers: three, cac: 500, costOverrides: OVR });
    closeTo(r.netMonthly, r.deltaMonthly - 20000);
    closeTo(r.firstYearNet, (r.deltaMonthly - 20000) * 12 - 50000);
  });

  test('смешанный случай: задан только разовый бюджет — ежемесячные по автооценке', () => {
    const auto = scenarioCosts(BASE, three, 500);
    const mixed = scenarioCosts(BASE, three, 500, { oneTime: 50000, monthly: null });
    assert.strictEqual(mixed.oneTime, 50000);
    assert.strictEqual(mixed.monthly, auto.monthly);
  });

  test('автооценка без ручного бюджета не изменилась: сумма дефолтов активных рычагов', () => {
    const auto = scenarioCosts(BASE, three, 500);
    assert.strictEqual(auto.oneTime, 35000 + 30000 + 25000);
    assert.strictEqual(auto.monthly, 15000);
    assert.strictEqual(auto.breakdown.length, 3);
  });

  test('клиенты + CAC: авто-бюджет = прирост × CAC, ручной перекрывает целиком', () => {
    const auto = scenarioCosts(BASE, { clientsPct: 10 }, 500);
    closeTo(auto.monthly, (10 / 100) * 120 * 500);
    const manual = scenarioCosts(BASE, { clientsPct: 10 }, 500, { oneTime: null, monthly: 9999 });
    assert.strictEqual(manual.monthly, 9999);
  });

  test('явный нулевой бюджет считается один раз как 0, а не подменяется автооценкой', () => {
    const c = scenarioCosts(BASE, three, 500, { oneTime: 0, monthly: 0 });
    assert.strictEqual(c.oneTime, 0);
    assert.strictEqual(c.monthly, 0);
  });
});

describe('контрольная приёмка Pixel: независимый эталон расчёта', () => {
  test('демо «Салон», чек +10%, клиенты +10%, бюджет 10 000 ₽ + 1 000 ₽/мес → первый год 1 037 416,064 ₽', () => {
    const inputs = sanitizeInputs({ avgCheck: 3500, clients: 120, repeat: 60, discount: 8, cogs: 32, fixed: 290000 });
    const scn = computeScenario(inputs, {
      levers: { avgCheckPct: 10, clientsPct: 10 },
      cac: 900,
      costOverrides: { oneTime: 10000, monthly: 1000 },
    });
    assert.ok(Math.abs(scn.firstYearNet - 1037416.064) < 0.001, `firstYearNet = ${scn.firstYearNet}`);
  });
});
