/**
 * SVG-графики без зависимостей. Чистые функции: данные → SVG-строка.
 *
 * Спецификация меток: полосы ≤24px, скругление 4px на «конце данных» и
 * прямая грань у базовой оси, линии 2px, точки ≥8px с кольцом поверхности 2px,
 * зазор 2px на стыках заливок, подсказки при наведении.
 */

import { moneyCompact } from './format.js';

/* Цвета данных (светлая тема, проверены validate_palette на #ffffff):
   дивергентная полярность — синий (рост) ↔ красный (снижение/затраты),
   база/итог — нейтральный серый (структура, не полярность).
   Каждая метка дополнительно подписана знаком и значением. */
export const CHART_COLORS = {
  base: '#8a94a6',   // waterfall: база/итог (структура, не полярность)
  series: '#257de0', // одиночный ряд данных: полосы сравнения, линия
  up: '#257de0',     // waterfall: рост
  down: '#dc3c3d',   // waterfall: снижение и затраты
  grid: '#e7e7e7',
  axis: '#c2c2c2',
  ink: '#191919',
  ink2: '#666666',
  surface: '#ffffff',
};

/** Экранирование пользовательского текста для HTML/SVG-разметки. */
export const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** Путь прямоугольника со скруглением 4px только на стороне dataEnd. */
function barPath(x, y, w, h, r, end) {
  r = Math.max(0, Math.min(r, w / 2, h / 2));
  if (end === 'top') {
    return `M${x} ${y + h} L${x} ${y + r} Q${x} ${y} ${x + r} ${y} L${x + w - r} ${y} Q${x + w} ${y} ${x + w} ${y + r} L${x + w} ${y + h} Z`;
  }
  if (end === 'bottom') {
    return `M${x} ${y} L${x} ${y + h - r} Q${x} ${y + h} ${x + r} ${y + h} L${x + w - r} ${y + h} Q${x + w} ${y + h} ${x + w} ${y + h - r} L${x + w} ${y} Z`;
  }
  if (end === 'left') {
    return `M${x + w} ${y} L${x + r} ${y} Q${x} ${y} ${x} ${y + r} L${x} ${y + h - r} Q${x} ${y + h} ${x + r} ${y + h} L${x + w} ${y + h} Z`;
  }
  return `M${x} ${y} L${x + w - r} ${y} Q${x + w} ${y} ${x + w} ${y + r} L${x + w} ${y + h - r} Q${x + w} ${y + h} ${x + w - r} ${y + h} L${x} ${y + h} Z`;
}

function niceTicks(min, max, count = 4) {
  if (!(max > min)) { min -= 1; max += 1; }
  const span = max - min;
  const step = Math.pow(10, Math.floor(Math.log10(span / count)));
  const err = span / count / step;
  const mult = err >= 7.5 ? 10 : err >= 3 ? 5 : err >= 1.5 ? 2 : 1;
  const niceStep = step * mult;
  const lo = Math.floor(min / niceStep) * niceStep;
  const hi = Math.ceil(max / niceStep) * niceStep;
  const ticks = [];
  for (let v = lo; v <= hi + niceStep / 2; v += niceStep) ticks.push(v);
  return { ticks, lo, hi };
}

/**
 * Waterfall: разложение эффекта сценария по рычагам.
 * items: [{label, value, kind: 'base'|'up'|'down'|'total'}]
 */
export function waterfallSVG(items, { width = 760, height = 320 } = {}) {
  const data = items.map((d) => ({ ...d, value: Number(d.value) || 0 }));
  const pad = { top: 30, right: 16, bottom: 46, left: 64 };
  const iw = width - pad.left - pad.right;
  const ih = height - pad.top - pad.bottom;
  const n = data.length || 1;
  const slot = iw / n;
  const barW = Math.min(24, slot * 0.5);

  let run = 0;
  const bars = data.map((d) => {
    let from, to;
    if (d.kind === 'base' || d.kind === 'total') { from = 0; to = d.value; run = d.value; }
    else { from = run; to = run + d.value; run = to; }
    return { ...d, from, to };
  });

  const lo = Math.min(0, ...bars.flatMap((b) => [b.from, b.to]));
  const hi = Math.max(0, ...bars.flatMap((b) => [b.from, b.to]));
  const { ticks, lo: yLo, hi: yHi } = niceTicks(lo, hi, 4);
  const y = (v) => pad.top + ih - ((v - yLo) / (yHi - yLo)) * ih;

  let out = `<svg viewBox="0 0 ${width} ${height}" role="img" class="chart" font-family="Inter,system-ui,sans-serif">`;
  out += `<rect width="${width}" height="${height}" fill="${CHART_COLORS.surface}"/>`;
  for (const t of ticks) {
    out += `<line x1="${pad.left}" x2="${width - pad.right}" y1="${y(t).toFixed(1)}" y2="${y(t).toFixed(1)}" stroke="${CHART_COLORS.grid}" stroke-width="1"/>`;
    out += `<text x="${pad.left - 8}" y="${(y(t) + 4).toFixed(1)}" text-anchor="end" font-size="11" fill="${CHART_COLORS.ink2}" style="font-variant-numeric:tabular-nums">${esc(moneyCompact(t))}</text>`;
  }

  bars.forEach((b, i) => {
    const cx = pad.left + slot * i + slot / 2;
    const x = + (cx - barW / 2).toFixed(1);
    const isAbs = b.kind === 'base' || b.kind === 'total';
    const color = isAbs ? CHART_COLORS.base : b.value >= 0 ? CHART_COLORS.up : CHART_COLORS.down;
    let yTop, yBot, end;
    if (isAbs) {
      yTop = Math.min(y(b.from), y(b.to));
      yBot = Math.max(y(b.from), y(b.to));
      end = b.value >= 0 ? 'top' : 'bottom';
    } else if (b.value >= 0) {
      yTop = y(b.to);
      yBot = y(b.from) + 1; // 1px зазор поверхности на стыке с предыдущим уровнем
      end = 'top';
    } else {
      yTop = y(b.from) - 1;
      yBot = y(b.to);
      end = 'bottom';
    }
    const h = Math.max(2, yBot - yTop);
    const sign = isAbs ? '' : b.value >= 0 ? '+' : '−';
    const labelY = end === 'top' ? yTop - 7 : yBot + 15;

    out += `<g class="wf-bar" tabindex="0" data-tip="${esc(`${b.label}: ${sign}${moneyCompact(Math.abs(b.value))}/мес`)}">`;
    out += `<path d="${barPath(x, +yTop.toFixed(1), +barW.toFixed(1), +h.toFixed(1), 4, end)}" fill="${color}"/>`;
    out += `<text x="${cx.toFixed(1)}" y="${labelY.toFixed(1)}" text-anchor="middle" font-size="12" font-weight="600" fill="${CHART_COLORS.ink}" style="font-variant-numeric:tabular-nums">${esc(sign + moneyCompact(Math.abs(b.value)))}</text>`;
    out += `<text x="${cx.toFixed(1)}" y="${height - 24}" text-anchor="middle" font-size="11.5" fill="${CHART_COLORS.ink2}">${esc(b.label)}</text>`;
    out += `</g>`;

    if (i < bars.length - 1) {
      const level = y(b.to).toFixed(1);
      const x2 = pad.left + slot * (i + 1) + slot / 2 - barW / 2 - 1;
      out += `<line x1="${(cx + barW / 2 + 1).toFixed(1)}" x2="${x2.toFixed(1)}" y1="${level}" y2="${level}" stroke="${CHART_COLORS.axis}" stroke-width="1"/>`;
    }
  });

  if (yLo < 0) out += `<line x1="${pad.left}" x2="${width - pad.right}" y1="${y(0).toFixed(1)}" y2="${y(0).toFixed(1)}" stroke="${CHART_COLORS.axis}" stroke-width="1"/>`;
  out += '</svg>';
  return out;
}

/**
 * Горизонтальные полосы сравнения сценариев.
 * items: [{label, value, sub?, highlight?}]
 */
export function barsSVG(items, { width = 760 } = {}) {
  const data = items.map((d) => ({ ...d, value: Number(d.value) || 0 }));
  if (!data.length) return '';
  const rowH = 44;
  const pad = { top: 8, right: 100, bottom: 22, left: 190 };
  const height = pad.top + pad.bottom + rowH * data.length;
  const iw = width - pad.left - pad.right;
  const dataMax = Math.max(1, ...data.map((d) => d.value));
  const { ticks, hi } = niceTicks(0, dataMax, 4); // домен по шагам сетки — подписи не обрезаются
  const x = (v) => pad.left + (v / hi) * iw;

  let out = `<svg viewBox="0 0 ${width} ${height}" role="img" class="chart" font-family="Inter,system-ui,sans-serif">`;
  out += `<rect width="${width}" height="${height}" fill="${CHART_COLORS.surface}"/>`;
  for (const t of ticks) {
    out += `<line x1="${x(t).toFixed(1)}" x2="${x(t).toFixed(1)}" y1="${pad.top}" y2="${height - pad.bottom}" stroke="${CHART_COLORS.grid}" stroke-width="1"/>`;
    out += `<text x="${x(t).toFixed(1)}" y="${height - pad.bottom + 14}" text-anchor="middle" font-size="10.5" fill="${CHART_COLORS.ink2}" style="font-variant-numeric:tabular-nums">${esc(moneyCompact(t))}</text>`;
  }
  out += `<line x1="${pad.left}" x2="${pad.left}" y1="${pad.top}" y2="${height - pad.bottom}" stroke="${CHART_COLORS.axis}" stroke-width="1"/>`;

  data.forEach((d, i) => {
    const cy = pad.top + rowH * i + rowH / 2;
    const barH = 16;
    const w = Math.max(2, x(d.value) - pad.left);
    const weight = d.highlight ? 700 : 500;
    out += `<g class="bar-row" tabindex="0" data-tip="${esc(`${d.label}${d.sub ? ' · ' + d.sub : ''}: ${moneyCompact(d.value)}`)}">`;
    out += `<text x="${pad.left - 10}" y="${(cy + 4).toFixed(1)}" text-anchor="end" font-size="12.5" font-weight="${weight}" fill="${CHART_COLORS.ink}">${esc(d.label)}</text>`;
    out += `<path d="${barPath(pad.left, +(cy - barH / 2).toFixed(1), +w.toFixed(1), barH, 4, 'right')}" fill="${CHART_COLORS.series}"/>`;
    out += `<text x="${(x(d.value) + 8).toFixed(1)}" y="${(cy + 4).toFixed(1)}" font-size="12" font-weight="${weight}" fill="${CHART_COLORS.ink}" style="font-variant-numeric:tabular-nums">${esc(moneyCompact(d.value))}</text>`;
    out += `</g>`;
  });
  out += '</svg>';
  return out;
}

/**
 * Линия чувствительности: область-подложка 10%, линия 2px, конечная точка с
 * кольцом поверхности, опорная линия текущего значения (пунктир 6/4).
 * points: [{x, profit}]; ref = {x, label}; formatX — подписи оси X.
 */
export function lineSVG(points, { width = 760, height = 320, ref = null, formatX = (v) => String(v), tip = null } = {}) {
  const data = points.filter((p) => Number.isFinite(p.x) && Number.isFinite(p.profit));
  if (data.length < 2) return '';
  const pad = { top: 24, right: 24, bottom: 40, left: 64 };
  const iw = width - pad.left - pad.right;
  const ih = height - pad.top - pad.bottom;
  const xs = data.map((p) => p.x);
  const ys = data.map((p) => p.profit);
  const { ticks: yTicks, lo: yLo, hi: yHi } = niceTicks(Math.min(...ys), Math.max(...ys), 4);
  const { ticks: xTicks, lo: xLo, hi: xHi } = niceTicks(Math.min(...xs), Math.max(...xs), 5);
  const X = (v) => pad.left + ((v - xLo) / (xHi - xLo || 1)) * iw;
  const Y = (v) => pad.top + ih - ((v - yLo) / (yHi - yLo || 1)) * ih;

  let out = `<svg viewBox="0 0 ${width} ${height}" role="img" class="chart" font-family="Inter,system-ui,sans-serif">`;
  out += `<rect width="${width}" height="${height}" fill="${CHART_COLORS.surface}"/>`;
  for (const t of yTicks) {
    out += `<line x1="${pad.left}" x2="${width - pad.right}" y1="${Y(t).toFixed(1)}" y2="${Y(t).toFixed(1)}" stroke="${CHART_COLORS.grid}" stroke-width="1"/>`;
    out += `<text x="${pad.left - 8}" y="${(Y(t) + 4).toFixed(1)}" text-anchor="end" font-size="11" fill="${CHART_COLORS.ink2}" style="font-variant-numeric:tabular-nums">${esc(moneyCompact(t))}</text>`;
  }
  for (const t of xTicks) {
    out += `<text x="${X(t).toFixed(1)}" y="${height - 16}" text-anchor="middle" font-size="11" fill="${CHART_COLORS.ink2}" style="font-variant-numeric:tabular-nums">${esc(formatX(t))}</text>`;
  }
  const linePath = data.map((p, i) => `${i ? 'L' : 'M'}${X(p.x).toFixed(1)} ${Y(p.profit).toFixed(1)}`).join(' ');
  const areaPath = `${linePath} L${X(data[data.length - 1].x).toFixed(1)} ${Y(yLo).toFixed(1)} L${X(data[0].x).toFixed(1)} ${Y(yLo).toFixed(1)} Z`;
  out += `<path d="${areaPath}" fill="${CHART_COLORS.series}" opacity="0.10"/>`;
  if (ref && ref.x >= xLo && ref.x <= xHi) {
    out += `<line x1="${X(ref.x).toFixed(1)}" x2="${X(ref.x).toFixed(1)}" y1="${pad.top}" y2="${pad.top + ih}" stroke="${CHART_COLORS.ink2}" stroke-width="1.5" stroke-dasharray="6 4"/>`;
    out += `<text x="${(X(ref.x) + 6).toFixed(1)}" y="${pad.top + 12}" font-size="11" fill="${CHART_COLORS.ink2}">${esc(ref.label)}</text>`;
  }
  out += `<path d="${linePath}" fill="none" stroke="${CHART_COLORS.series}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`;
  const lastP = data[data.length - 1];
  out += `<circle cx="${X(lastP.x).toFixed(1)}" cy="${Y(lastP.profit).toFixed(1)}" r="4.5" fill="${CHART_COLORS.series}" stroke="${CHART_COLORS.surface}" stroke-width="2"/>`;
  data.forEach((p) => {
    const t = tip ? tip(p) : `${formatX(p.x)} → ${moneyCompact(p.profit)}`;
    out += `<circle cx="${X(p.x).toFixed(1)}" cy="${Y(p.profit).toFixed(1)}" r="12" fill="transparent" class="hit" tabindex="0" data-tip="${esc(t)}"/>`;
  });
  out += '</svg>';
  return out;
}
