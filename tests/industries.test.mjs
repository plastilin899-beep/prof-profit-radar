import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { INDUSTRIES, INDUSTRY_BY_ID, CUSTOM_INDUSTRY } from '../js/core/industries.js';
import { sanitizeInputs, computeModel } from '../js/core/finance.js';

describe('индустрии — демо-данные', () => {
  test('структура и уникальность id', () => {
    assert.ok(INDUSTRIES.length >= 6, 'минимум 6 отраслей');
    const ids = INDUSTRIES.map((i) => i.id);
    assert.strictEqual(new Set(ids).size, ids.length);
    for (const ind of INDUSTRIES) {
      assert.ok(ind.name && ind.emoji);
      assert.ok(Number.isFinite(ind.cac) && ind.cac > 0);
      for (const b of ['repeat', 'discountMax', 'cogs', 'check', 'fixedShare', 'margin']) {
        assert.ok(Number.isFinite(ind.bench[b]), `${ind.id}.bench.${b}`);
      }
    }
  });

  test('демо-данные дают положительную прибыль и разумную рентабельность', () => {
    for (const ind of INDUSTRIES) {
      const m = computeModel(sanitizeInputs(ind.inputs));
      assert.ok(m.revenue > 0, `${ind.id}: выручка`);
      assert.ok(m.profit > 0, `${ind.id}: прибыль положительная (демо — живой бизнес)`);
      assert.ok(m.margin > 0.05 && m.margin < 0.45, `${ind.id}: маржа ${(m.margin * 100).toFixed(1)}% в разумных пределах`);
    }
  });

  test('бенчмарки достижимы и не противоречат демо-данным', () => {
    for (const ind of INDUSTRIES) {
      assert.ok(ind.bench.repeat > ind.inputs.repeat, `${ind.id}: точка роста по повторным существует`);
      assert.ok(ind.bench.check > ind.inputs.avgCheck, `${ind.id}: точка роста по чеку существует`);
      assert.ok(ind.bench.discountMax <= ind.inputs.discount, `${ind.id}: скидки можно снижать`);
      assert.ok(ind.bench.cogs < ind.inputs.cogs, `${ind.id}: cogs можно снижать`);
      assert.ok(ind.bench.margin > 0.05 && ind.bench.margin < 0.5);
    }
  });

  test('справочник по id работает, custom присутствует', () => {
    assert.strictEqual(INDUSTRY_BY_ID['beauty'].id, 'beauty');
    assert.strictEqual(CUSTOM_INDUSTRY.bench, null);
  });
});
