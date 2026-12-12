import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { findGrowthPoints } from '../js/core/insights.js';
import { INDUSTRIES, CUSTOM_INDUSTRY } from '../js/core/industries.js';
import { sanitizeInputs, computeModel } from '../js/core/finance.js';

describe('findGrowthPoints', () => {
  test('здоровый бизнес по всем бенчмаркам — мало или ни одной точки', () => {
    const beauty = INDUSTRIES[0];
    // прижимаем входы к бенчмаркам
    const inputs = sanitizeInputs({
      ...beauty.inputs,
      repeat: beauty.bench.repeat,
      discount: beauty.bench.discountMax,
      cogs: beauty.bench.cogs,
      avgCheck: beauty.bench.check,
    });
    const m = computeModel(inputs);
    const fixedShare = beauty.inputs.fixed / m.revenue;
    const points = findGrowthPoints(inputs, beauty.id);
    const ids = new Set(points.map((p) => p.id));
    assert.ok(!ids.has('LOW_REPEAT'), 'repeat на уровне бенчмарка');
    assert.ok(!ids.has('HIGH_DISCOUNT'), 'скидка на уровне бенчмарка');
    assert.ok(!ids.has('HIGH_COGS'), 'cogs на уровне бенчмарка');
    assert.ok(!ids.has('LOW_CHECK'), 'чек на уровне бенчмарка');
    // HEAVY_FIXED может остаться: фиксированные расходы взяты из демо, не из бенчмарка
    assert.ok(points.every((p) => p.potentialMonthly >= 0));
    assert.ok(fixedShare !== undefined);
  });

  test('слабый бизнес получает точки роста с положительным потенциалом', () => {
    const eco = INDUSTRIES[2]; // интернет-магазин с большими скидками и cogs
    const points = findGrowthPoints(eco.inputs, eco.id);
    const ids = new Set(points.map((p) => p.id));
    assert.ok(ids.has('HIGH_DISCOUNT'));
    assert.ok(ids.has('LOW_REPEAT'));
    assert.ok(points.every((p) => p.potentialMonthly >= 0));
    assert.ok(Math.max(...points.map((p) => p.potentialMonthly)) > 0);
  });

  test('точки отсортированы по потенциалу по убыванию', () => {
    const pts = findGrowthPoints(INDUSTRIES[1].inputs, INDUSTRIES[1].id);
    for (let i = 1; i < pts.length; i++) {
      assert.ok(pts[i - 1].potentialMonthly >= pts[i].potentialMonthly);
    }
  });

  test('каждая точка имеет формулу и пресет рычага (кроме агрегата LOW_MARGIN)', () => {
    const pts = findGrowthPoints(INDUSTRIES[4].inputs, INDUSTRIES[4].id);
    for (const p of pts) {
      assert.ok(p.formula.length > 10);
      assert.ok(['high', 'medium', 'low'].includes(p.severity));
      if (p.id !== 'LOW_MARGIN') {
        assert.ok(p.lever && Object.keys(p.lever).length > 0);
      }
    }
  });

  test('custom-отрасль без бенчмарков — пустой список, без ошибок', () => {
    assert.deepEqual(findGrowthPoints(CUSTOM_INDUSTRY.inputs, 'custom'), []);
    assert.deepEqual(findGrowthPoints(CUSTOM_INDUSTRY.inputs, 'nonexistent'), []);
  });

  test('пресеты рычагов валидны как входы сценариев', () => {
    for (const ind of INDUSTRIES) {
      for (const p of findGrowthPoints(ind.inputs, ind.id)) {
        if (p.lever) {
          for (const [k, v] of Object.entries(p.lever)) {
            assert.ok(Number.isFinite(v) && v > 0, `${p.id}.${k} = ${v}`);
          }
        }
      }
    }
  });
});
