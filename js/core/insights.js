/**
 * Точки роста — детерминированные правила поверх расчётного ядра.
 *
 * Каждая точка роста: что не так (по входам vs бенчмарк отрасли), потенциал
 * в рублях в месяц (прозрачная формула в описании) и готовый пресет рычага
 * для конструктора сценариев. Потенциал — оценка, а не обещание результата.
 */

import { computeModel } from './finance.js';
import { INDUSTRY_BY_ID, CUSTOM_INDUSTRY } from './industries.js';

/**
 * @param {object} inputs - нормализованные входы модели
 * @param {string} industryId
 * @returns {Array<{id,severity,title,why,potentialMonthly,formula,lever}>}
 */
export function findGrowthPoints(inputs, industryId) {
  const industry = INDUSTRY_BY_ID[industryId] ?? CUSTOM_INDUSTRY;
  const m = computeModel(inputs);
  const out = [];
  if (!industry.bench) return out; // для «своей отрасли» бенчмарков нет

  const b = industry.bench;
  const r = (x) => Math.round(x);

  // 1. Низкий возврат клиентов
  if (inputs.repeat < b.repeat) {
    const extraSales = inputs.clients * ((b.repeat - inputs.repeat) / 100);
    const potential = extraSales * m.netCheck * (1 - inputs.cogs / 100);
    out.push({
      id: 'LOW_REPEAT',
      severity: inputs.repeat < b.repeat - 15 ? 'high' : 'medium',
      title: 'Клиенты уходят и не возвращаются',
      why: `Повторные покупки ${inputs.repeat}% против ориентира отрасли ${b.repeat}%. Каждый клиент в среднем делает ${(1 + inputs.repeat / 100).toFixed(2).replace('.', ',')} покупки вместо ${(1 + b.repeat / 100).toFixed(2).replace('.', ',')}.`,
      potentialMonthly: potential,
      formula: 'прирост продаж × чек нетто × (1 − переменные, %)',
      lever: { repeatPct: Math.round(b.repeat - inputs.repeat) },
    });
  }

  // 2. Средний чек ниже ориентира отрасли
  if (inputs.avgCheck < b.check) {
    const gap = b.check - inputs.avgCheck;
    const potential = gap * m.sales * (1 - inputs.cogs / 100);
    out.push({
      id: 'LOW_CHECK',
      severity: inputs.avgCheck < b.check * 0.85 ? 'high' : 'medium',
      title: 'Средний чек ниже потенциала отрасли',
      why: `Чек ${r(inputs.avgCheck)} ₽ против ориентира ${r(b.check)} ₽ — разница ${r(gap)} ₽ в каждой продаже.`,
      potentialMonthly: potential,
      formula: 'разница чека × продажи × (1 − переменные, %)',
      lever: { avgCheckPct: Math.round(((b.check / inputs.avgCheck) - 1) * 100) },
    });
  }

  // 3. Скидки съедают маржу
  if (inputs.discount > b.discountMax) {
    const potential = m.revenue * ((inputs.discount - b.discountMax) / 100) * (1 - inputs.cogs / 100);
    out.push({
      id: 'HIGH_DISCOUNT',
      severity: inputs.discount > b.discountMax + 5 ? 'high' : 'medium',
      title: 'Скидки больше необходимых',
      why: `Средняя скидка ${inputs.discount}% против ${b.discountMax}% у сильных игроков отрасли — часть маржи отдаётся без причины.`,
      potentialMonthly: potential,
      formula: 'выручка × (скидка − ориентир) × (1 − переменные, %)',
      lever: { discountCut: Math.min(15, inputs.discount - b.discountMax) },
    });
  }

  // 4. Переменные затраты выше ориентира
  if (inputs.cogs > b.cogs) {
    const potential = m.revenue * ((inputs.cogs - b.cogs) / 100);
    out.push({
      id: 'HIGH_COGS',
      severity: inputs.cogs > b.cogs + 8 ? 'high' : 'medium',
      title: 'Переменные затраты выше ориентира',
      why: `Переменные затраты ${inputs.cogs}% выручки против ${b.cogs}% у сильных игроков — закупки, логистика или эквайринг дороже, чем могли бы быть.`,
      potentialMonthly: potential,
      formula: 'выручка × (переменные − ориентир)',
      lever: { cogsCut: Math.min(10, inputs.cogs - b.cogs) },
    });
  }

  // 5. Постоянные расходы давят
  if (m.fixedShare > b.fixedShare) {
    const target = b.fixedShare * m.revenue;
    const potential = Math.max(0, inputs.fixed - target);
    out.push({
      id: 'HEAVY_FIXED',
      severity: m.fixedShare > b.fixedShare + 0.1 ? 'high' : 'medium',
      title: 'Постоянные расходы давят на прибыль',
      why: `Постоянные расходы — ${(m.fixedShare * 100).toFixed(0)}% выручки против ориентира ${(b.fixedShare * 100).toFixed(0)}%.`,
      potentialMonthly: potential,
      formula: 'постоянные расходы − ориентир × выручка',
      lever: { fixedCut: Math.min(30, Math.round((1 - target / inputs.fixed) * 100)) },
    });
  }

  // 6. Рентабельность ниже ориентира (агрегат; пресет не предлагаем)
  if (m.margin < b.margin && m.revenue > 0) {
    out.push({
      id: 'LOW_MARGIN',
      severity: 'medium',
      title: 'Рентабельность ниже ориентира отрасли',
      why: `Прибыль ${(m.margin * 100).toFixed(1)}% выручки против ${(b.margin * 100).toFixed(0)}% у сильных игроков. Чаще всего причина — в пунктах выше; соберите сценарий из них.`,
      potentialMonthly: (b.margin - m.margin) * m.revenue,
      formula: '(ориентир рентабельности − текущая) × выручка',
      lever: null,
    });
  }

  // Потенциал не должен обещать больше, чем даёт закрытие разрыва: страхуем сверху.
  for (const item of out) {
    if (item.potentialMonthly < 0) item.potentialMonthly = 0;
  }
  return out.sort((a, b2) => b2.potentialMonthly - a.potentialMonthly);
}
