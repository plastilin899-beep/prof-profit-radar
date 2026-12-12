/**
 * Пример API-обёртки расчётного ядра — задел для интеграции в платформу.
 *
 *   GET  /api/healthz            → { ok: true }
 *   GET  /api/industries         → список отраслей с демо-данными
 *   POST /api/calc               → расчёт модели и/или сценариев
 *        { inputs, scenarios?: [{name, levers, costOverrides?}], industry? }
 *        → { baseline, scenarios: [...] }
 *
 * Ядро (js/core/*) — чистые функции без DOM, поэтому переносится на сервер
 * без изменений. CORS открыт, чтобы инструмент мог работать как виджет
 * на любом домене платформы.
 */

import { computeModel, computeScenario, sanitizeInputs, LEVERS } from '../js/core/finance.js';
import { INDUSTRIES } from '../js/core/industries.js';
import { fileURLToPath } from 'node:url';

function json(res, status, data) {
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'access-control-allow-origin': '*',
    'access-control-allow-methods': 'GET, POST, OPTIONS',
    'access-control-allow-headers': 'content-type',
  });
  res.end(JSON.stringify(data));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (chunk) => {
      data += chunk;
      if (data.length > 1_000_000) reject(new Error('payload too large'));
    });
    req.on('end', () => resolve(data));
    req.on('error', reject);
  });
}

/** @returns {boolean} true — запрос обработан */
export async function handleApi(req, res, url) {
  if (req.method === 'OPTIONS') { json(res, 204, {}); return true; }

  if (url.pathname === '/api/healthz' && req.method === 'GET') {
    json(res, 200, { ok: true, core: 'v1' });
    return true;
  }

  if (url.pathname === '/api/industries' && req.method === 'GET') {
    json(res, 200, { industries: INDUSTRIES, levers: LEVERS.map(({ key, label, min, max, step, unit }) => ({ key, label, min, max, step, unit })) });
    return true;
  }

  if (url.pathname === '/api/calc' && req.method === 'POST') {
    let payload;
    try {
      payload = JSON.parse((await readBody(req)) || '{}');
    } catch {
      json(res, 400, { error: 'invalid JSON' });
      return true;
    }
    const inputs = sanitizeInputs(payload.inputs ?? {});
    const scenarios = Array.isArray(payload.scenarios) ? payload.scenarios.slice(0, 12) : [];
    const cac = Number(payload.cac) > 0 ? Number(payload.cac) : 0;
    json(res, 200, {
      baseline: { inputs, model: computeModel(inputs) },
      scenarios: scenarios.map((s) => {
        const r = computeScenario(inputs, { levers: s.levers, cac, costOverrides: s.costOverrides, name: s.name });
        return {
          name: r.name,
          inputs: r.inputs,
          model: r.model,
          costs: r.costs,
          deltaMonthly: r.deltaMonthly,
          netMonthly: r.netMonthly,
          paybackMonths: r.paybackMonths,
          firstYearNet: r.firstYearNet,
          steadyYearNet: r.steadyYearNet,
          contributions: r.contributions,
        };
      }),
    });
    return true;
  }

  if (url.pathname.startsWith('/api/')) {
    json(res, 404, { error: 'unknown endpoint' });
    return true;
  }
  return false;
}

// Отдельный запуск API без статики: node server/api.mjs
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { createServer } = await import('node:http');
  const port = Number(process.env.PORT) || 8178;
  createServer((req, res) => {
    handleApi(req, res, new URL(req.url, `http://${req.headers.host}`));
  }).listen(port, () => console.log(`API: http://localhost:${port}/api/calc`));
}
