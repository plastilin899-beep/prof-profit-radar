/**
 * Форматирование чисел для интерфейса и отчётов. Без DOM — работает и в тестах.
 */

const RUB = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 0 });

/** 1290000 → «1 290 000 ₽». */
export function money(value) {
  if (!Number.isFinite(value)) return '—';
  return `${RUB.format(Math.round(value))} ₽`;
}

/** Компактно: 1290000 → «1,29 млн ₽»; 45500 → «45,5 тыс ₽»; 940 → «940 ₽». */
export function moneyCompact(value) {
  if (!Number.isFinite(value)) return '—';
  const abs = Math.abs(value);
  const sign = value < 0 ? '−' : '';
  if (abs >= 1_000_000) return `${sign}${trimZeros((abs / 1_000_000).toFixed(2))} млн ₽`;
  if (abs >= 10_000) return `${sign}${trimZeros((abs / 1000).toFixed(1))} тыс ₽`;
  return `${sign}${RUB.format(Math.round(abs))} ₽`;
}

/** 0.213 → «21,3%». */
export function pct(value, digits = 1) {
  if (!Number.isFinite(value)) return '—';
  return `${(value * 100).toFixed(digits).replace('.', ',')}%`;
}

/** 12.5 → «12,5%» (процент уже в 0..100). */
export function pctRaw(value, digits = 0) {
  if (!Number.isFinite(value)) return '—';
  return `${value.toFixed(digits).replace('.', ',')}%`;
}

/** Целое с разделителями. */
export function int(value) {
  if (!Number.isFinite(value)) return '—';
  return RUB.format(Math.round(value));
}

function trimZeros(s) {
  return s.replace(/\.?0+$/, '').replace('.', ',');
}

/** Русское склонение: plural(5, ['день', 'дня', 'дней']). */
export function plural(n, forms) {
  const abs = Math.abs(n) % 100;
  const last = abs % 10;
  if (abs > 10 && abs < 20) return forms[2];
  if (last > 1 && last < 5) return forms[1];
  if (last === 1) return forms[0];
  return forms[2];
}
