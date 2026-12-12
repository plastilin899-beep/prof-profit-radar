import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { waterfallSVG, barsSVG, lineSVG, CHART_COLORS, esc } from '../js/charts.js';
import { computeScenario } from '../js/core/finance.js';

const BASE = { avgCheck: 3500, clients: 120, repeat: 60, discount: 8, cogs: 32, fixed: 290000 };

describe('waterfallSVG', () => {
  test('возвращает валидный SVG без NaN и с числом столбцов по данным', () => {
    const res = computeScenario(BASE, { levers: { avgCheckPct: 15, repeatPct: 10, clientsPct: 10 }, cac: 300 });
    const items = [
      { label: 'Сейчас', value: res.baseModel.profit, kind: 'base' },
      ...res.contributions.map((c) => ({ label: c.lever, value: c.delta, kind: c.delta >= 0 ? 'up' : 'down' })),
      { label: 'Бюджет/мес', value: -res.costs.monthly, kind: 'down' },
      { label: 'Итог', value: res.model.profit - res.costs.monthly, kind: 'total' },
    ];
    const svg = waterfallSVG(items);
    assert.ok(svg.startsWith('<svg'));
    assert.ok(svg.endsWith('</svg>'));
    assert.ok(!svg.includes('NaN') && !svg.includes('undefined'));
    assert.strictEqual((svg.match(/wf-bar/g) || []).length, items.length);
    assert.ok(svg.includes(`fill="${CHART_COLORS.up}"`));
    assert.ok(svg.includes(`fill="${CHART_COLORS.down}"`));
  });

  test('убыточная база рисуется ниже нуля без ошибок', () => {
    const svg = waterfallSVG([
      { label: 'Сейчас', value: -50000, kind: 'base' },
      { label: 'Чек', value: 30000, kind: 'up' },
      { label: 'Итог', value: -20000, kind: 'total' },
    ]);
    assert.ok(!svg.includes('NaN'));
    assert.ok(svg.includes(`fill="${CHART_COLORS.base}"`));
  });

  test('пустые данные не ломают функцию', () => {
    const svg = waterfallSVG([]);
    assert.ok(svg.startsWith('<svg'));
  });
});

describe('barsSVG', () => {
  test('полоса на сценарий, лучший выделен жирнее, цвет — series', () => {
    const svg = barsSVG([
      { label: 'Текущий', value: 130000 * 12, highlight: false },
      { label: 'Комплекс', value: 180000 * 12, highlight: true },
    ]);
    assert.strictEqual((svg.match(/bar-row/g) || []).length, 2);
    assert.ok(svg.includes('font-weight="700"'));
    assert.ok(svg.includes(`fill="${CHART_COLORS.series}"`), 'полосы сравнения — синий series');
    assert.ok(!svg.includes('NaN'));
  });
});

describe('lineSVG', () => {
  test('область, линия (series), опорная метка и цели наведения', () => {
    const points = Array.from({ length: 9 }, (_, i) => ({ x: i * 5, profit: 100000 + i * 8000 }));
    const svg = lineSVG(points, { ref: { x: 10, label: 'Сейчас' }, formatX: (v) => `+${v}%` });
    assert.ok(svg.includes('opacity="0.10"'));
    assert.ok(svg.includes('stroke-dasharray="6 4"'));
    assert.ok(svg.includes(`stroke="${CHART_COLORS.series}"`), 'линия — синий series');
    assert.strictEqual((svg.match(/class="hit"/g) || []).length, 9);
    assert.ok(!svg.includes('NaN'));
  });

  test('меньше двух точек — пустая строка', () => {
    assert.strictEqual(lineSVG([{ x: 1, profit: 1 }]), '');
  });
});

describe('esc — экранирование пользовательского текста (регрессия XSS аудита Pixel)', () => {
  test('теги и спецсимволы не попадают в разметку как HTML', () => {
    const out = esc('<img src=x onerror="alert(1)">');
    assert.ok(!out.includes('<img'));
    assert.ok(out.includes('&lt;img'));
    assert.ok(out.includes('&quot;'));
  });

  test('кавычки экранируются и не разрывают атрибуты (data-tip)', () => {
    const out = esc('имя" onerror="1');
    assert.ok(!out.includes('" onerror'));
    assert.ok(out.includes('&quot;'));
  });

  test('имя сценария с HTML в barsSVG остаётся текстом', () => {
    const svg = barsSVG([{ label: '<img src=x onerror=alert(1)>', value: 100 }]);
    assert.ok(svg.includes('&lt;img src=x onerror=alert(1)&gt;'));
    assert.ok(!svg.includes('<img'));
  });

  test('не-строки приводятся к тексту без исключений', () => {
    assert.strictEqual(esc(42), '42');
    assert.strictEqual(esc(null), 'null');
    assert.strictEqual(esc(undefined), 'undefined');
  });
});
