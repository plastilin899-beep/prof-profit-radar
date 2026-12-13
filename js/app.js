/**
 * PROF PROFIT RADAR — клиентская логика.
 * Состояние → перерасчёт через чистое ядро → перерисовка секций.
 */

import {
  computeModel, computeScenario, scenarioCosts,
  sanitizeInputs, clampLever, LEVERS,
} from './core/finance.js';
import { INDUSTRIES, INDUSTRY_BY_ID, CUSTOM_INDUSTRY } from './core/industries.js';
import { findGrowthPoints } from './core/insights.js';
import { encodeState, decodeState } from './core/state.js';
import { waterfallSVG, barsSVG, lineSVG } from './charts.js';
import { money, moneyCompact, pct, pctRaw, int, plural } from './format.js';

const STORAGE_KEY = 'ppr-state-v1';

const state = {
  industry: 'beauty',
  inputs: { ...INDUSTRIES[0].inputs },
  levers: Object.fromEntries(LEVERS.map((l) => [l.key, 0])),
  costOverrides: null, // {oneTime, monthly} | null — null = автооценка
  driver: 'avgCheck',
  scenarios: [], // {name, levers, costOverrides}
};

const $ = (sel) => document.querySelector(sel);

/* ---------- вспомогательные ---------- */

const signed = (v) => `${v >= 0 ? '+' : '−'}${moneyCompact(Math.abs(v))}`;

function leverShort(key, value) {
  const v = Math.round(value * 10) / 10;
  switch (key) {
    case 'avgCheckPct': return `Чек +${v}%`;
    case 'clientsPct': return `Клиенты +${v}%`;
    case 'repeatPct': return `Повторные +${v} п.п.`;
    case 'discountCut': return `Скидки −${v} п.п.`;
    case 'cogsCut': return `Затраты −${v} п.п.`;
    case 'fixedCut': return `Расходы −${v}%`;
    default: return key;
  }
}

function autoName(levers) {
  const parts = LEVERS.filter((l) => levers[l.key] > 0).map((l) => leverShort(l.key, levers[l.key]));
  return parts.length ? parts.join(' · ') : 'Сценарий без изменений';
}

function paybackText(paybackMonths, oneTime, netMonthly) {
  if (netMonthly === 0 && oneTime === 0) return '—';
  if (netMonthly <= 0) return 'не окупается';
  if (!paybackMonths) return 'сразу';
  if (paybackMonths < 1) return 'меньше месяца';
  const r = Math.round(paybackMonths * 10) / 10;
  return `${String(r).replace('.', ',')} ${plural(Math.floor(r), ['месяц', 'месяца', 'месяцев'])}`;
}

function toast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toast.t);
  toast.t = setTimeout(() => el.classList.remove('show'), 2600);
}

let persistT;
function persistNow() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    return true;
  } catch { return false; }
}
function persist() {
  clearTimeout(persistT);
  persistT = setTimeout(() => {
    // Черновик (включая рычаги и бюджет) живёт только в localStorage.
    // Адрес страницы меняется исключительно по явному «Поделиться» —
    // иначе F5 читал бы ссылку v1 (без рычагов/бюджета) вместо черновика.
    persistNow();
  }, 250);
}

// Хеш #d= применён — снимаем его с адреса: последующие F5 должны
// восстанавливать полный черновик из localStorage, а не пересобирать
// ссылку v1, которая не несёт рычаги/бюджет конструктора.
function clearHash() {
  try { history.replaceState(null, '', location.pathname + location.search); } catch { /* noop */ }
}

function setFormInputs() {
  const i = state.inputs;
  const map = { avgCheck: 'in-avgCheck', clients: 'in-clients', repeat: 'in-repeat', discount: 'in-discount', cogs: 'in-cogs', fixed: 'in-fixed' };
  for (const [key, id] of Object.entries(map)) {
    const el = $(`#${id}`);
    if (document.activeElement === el) continue;
    el.value = Math.round(i[key] * 10) / 10;
  }
}

/* ---------- статические построения ---------- */

function buildChips() {
  const box = $('#industry-chips');
  box.innerHTML = [...INDUSTRIES, CUSTOM_INDUSTRY]
    .map((ind) => `<button type="button" class="chip" data-ind="${ind.id}" aria-pressed="false">${ind.emoji} ${ind.name}</button>`)
    .join('');
  const toggle = $('#chips-toggle');
  toggle.addEventListener('click', () => {
    const open = box.hidden;
    box.hidden = !open;
    toggle.setAttribute('aria-expanded', String(open));
  });
  box.addEventListener('click', (e) => {
    const btn = e.target.closest('.chip');
    if (!btn) return;
    const ind = INDUSTRY_BY_ID[btn.dataset.ind] ?? CUSTOM_INDUSTRY;
    state.industry = ind.id;
    state.inputs = { ...ind.inputs };
    box.hidden = true;
    toggle.setAttribute('aria-expanded', 'false');
    setFormInputs();
    render();
    persist();
    toast(`${ind.emoji} ${ind.name}: демо-цифры подставлены`);
  });
}

function buildSliders() {
  const box = $('#levers');
  const slider = (l) => `
    <div class="lever">
      <div class="lever-head">
        <span class="lever-name">${l.label}</span>
        <span class="lever-val num" id="slv-${l.key}">0</span>
      </div>
      <input type="range" id="sl-${l.key}" min="${l.min}" max="${l.max}" step="${l.step}" value="0"
             aria-label="${l.label}: изменение для сценария">
      <p class="lever-hint">${l.hint}</p>
    </div>`;
  box.innerHTML = slider(LEVERS[0]) + `<details class="more-levers"><summary>Другие рычаги роста</summary>${LEVERS.slice(1).map(slider).join('')}</details>`;
  box.addEventListener('input', (e) => {
    const sl = e.target.closest('input[type="range"]');
    if (!sl) return;
    const key = sl.id.slice(3);
    state.levers[key] = clampLever(key, sl.value);
    render();
    persist();
  });
}

const DRIVERS = [
  { key: 'avgCheck', label: 'Средний чек', fmt: (v) => money(v) },
  { key: 'clients', label: 'Новые клиенты', fmt: (v) => int(v) },
  { key: 'repeat', label: 'Повторные, %', fmt: (v) => pctRaw(v) },
  { key: 'discount', label: 'Скидка, %', fmt: (v) => pctRaw(v) },
];

function buildTabs() {
  const box = $('#driver-tabs');
  box.innerHTML = DRIVERS.map((d) =>
    `<button type="button" class="tab" role="tab" data-driver="${d.key}" aria-selected="${d.key === state.driver}">${d.label}</button>`).join('');
  box.addEventListener('click', (e) => {
    const tab = e.target.closest('.tab');
    if (!tab) return;
    state.driver = tab.dataset.driver;
    for (const t of box.querySelectorAll('.tab')) t.setAttribute('aria-selected', String(t.dataset.driver === state.driver));
    render();
    persist();
  });
}

function driverRange(key) {
  const cur = state.inputs[key];
  if (key === 'repeat') return { from: Math.max(0, cur - 20), to: Math.min(300, cur + 25), fmt: pctRaw };
  if (key === 'discount') return { from: Math.max(0, cur - 8), to: Math.min(90, cur + 8), fmt: pctRaw };
  if (key === 'clients') return { from: Math.max(0, Math.round(cur * 0.5)), to: Math.round(cur * 1.8), fmt: int };
  return { from: Math.round(cur * 0.6), to: Math.round(cur * 1.5), fmt: money };
}

/* ---------- рендер ---------- */

function renderKpis(base, ind) {
  $('#kpi-profit').textContent = money(base.profit);
  $('#kpi-profit').className = `kpi-hero num ${base.profit >= 0 ? '' : 'bad'}`;
  const m = $('#kpi-margin');
  m.textContent = `Рентабельность ${pct(base.margin)}`;
  m.className = `badge ${base.margin >= 0 ? 'pos' : 'neg'}`;
  $('#kpi-revenue').textContent = money(base.revenue);
  $('#kpi-sales').textContent = `${int(base.sales)} ${plural(Math.round(base.sales), ['продажа', 'продажи', 'продаж'])}`;
  $('#kpi-year').textContent = money(base.profit * 12);
  // «Демо» — только маркировка примера отрасли; свои данные не маркируем.
  const isDemo = Boolean(ind.bench) && Object.keys(ind.inputs).every((key) => state.inputs[key] === ind.inputs[key]);
  $('#demo-badge').textContent = isDemo ? `Демо: ${ind.name.toLowerCase()}` : 'Ваши данные';
  $('#kpi-sub').textContent = `Прибыль в месяц${isDemo ? ' · пример' : ''}`;
  const bench = $('#kpi-bench');
  if (ind.bench) {
    bench.hidden = false;
    bench.textContent = `Ориентир отрасли: ${pct(ind.bench.margin)} маржи`;
  } else {
    bench.hidden = true;
  }
}

function renderInsights(inputs, ind) {
  const list = $('#insights-list');
  const note = $('#insights-note');
  const points = findGrowthPoints(inputs, state.industry);
  if (!points.length) {
    list.innerHTML = '';
    note.hidden = false;
    note.textContent = ind.bench
      ? 'По ориентирам отрасли слабых мест не найдено — цифры уже сильные. Соберите собственный сценарий в конструкторе ниже.'
      : 'Для «своей отрасли» ориентиры не заданы: диагностика по отрасли появится позже. Используйте конструктор сценария ниже — он работает без бенчмарков.';
    return;
  }
  note.hidden = true;
  list.innerHTML = points.map((p) => `
    <article class="insight sev-${p.severity}">
      <p class="insight-title">${p.title}</p>
      <div class="insight-potential">
        <p class="val num">≈ +${moneyCompact(p.potentialMonthly)}/мес</p>
        <p class="cap">потенциал · ${p.formula}</p>
      </div>
      <p class="insight-why">${p.why}</p>
      ${p.lever ? `<button type="button" class="insight-btn no-print" data-lever='${JSON.stringify(p.lever)}'>Добавить в сценарий →</button>` : ''}
    </article>`).join('');
}

function updateSliderBadges() {
  for (const l of LEVERS) {
    const v = state.levers[l.key];
    const sl = $(`#sl-${l.key}`);
    if (sl && document.activeElement !== sl) sl.value = String(v); // бегунок = значению после restore/сброса
    $(`#slv-${l.key}`).textContent = v > 0 ? leverShort(l.key, v) : '0';
  }
  for (const t of document.querySelectorAll('#driver-tabs .tab')) {
    t.setAttribute('aria-selected', String(t.dataset.driver === state.driver));
  }
}

function renderBuilder(inputs, cac) {
  const scn = computeScenario(inputs, { levers: state.levers, cac, costOverrides: state.costOverrides });
  const costs = scn.costs; // автооценка или переопределение — единый источник

  const oneEl = $('#cost-one');
  const monEl = $('#cost-month');
  const auto = scenarioCosts(inputs, state.levers, cac);
  const activeCount = auto.breakdown.length;
  if (document.activeElement !== oneEl && document.activeElement !== monEl) {
    oneEl.value = Math.round(costs.oneTime);
    monEl.value = Math.round(costs.monthly);
  }

  const autoParts = [];
  if (auto.oneTime > 0) autoParts.push(`разовые ≈ ${moneyCompact(auto.oneTime)}`);
  if (auto.monthly > 0) autoParts.push(`ежемесячные ≈ ${moneyCompact(auto.monthly)}`);
  $('#costs-auto').textContent = activeCount
    ? `Автооценка по выбранным рычагам (${activeCount}): ${autoParts.join(' · ')}`
    : 'Выберите рычаги слева — появится автоматическая оценка затрат на внедрение.';

  const model = scn.model;
  $('#res-year').textContent = signed(scn.firstYearNet);
  $('#res-year').className = `kpi-hero num ${scn.firstYearNet >= 0 ? 'good' : 'bad'}`;
  $('#res-profit').textContent = money(model.profit);
  $('#res-delta').textContent = signed(scn.deltaMonthly);
  $('#res-budget').textContent = money(costs.monthly);
  $('#res-net').textContent = signed(scn.netMonthly);
  $('#res-onetime').textContent = money(costs.oneTime);
  $('#res-payback').textContent = paybackText(scn.paybackMonths, costs.oneTime, scn.netMonthly);
  $('#scn-name').placeholder = autoName(state.levers);

  // waterfall текущего сценария
  const items = [
    { label: 'Сейчас', value: scn.baseModel.profit, kind: 'base' },
    ...scn.contributions.map((c) => ({ label: leverShort(c.lever, c.value), value: c.delta, kind: c.delta >= 0 ? 'up' : 'down' })),
  ];
  if (costs.monthly > 0) items.push({ label: 'Бюджет/мес', value: -costs.monthly, kind: 'down' });
  items.push({ label: 'Итог', value: model.profit - costs.monthly, kind: 'total' });
  $('#waterfall-box').innerHTML = waterfallSVG(items);

  return scn;
}

function renderScenarios(inputs, cac) {
  const tbody = $('#scn-tbody');
  const emptyNote = $('#scn-empty');
  const barsBlock = $('#compare-bars-block');

  if (!state.scenarios.length) {
    tbody.innerHTML = '';
    emptyNote.hidden = false;
    barsBlock.hidden = true;
    return;
  }
  emptyNote.hidden = true;
  barsBlock.hidden = false;

  const computed = state.scenarios.map((s, i) => ({ i, s, r: computeScenario(inputs, { levers: s.levers, cac, costOverrides: s.costOverrides }) }));
  computed.sort((a, b) => b.r.firstYearNet - a.r.firstYearNet);
  // График пока не поддерживает отрицательную ось: не показывать неверный ноль.
  // Таблица выше содержит точные значения обоих знаков.
  barsBlock.hidden = computed.some(({ r }) => r.firstYearNet < 0);
  const bestIdx = computed[0].i;

  // Имя сценария — пользовательский ввод: в DOM попадает только как текст
  // (textContent/setAttribute), никогда как разметка (XSS).
  const trashSvg = '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M2.5 4h11M6.5 4V2.5h3V4m-5.5 0 .5 9a1.5 1.5 0 0 0 1.5 1.4h4A1.5 1.5 0 0 0 11.5 13l.5-9" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>';
  tbody.replaceChildren(...computed.map(({ i, s, r }) => {
    const net = r.deltaMonthly - r.costs.monthly;
    const tr = document.createElement('tr');
    if (i === bestIdx) tr.className = 'best';

    const tdName = document.createElement('td');
    const nameBtn = document.createElement('button');
    nameBtn.type = 'button';
    nameBtn.className = 'row-name';
    nameBtn.dataset.load = String(i);
    nameBtn.title = 'Загрузить в конструктор';
    nameBtn.textContent = s.name;
    tdName.append(nameBtn);
    if (i === bestIdx) {
      const badge = document.createElement('span');
      badge.className = 'best-badge';
      badge.textContent = 'Лучший';
      tdName.append(badge);
    }

    const cell = (text, cls, label) => {
      const td = document.createElement('td');
      if (cls) td.className = cls;
      td.dataset.label = label;
      td.textContent = text;
      return td;
    };

    const tdDel = document.createElement('td');
    tdDel.className = 'r no-print';
    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'row-btn';
    delBtn.dataset.del = String(i);
    delBtn.setAttribute('aria-label', `Удалить сценарий «${s.name}»`);
    delBtn.innerHTML = trashSvg; // статическая иконка, пользовательских данных нет
    tdDel.append(delBtn);

    tr.append(tdName, cell(signed(net), 'r', 'Нетто /мес'), cell(money(r.costs.oneTime), 'r', 'Вложения'),
      cell(paybackText(r.paybackMonths, r.costs.oneTime, net), 'r', 'Окупаемость'), cell(signed(r.firstYearNet), 'r', 'Нетто за 1-й год'), tdDel);
    return tr;
  }));

  $('#bars-box').innerHTML = barsSVG(computed.map(({ i, s, r }) => ({
    label: s.name.length > 22 ? `${s.name.slice(0, 21)}…` : s.name,
    value: Math.max(0, r.firstYearNet),
    sub: signed(r.deltaMonthly - r.costs.monthly) + '/мес',
    highlight: i === bestIdx,
  })));
}

function renderSensitivity(base) {
  const { from, to, fmt } = driverRange(state.driver);
  const steps = 26;
  const points = [];
  for (let n = 0; n <= steps; n++) {
    const x = from + ((to - from) * n) / steps;
    const { profit } = computeModel({ ...state.inputs, [state.driver]: x });
    points.push({ x, profit });
  }
  const cur = state.inputs[state.driver];
  $('#line-box').innerHTML = lineSVG(points, {
    ref: { x: cur, label: 'сейчас' },
    formatX: fmt,
    tip: (p) => `${fmt(p.x)} → прибыль ${moneyCompact(p.profit)}/мес`,
  });
}

function renderBest(inputs, cac) {
  const el = $('#best-summary');
  if (!state.scenarios.length) {
    el.textContent = 'Соберите сценарий в шаге 2 и сохраните в сравнение — здесь появится лучший из них с итогом за первый год.';
    return;
  }
  const computed = state.scenarios.map((s) => ({ s, r: computeScenario(inputs, { levers: s.levers, cac, costOverrides: s.costOverrides }) }));
  computed.sort((a, b) => b.r.firstYearNet - a.r.firstYearNet);
  const { s, r } = computed[0];

  // Имя — пользовательский ввод: только текстовые узлы, без innerHTML.
  const name = document.createElement('strong');
  name.textContent = `«${s.name}»`;
  const net = document.createElement('strong');
  net.className = 'num';
  net.textContent = signed(r.firstYearNet);
  el.replaceChildren(
    'Лучший сценарий — ', name, ': ', net,
    ` нетто за первый год, ${signed(r.netMonthly)} в месяц, окупаемость — ` +
    `${paybackText(r.paybackMonths, r.costs.oneTime, r.netMonthly)}. ` +
    `Прибыль в сценарии: ${money(r.model.profit)}/мес против ${money(r.baseModel.profit)} сейчас.`,
  );
}

function renderPrintTable() {
  const labels = {
    avgCheck: 'Средний чек, ₽', clients: 'Новых клиентов/мес', repeat: 'Повторные покупки, %',
    discount: 'Средняя скидка, %', cogs: 'Переменные затраты, %', fixed: 'Постоянные расходы, ₽/мес',
  };
  $('#print-inputs').innerHTML = Object.entries(labels)
    .map(([k, label]) => `<tr><td>${label}</td><td class="v">${int(state.inputs[k])}</td></tr>`).join('');
  $('#print-date').textContent = new Date().toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' });
}

function render() {
  const ind = INDUSTRY_BY_ID[state.industry] ?? CUSTOM_INDUSTRY;
  const inputs = sanitizeInputs(state.inputs);
  state.inputs = inputs;
  const base = computeModel(inputs);

  updateChips();
  updateSliderBadges();
  renderKpis(base, ind);
  renderInsights(inputs, ind);
  renderBuilder(inputs, ind.cac);
  renderScenarios(inputs, ind.cac);
  renderSensitivity(base);
  renderBest(inputs, ind.cac);
  renderPrintTable();
}

function updateChips() {
  for (const chip of document.querySelectorAll('.chip')) {
    chip.setAttribute('aria-pressed', String(chip.dataset.ind === state.industry));
  }
}

/* ---------- события ---------- */

function bindEvents() {
  $('#inputs-form').addEventListener('input', () => {
    state.inputs = sanitizeInputs({
      avgCheck: $('#in-avgCheck').value, clients: $('#in-clients').value,
      repeat: $('#in-repeat').value, discount: $('#in-discount').value,
      cogs: $('#in-cogs').value, fixed: $('#in-fixed').value,
    });
    render();
    persist();
  });

  $('#insights-list').addEventListener('click', (e) => {
    const btn = e.target.closest('.insight-btn');
    if (!btn) return;
    const preset = JSON.parse(btn.dataset.lever);
    for (const [k, v] of Object.entries(preset)) {
      state.levers[k] = clampLever(k, (state.levers[k] ?? 0) + v);
    }
    if (LEVERS.slice(1).some((l) => state.levers[l.key])) $('.more-levers').open = true;
    render();
    persist();
    document.getElementById('step-levers').scrollIntoView({ behavior: 'smooth', block: 'start' });
    toast('Рычаг добавлен в конструктор сценария');
  });

  $('#cost-one').addEventListener('input', applyCostInputs);
  $('#cost-month').addEventListener('input', applyCostInputs);
  $('#costs-reset').addEventListener('click', () => {
    state.costOverrides = null;
    render();
    persist();
    toast('Затраты пересчитаны автоматически');
  });

  $('#btn-save-scenario').addEventListener('click', () => {
    const hasLevers = LEVERS.some((l) => state.levers[l.key] > 0);
    if (!hasLevers) {
      toast('Сначала сдвиньте хотя бы один рычаг');
      return;
    }
    const name = $('#scn-name').value.trim() || autoName(state.levers);
    state.scenarios.push({
      name,
      levers: { ...state.levers },
      costOverrides: state.costOverrides ? { ...state.costOverrides } : null,
    });
    if (state.scenarios.length > 6) state.scenarios.shift();
    $('#scn-name').value = '';
    render();
    persist();
    document.getElementById('step-compare').scrollIntoView({ behavior: 'smooth', block: 'start' });
    toast(`Сценарий «${name}» добавлен в сравнение`);
  });

  $('#btn-reset-levers').addEventListener('click', () => {
    for (const l of LEVERS) state.levers[l.key] = 0;
    render();
    persist();
  });

  $('#scn-tbody').addEventListener('click', (e) => {
    const del = e.target.closest('[data-del]');
    if (del) {
      state.scenarios.splice(Number(del.dataset.del), 1);
      render();
      persist();
      return;
    }
    const load = e.target.closest('[data-load]');
    if (load) {
      const s = state.scenarios[Number(load.dataset.load)];
      state.levers = { ...s.levers };
      if (LEVERS.slice(1).some((l) => state.levers[l.key])) $('.more-levers').open = true;
      state.costOverrides = s.costOverrides ? { ...s.costOverrides } : null;
      $('#scn-name').value = s.name;
      render();
      persist();
      document.getElementById('step-levers').scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  });

  const share = () => shareResult();
  $('#btn-share').addEventListener('click', share);
  $('#btn-pdf-2').addEventListener('click', () => window.print());

  window.addEventListener('beforeprint', renderPrintTable);
  window.addEventListener('hashchange', () => {
    const decoded = decodeState(location.hash);
    if (decoded) {
      applyState(decoded);
      if (persistNow()) clearHash();
      toast('Загружены данные из ссылки');
    }
  });
}

function applyCostInputs() {
  const one = Number($('#cost-one').value) || 0;
  const mon = Number($('#cost-month').value) || 0;
  const ind = INDUSTRY_BY_ID[state.industry] ?? CUSTOM_INDUSTRY;
  const auto = scenarioCosts(state.inputs, state.levers, ind.cac);
  const same = Math.abs(one - auto.oneTime) < 1 && Math.abs(mon - auto.monthly) < 1;
  state.costOverrides = same ? null : { oneTime: one, monthly: mon };
  render();
  persist();
}

async function shareResult() {
  const enc = encodeState(state);
  const url = `${location.origin}${location.pathname}#d=${enc}`;
  // Адрес текущей страницы не меняем: ссылка копируется/шарится явно,
  // рабочая страница продолжает жить с локальным черновиком.
  const shareData = { title: 'Profit Radar — результат расчёта', url };
  try {
    if (navigator.share && matchMedia('(pointer: coarse)').matches) {
      await navigator.share(shareData);
      return;
    }
    await navigator.clipboard.writeText(url);
    $('#share-url').hidden = false;
    $('#share-url').textContent = url;
    toast('Ссылка скопирована — данные в самом адресе');
  } catch {
    const el = $('#share-url');
    el.hidden = false;
    el.textContent = url;
    const range = document.createRange();
    range.selectNodeContents(el);
    const sel = getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
    toast('Скопируйте ссылку вручную (Ctrl+C)');
  }
}

/* ---------- тултипы ---------- */

function bindTooltip() {
  const tip = $('#chart-tip');
  const place = (x, y) => {
    const pad = 14;
    const { innerWidth: w, innerHeight: h } = window;
    const r = tip.getBoundingClientRect();
    tip.style.left = `${Math.min(Math.max(pad, x), w - r.width - pad)}px`;
    tip.style.top = `${Math.min(Math.max(pad, y + 16), h - r.height - pad)}px`;
  };
  document.addEventListener('pointerover', (e) => {
    const t = e.target.closest('[data-tip]');
    if (!t) return;
    tip.textContent = t.dataset.tip;
    tip.hidden = false;
    place(e.clientX, e.clientY);
  });
  document.addEventListener('pointermove', (e) => {
    if (!tip.hidden) place(e.clientX, e.clientY);
  });
  document.addEventListener('pointerout', (e) => {
    if (e.target.closest('[data-tip]')) tip.hidden = true;
  });
  document.addEventListener('focusin', (e) => {
    const t = e.target.closest('[data-tip]');
    if (!t) return;
    tip.textContent = t.dataset.tip;
    tip.hidden = false;
    const r = t.getBoundingClientRect();
    place(r.left + r.width / 2, r.top);
  });
  document.addEventListener('focusout', (e) => {
    if (e.target.closest('[data-tip]')) tip.hidden = true;
  });
}

/* ---------- восстановление и старт ---------- */

function applyState(decoded) {
  const ind = INDUSTRY_BY_ID[decoded.industry] ?? CUSTOM_INDUSTRY;
  state.industry = ind.id;
  state.inputs = sanitizeInputs(decoded.inputs);
  state.scenarios = (Array.isArray(decoded.scenarios) ? decoded.scenarios : []).slice(0, 6);
  // Конструктор при восстановлении из ссылки — детерминированно чистый:
  // формат ссылки v1 не несёт рычаги/бюджет конструктора (см. ARCHITECTURE.md).
  for (const l of LEVERS) state.levers[l.key] = 0;
  state.costOverrides = null;
  state.driver = 'avgCheck';
  setFormInputs();
  render();
  persist();
}

function restore() {
  const fromHash = decodeState(location.hash);
  if (fromHash) {
    applyState(fromHash);
    if (persistNow()) clearHash();
    return;
  }
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const saved = JSON.parse(raw);
      const ind = INDUSTRY_BY_ID[saved.industry] ?? CUSTOM_INDUSTRY;
      state.industry = ind.id;
      state.inputs = sanitizeInputs(saved.inputs);
      state.scenarios = Array.isArray(saved.scenarios) ? saved.scenarios.slice(0, 6) : [];
      state.driver = DRIVERS.some((d) => d.key === saved.driver) ? saved.driver : state.driver;
      if (saved.levers) for (const l of LEVERS) state.levers[l.key] = clampLever(l.key, saved.levers[l.key] ?? 0);
      if (saved.costOverrides && Number.isFinite(saved.costOverrides.oneTime)) {
        state.costOverrides = { oneTime: Number(saved.costOverrides.oneTime) || 0, monthly: Number(saved.costOverrides.monthly) || 0 };
      }
    }
  } catch { /* повреждённое хранилище — стартуем с демо */ }
}

function init() {
  buildChips();
  buildSliders();
  buildTabs();
  bindEvents();
  bindTooltip();
  // Мобильный: «Затраты и расходы» стартуют свёрнутыми (десктоп — раскрыты).
  if (matchMedia('(max-width: 700px)').matches) $('#fields-costs')?.removeAttribute('open');
  bindStepsSpy();
  restore(); // hash → localStorage → демо: только наполняет state
  if (LEVERS.slice(1).some((l) => state.levers[l.key])) $('.more-levers').open = true;
  setFormInputs();
  render(); // рендер всегда — восстановление не оставляет пустых секций
}

// Подсветка активного шага в степпере по видимой секции.
function bindStepsSpy() {
  const links = [...document.querySelectorAll('.step')];
  if (!links.length || !('IntersectionObserver' in window)) return;
  const io = new IntersectionObserver((entries) => {
    for (const en of entries) {
      if (!en.isIntersecting) continue;
      for (const l of links) l.classList.toggle('is-active', l.dataset.step === en.target.id);
    }
  }, { rootMargin: '-25% 0px -60% 0px' });
  for (const l of links) {
    const sec = document.getElementById(l.dataset.step);
    if (sec) io.observe(sec);
  }
}

init();
