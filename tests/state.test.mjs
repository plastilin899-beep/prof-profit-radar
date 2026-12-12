import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { encodeState, decodeState, STATE_VERSION } from '../js/core/state.js';

const STATE = {
  industry: 'beauty',
  inputs: { avgCheck: 3500, clients: 120, repeat: 60, discount: 8, cogs: 32, fixed: 290000 },
  scenarios: [
    { name: 'Чек +10%', levers: { avgCheckPct: 10 } },
    { name: 'Комплекс', levers: { avgCheckPct: 15, repeatPct: 10, discountCut: 2 }, costOverrides: { oneTime: 90000, monthly: 20000 } },
  ],
};

describe('encodeState / decodeState — шаринг результата', () => {
  test('roundtrip сохраняет данные без потерь', () => {
    const decoded = decodeState('#d=' + encodeState(STATE));
    assert.strictEqual(decoded.industry, 'beauty');
    assert.strictEqual(decoded.inputs.avgCheck, 3500);
    assert.strictEqual(decoded.inputs.fixed, 290000);
    assert.strictEqual(decoded.scenarios.length, 2);
    assert.strictEqual(decoded.scenarios[0].levers.avgCheckPct, 10);
    assert.strictEqual(decoded.scenarios[1].costOverrides.monthly, 20000);
  });

  test('хеш читается в форматах #d=… и …&d=…', () => {
    const enc = encodeState(STATE);
    assert.ok(decodeState('#d=' + enc));
    assert.ok(decodeState('utm=1&d=' + enc));
  });

  test('мусор в хеше → null, не исключение', () => {
    assert.strictEqual(decodeState(''), null);
    assert.strictEqual(decodeState('#d=!!!not-base64!!!'), null);
    assert.strictEqual(decodeState('#d=' + Buffer.from('{"v":999}').toString('base64url')), null);
    assert.strictEqual(decodeState('#x=1'), null);
  });

  test('невалидные значения клампятся, а не ломают разбор', () => {
    const bad = {
      v: STATE_VERSION,
      industry: 'x',
      inputs: { avgCheck: -50, clients: 1e9, repeat: NaN, discount: 'много', cogs: 1000, fixed: -1 },
      scenarios: [{ name: 'S', levers: { avgCheckPct: 9999, unknown: 5 } }],
    };
    const d = decodeState('#d=' + encodeState(bad));
    assert.strictEqual(d.inputs.avgCheck, 0);       // min
    assert.ok(d.inputs.clients <= 10_000_000);       // max
    assert.ok(Number.isFinite(d.inputs.repeat));     // NaN → default
    assert.strictEqual(d.scenarios[0].levers.avgCheckPct, 50);
    assert.ok(!('unknown' in d.scenarios[0].levers));
  });

  test('состояние без сценариев — валидный пустой список', () => {
    const d = decodeState('#d=' + encodeState({ industry: 'cafe', inputs: STATE.inputs, scenarios: [] }));
    assert.deepEqual(d.scenarios, []);
  });
});
