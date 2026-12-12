/**
 * Состояние приложения и шаринг через URL-хеш (без бэкенда).
 *
 * Формат ссылки:  <адрес страницы>#d=<base64url(json)>
 * json = { v: 1, industry, inputs, scenarios: [{name, levers, costOverrides?}] }
 */

import { sanitizeInputs, clampLever, LEVER_ORDER } from './finance.js';

export const STATE_VERSION = 1;

function toBase64Url(str) {
  const bytes = new TextEncoder().encode(str); // UTF-8: кириллица в названиях сценариев
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(str) {
  const b64 = str.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

/** Сериализовать состояние в строку для URL-хеша. */
export function encodeState(state) {
  const compact = {
    v: STATE_VERSION,
    industry: state.industry ?? 'custom',
    inputs: sanitizeInputs(state.inputs),
    scenarios: (state.scenarios ?? []).slice(0, 6).map((s) => {
      const levers = {};
      for (const key of LEVER_ORDER) levers[key] = clampLever(key, s.levers?.[key] ?? 0);
      const out = { name: String(s.name ?? 'Сценарий').slice(0, 60), levers };
      if (s.costOverrides?.oneTime != null || s.costOverrides?.monthly != null) {
        out.costOverrides = {
          oneTime: Number(s.costOverrides.oneTime) || 0,
          monthly: Number(s.costOverrides.monthly) || 0,
        };
      }
      return out;
    }),
  };
  return toBase64Url(JSON.stringify(compact));
}

/** Разобрать состояние из строки хеша. Возвращает null при любой ошибке. */
export function decodeState(hash) {
  try {
    if (!hash) return null;
    const m = /(?:^|[#&])d=([A-Za-z0-9_-]+)/.exec(hash);
    if (!m) return null;
    const data = JSON.parse(fromBase64Url(m[1]));
    if (data?.v !== STATE_VERSION) return null;
    const scenarios = Array.isArray(data.scenarios)
      ? data.scenarios.slice(0, 6).map((s) => ({
          name: String(s.name ?? 'Сценарий').slice(0, 60),
          levers: Object.fromEntries(LEVER_ORDER.map((k) => [k, clampLever(k, s.levers?.[k] ?? 0)])),
          ...(s.costOverrides
            ? {
                costOverrides: {
                  oneTime: Number(s.costOverrides.oneTime) || 0,
                  monthly: Number(s.costOverrides.monthly) || 0,
                },
              }
            : {}),
        }))
      : [];
    return {
      industry: String(data.industry ?? 'custom'),
      inputs: sanitizeInputs(data.inputs),
      scenarios,
    };
  } catch {
    return null;
  }
}

/** Прочитать состояние из текущего location.hash (браузерное окружение). */
export function readStateFromLocation() {
  if (typeof location === 'undefined') return null;
  return decodeState(location.hash);
}
