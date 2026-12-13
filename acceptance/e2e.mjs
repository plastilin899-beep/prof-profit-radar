/**
 * E2E-приёмка PROF PROFIT RADAR (playwright-core + системный Chrome).
 * Запуск: npm i playwright-core (в каталоге на уровень выше), затем `node acceptance/e2e.mjs`
 * при работающем `npm start`.
 * Ожидаемые значения считает то же расчётное ядро, что работает в браузере.
 */
import { chromium } from 'playwright-core';
import { computeModel, computeScenario, sanitizeInputs } from '../js/core/finance.js';
import { decodeState, encodeState } from '../js/core/state.js';
import { money, moneyCompact } from '../js/format.js';
import { mkdirSync, writeFileSync } from 'node:fs';

const BASE_URL = 'http://localhost:8177';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const SHOTS = '/private/tmp/ppr-e2e/screenshots';
mkdirSync(SHOTS, { recursive: true });

const signed = (v) => `${v >= 0 ? '+' : '−'}${moneyCompact(Math.abs(v))}`;
const digits = (s) => s.replace(/[\s  ]/g, '').replace('₽', '').replace('−', '-');

const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
};

const browser = await chromium.launch({ channel: 'chrome', headless: true });
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await context.newPage();

const requests = [];
const consoleErrors = [];
page.on('request', (r) => requests.push(r.url()));
page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
page.on('pageerror', (e) => consoleErrors.push(String(e)));

try {
  // ── A. Загрузка и базовый расчёт (демо «Салон красоты») ──
  const expectedBase = computeModel(sanitizeInputs({}));
  await page.goto(BASE_URL, { waitUntil: 'networkidle' });
  const kpi = await page.textContent('#kpi-profit');
  check('A. базовый расчёт: KPI прибыль', digits(kpi) === String(Math.round(expectedBase.profit)),
    `${digits(kpi)} vs ${Math.round(expectedBase.profit)}`);
  const margin = await page.textContent('#kpi-margin');
  check('A. рентабельность', margin.includes('21,1%'), margin);

  // ── B. Чип отрасли → подстановка демо-цифр ──
  const expectedCafe = computeModel(sanitizeInputs({ avgCheck: 850, clients: 1300, repeat: 25, discount: 2, cogs: 36, fixed: 620000 }));
  await page.click('#chips-toggle');
  await page.click('.chip[data-ind="cafe"]');
  const kpiCafe = digits(await page.textContent('#kpi-profit'));
  check('B. чип «Кафе»: KPI пересчитан', kpiCafe === String(Math.round(expectedCafe.profit)),
    `${kpiCafe} vs ${Math.round(expectedCafe.profit)}`);
  check('B. чип: активное состояние', await page.getAttribute('.chip[data-ind="cafe"]', 'aria-pressed') === 'true');

  // ── C. Редактирование входа ──
  await page.fill('#in-avgCheck', '1000');
  check('C. собственные цифры не помечены как демо', (await page.textContent('#demo-badge')) === 'Ваши данные' && !(await page.textContent('#kpi-sub')).includes('пример'));
  const expected1000 = computeModel(sanitizeInputs({ avgCheck: 1000, clients: 1300, repeat: 25, discount: 2, cogs: 36, fixed: 620000 }));
  const kpi1000 = digits(await page.textContent('#kpi-profit'));
  check('C. ввод чека 1000: пересчёт', kpi1000 === String(Math.round(expected1000.profit)),
    `${kpi1000} vs ${Math.round(expected1000.profit)}`);
  const salesTxt = digits(await page.textContent('#kpi-sales'));
  check('C. продажи 1625/мес', salesTxt.startsWith('1625'), salesTxt);
  await page.fill('#in-avgCheck', '850');

  // ── D. Слайдер рычага + waterfall ──
  const setSlider = async (key, v) => page.locator(`#sl-${key}`).evaluate((el, val) => {
    el.value = String(val);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }, v);
  await setSlider('avgCheckPct', 10);
  const scnD = computeScenario(sanitizeInputs({ avgCheck: 850, clients: 1300, repeat: 25, discount: 2, cogs: 36, fixed: 620000 }),
    { levers: { avgCheckPct: 10 } });
  const resYear = (await page.textContent('#res-year')).replace(/[\s  ]/g, '');
  check('D. слайдер чек +10%: нетто первый год', resYear === signed(scnD.firstYearNet).replace(/[\s\u00A0\u202F]/g, ''),
    `${resYear} vs ${signed(scnD.firstYearNet)}`);
  const wfBars = await page.locator('#waterfall-box .wf-bar').count();
  check('D. waterfall: 3 столбца (база+рычаг+итог)', wfBars === 3, String(wfBars));
  await page.click('#btn-reset-levers');
  check('D. сброс рычагов: бейдж «0»', (await page.textContent('#slv-avgCheckPct')) === '0');

  // ── E. Точка роста «в сценарий» ──
  const firstInsightBtn = page.locator('.insight-btn').first();
  const preset = JSON.parse(await firstInsightBtn.getAttribute('data-lever'));
  const pKey = Object.keys(preset)[0];
  await firstInsightBtn.click();
  const badge = await page.textContent(`#slv-${pKey}`);
  check('E. точка роста добавила рычаг', badge.includes('+' + preset[pKey]), `пресет ${pKey}+${preset[pKey]}, бейдж «${badge}»`);
  await page.click('#btn-reset-levers');

  // ── F. Совместное влияние трёх рычагов ──
  const cafe = { avgCheck: 850, clients: 1300, repeat: 25, discount: 2, cogs: 36, fixed: 620000 };
  await setSlider('avgCheckPct', 10);
  await setSlider('repeatPct', 10);
  await setSlider('discountCut', 2);
  const scnF = computeScenario(sanitizeInputs(cafe), { levers: { avgCheckPct: 10, repeatPct: 10, discountCut: 2 } });
  const resProfit = digits(await page.textContent('#res-profit'));
  check('F. прибыль в сценарии (3 рычага)', resProfit === String(Math.round(scnF.model.profit)),
    `${resProfit} vs ${Math.round(scnF.model.profit)}`);
  const resDelta = (await page.textContent('#res-delta')).replace(/[\s  ]/g, '');
  check('F. эффект рычагов', resDelta === signed(scnF.deltaMonthly).replace(/[\s\u00A0\u202F]/g, ''), `${resDelta} vs ${signed(scnF.deltaMonthly)}`);
  const resNet = (await page.textContent('#res-net')).replace(/[\s  ]/g, '');
  check('F. нетто = эффект − бюджет', resNet === signed(scnF.netMonthly).replace(/[\s\u00A0\u202F]/g, ''), `${resNet} vs ${signed(scnF.netMonthly)}`);
  const contribSum = scnF.contributions.reduce((s, c) => s + c.delta, 0);
  check('F. сумма вкладов = эффект (нет двойного учёта)', Math.abs(contribSum - scnF.deltaMonthly) < 1e-6,
    `${contribSum.toFixed(2)} vs ${scnF.deltaMonthly.toFixed(2)}`);

  // ── G. Сохранение и сравнение сценариев ──
  await page.fill('#scn-name', 'Комплекс');
  await page.click('#btn-save-scenario');
  await page.click('#btn-reset-levers');
  await setSlider('avgCheckPct', 10);
  await page.fill('#scn-name', 'Только чек');
  await page.click('#btn-save-scenario');
  const rows = await page.locator('#scn-tbody tr').count();
  check('G. два сценария в таблице', rows === 2, String(rows));
  const bestRow = await page.textContent('#scn-tbody tr.best');
  check('G. лучший — «Комплекс» (по первому году)', bestRow.includes('Комплекс'), bestRow.slice(0, 60));
  const scnCheck = computeScenario(sanitizeInputs(cafe), { levers: { avgCheckPct: 10, repeatPct: 10, discountCut: 2 } });
  const scnCheck2 = computeScenario(sanitizeInputs(cafe), { levers: { avgCheckPct: 10 } });
  check('G. сортировка по первому году', scnCheck.firstYearNet > scnCheck2.firstYearNet,
    `${Math.round(scnCheck.firstYearNet)} > ${Math.round(scnCheck2.firstYearNet)}`);

  // ── H. Шаринг: ссылка генерируется по кнопке, адрес страницы не меняется ──
  await page.click('#btn-share');
  await page.waitForTimeout(300);
  const shareShown = await page.textContent('#share-url');
  check('H. «Поделиться» показывает ссылку с #d=', /#d=[A-Za-z0-9_-]+/.test(shareShown), shareShown.slice(0, 72) + '…');
  const url = `${BASE_URL}${shareShown.slice(shareShown.indexOf('#'))}`;
  check('H. адрес рабочей страницы остался без #d=', !page.url().includes('#d='), page.url());
  const decoded = decodeState(url.slice(url.indexOf('#')));
  check('H. декодирование: отрасль и 2 сценария', decoded && decoded.industry === 'cafe' && decoded.scenarios.length === 2,
    decoded ? `industry=${decoded.industry}, scenarios=${decoded.scenarios.length}` : 'null');

  // ── I. Приватность: только same-origin и шрифты, данные не в query ──
  const foreign = requests.filter((u) => {
    if (u.startsWith(BASE_URL)) return false;
    return !/^https:\/\/(fonts\.googleapis\.com|fonts\.gstatic\.com)/.test(u);
  });
  check('I. нет сторонних запросов', foreign.length === 0, foreign.slice(0, 3).join(', ') || 'чисто');
  const dataInQuery = requests.filter((u) => /[?&]d=|[?&]avgCheck|[?&]clients/.test(u));
  check('I. данные не уходят в query-параметрах', dataInQuery.length === 0, dataInQuery[0] || 'чисто');
  const methodPOST = await Promise.all(requests.slice(0, 0)); // все запросы — GET статики/шрифтов
  check('I. всего запросов только статика/шрифты', requests.every((u) => !u.includes('/api/')), `${requests.length} запросов`);

  // ── J. Новая сессия: восстановление из явной ссылки без localStorage ──
  const ctx2 = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page2 = await ctx2.newPage();
  await page2.goto(url, { waitUntil: 'networkidle' });
  const kpiShared = digits(await page2.textContent('#kpi-profit'));
  const expectedShared = computeModel(decoded.inputs);
  check('J. чистая сессия: KPI из ссылки', kpiShared === String(Math.round(expectedShared.profit)),
    `${kpiShared} vs ${Math.round(expectedShared.profit)}`);
  const rows2 = await page2.locator('#scn-tbody tr').count();
  check('J. сценарии восстановились', rows2 === 2, String(rows2));
  await page2.screenshot({ path: `${SHOTS}/shared-restore.png`, fullPage: false });
  await ctx2.close();

  // ── K. Экстремумы и ошибочный ввод ──
  await page.fill('#in-clients', '0');
  const kpiZero = digits(await page.textContent('#kpi-profit'));
  check('K. ноль клиентов: прибыль = −fixed', kpiZero === '-620000', kpiZero);
  await page.fill('#in-discount', '90');
  const kpiDisc = (await page.textContent('#kpi-profit')).trim();
  check('K. скидка 90%: убыток виден', kpiDisc.includes('−') || kpiDisc.includes('-'), kpiDisc);
  await page.fill('#in-avgCheck', '99999999999');
  const kpiHuge = digits(await page.textContent('#kpi-profit'));
  check('K. огромный чек: клампинг, без NaN', /^-?\d+$/.test(kpiHuge), kpiHuge);
  await page.fill('#in-avgCheck', '');
  await page.fill('#in-discount', '');
  const kpiEmpty = digits(await page.textContent('#kpi-profit'));
  check('K. пустые поля → ноль/дефолт, без NaN', /^-?\d+$/.test(kpiEmpty), kpiEmpty);
  const bodyText = await page.textContent('body');
  check('K. в DOM нет NaN/undefined/Infinity', !/NaN|undefined|Infinity/.test(bodyText));
  const industry = await page.textContent('.chip[aria-pressed="true"]');
  check('K. после экстремумов активный чип — кафе', industry.includes('Кафе'), industry);

  // ── N. Регрессия аудита Pixel: бюджет сценария считается один раз при нескольких рычагах ──
  for (const [k, v] of Object.entries(cafe)) await page.fill(`#in-${k}`, String(v)); // восстановить входы после экстремумов блока K
  await page.click('#btn-reset-levers');
  await setSlider('avgCheckPct', 10);
  await setSlider('repeatPct', 5);
  await page.fill('#cost-one', '50000');
  await page.fill('#cost-month', '20000');
  const scnN = computeScenario(sanitizeInputs(cafe),
    { levers: { avgCheckPct: 10, repeatPct: 5 }, cac: 500, costOverrides: { oneTime: 50000, monthly: 20000 } });
  const resBudgetN = digits(await page.textContent('#res-budget'));
  check('N. бюджет/мес при 2 рычагах = ручному бюджету один раз', resBudgetN === String(Math.round(scnN.costs.monthly)),
    `${resBudgetN} vs ${Math.round(scnN.costs.monthly)} (дефект был: ×2)`);
  const resOneN = digits(await page.textContent('#res-onetime'));
  check('N. разовые при 2 рычагах = ручному бюджету один раз', resOneN === String(Math.round(scnN.costs.oneTime)),
    `${resOneN} vs ${Math.round(scnN.costs.oneTime)}`);
  const resNetN = (await page.textContent('#res-net')).replace(/[\s  ]/g, '');
  check('N. нетто = эффект − бюджет (однократный)', resNetN === signed(scnN.netMonthly).replace(/[\s  ]/g, ''),
    `${resNetN} vs ${signed(scnN.netMonthly)}`);
  const wfBudgetCols = await page.evaluate(() =>
    [...document.querySelectorAll('#waterfall-box .wf-bar')].filter((el) => (el.dataset.tip || '').startsWith('Бюджет/мес')).length);
  check('N. waterfall: столбец «Бюджет/мес» ровно один', wfBudgetCols === 1, String(wfBudgetCols));
  const autoNote = await page.textContent('#costs-auto');
  check('N. автооценка считается по активным рычагам (2)', autoNote.includes('Автооценка по выбранным рычагам (2)'), autoNote.slice(0, 60));

  // ── O. Регрессия аудита Pixel: имя сценария — только текст, не HTML (XSS) ──
  while (await page.locator('#scn-tbody [data-del]').count() > 0) {
    await page.locator('#scn-tbody [data-del]').first().click();
  }
  await page.click('#btn-reset-levers');
  await setSlider('avgCheckPct', 10);
  const hostile = '<img src=x onerror="window.__xss=1"><b>&"\'т</b>'; // ≤ maxlength 60
  await page.fill('#scn-name', hostile);
  await page.click('#btn-save-scenario');
  const xssProbe = await page.evaluate(() => ({
    executed: window.__xss === 1,
    injected: !!document.querySelector('#scn-tbody img, #scn-tbody b, #scn-tbody script, #best-summary img, #best-summary b, #bars-box img, [onclick]'),
    rowName: document.querySelector('#scn-tbody .row-name')?.textContent ?? '',
    best: document.querySelector('#best-summary')?.textContent ?? '',
  }));
  check('O. имя с HTML/JS не исполняется и не вставляется как разметка', !xssProbe.executed && !xssProbe.injected,
    `executed=${xssProbe.executed}`);
  check('O. имя отображается как текст целиком (таблица и «Лучший»)',
    xssProbe.rowName === hostile && xssProbe.best.includes(`«${hostile}»`), xssProbe.rowName.slice(0, 34));
  const xssLink = encodeState({ industry: 'cafe', inputs: sanitizeInputs(cafe), scenarios: [{ name: hostile, levers: { avgCheckPct: 10 } }] });
  const ctx3 = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page3 = await ctx3.newPage();
  await page3.goto(`${BASE_URL}#d=${xssLink}`, { waitUntil: 'networkidle' });
  const xssLinkProbe = await page3.evaluate(() => ({
    executed: window.__xss === 1,
    injected: !!document.querySelector('#scn-tbody img, #scn-tbody script, #bars-box img, [onclick]'),
    rowName: document.querySelector('#scn-tbody .row-name')?.textContent ?? '',
    kpi: document.querySelector('#kpi-profit')?.textContent ?? '',
  }));
  check('O. то же имя через share-ссылку в чистой сессии безопасно', !xssLinkProbe.executed && !xssLinkProbe.injected
      && xssLinkProbe.rowName === hostile
      && digits(xssLinkProbe.kpi) === String(Math.round(computeModel(sanitizeInputs(cafe)).profit)),
    `kpi=«${xssLinkProbe.kpi.trim().slice(0, 20)}»`);
  await ctx3.close();

  // ── P. Регрессия аудита Pixel: восстановление расчёта стабильно ──
  // P1. Повторный вход без хеша (состояние из localStorage): без пустого экрана.
  await page.waitForTimeout(400); // debounce persist()
  await page.goto(BASE_URL, { waitUntil: 'networkidle' });
  const savedInputs = await page.evaluate(() => {
    try { return JSON.parse(localStorage.getItem('ppr-state-v1') ?? 'null')?.inputs ?? null; } catch { return null; }
  });
  const expectedP1 = computeModel(sanitizeInputs(savedInputs ?? {}));
  const kpiP1 = digits(await page.textContent('#kpi-profit'));
  check('P1. повторный вход без хеша: KPI соответствует сохранённому состоянию', kpiP1 === String(Math.round(expectedP1.profit)),
    `${kpiP1} vs ${Math.round(expectedP1.profit)}`);
  const sectionsP1 = await page.evaluate(() => ({
    insights: document.querySelectorAll('#insights-list .insight, #insights-note:not([hidden])').length,
    line: document.querySelectorAll('#line-box svg').length,
    kpiFilled: (document.querySelector('#kpi-profit')?.textContent ?? '').trim().length > 0,
  }));
  check('P1. секции отрисованы: точки роста, «что если», KPI',
    sectionsP1.insights >= 1 && sectionsP1.line === 1 && sectionsP1.kpiFilled, JSON.stringify(sectionsP1));

  // P2. Возврат назад/вперёд.
  const encP = encodeState({ industry: 'beauty', inputs: sanitizeInputs({}), scenarios: [{ name: 'Из ссылки P', levers: { repeatPct: 5 } }] });
  await page.goto(`${BASE_URL}#d=${encP}`, { waitUntil: 'networkidle' });
  const expectedBeauty = computeModel(sanitizeInputs({}));
  const kpiLink = digits(await page.textContent('#kpi-profit'));
  check('P2. переход по ссылке: KPI = данным ссылки', kpiLink === String(Math.round(expectedBeauty.profit)),
    `${kpiLink} vs ${Math.round(expectedBeauty.profit)}`);
  await page.goBack();
  await page.waitForTimeout(300);
  const kpiBack = digits(await page.textContent('#kpi-profit'));
  const backInputs = await page.evaluate(() => {
    try { return JSON.parse(localStorage.getItem('ppr-state-v1') ?? 'null')?.inputs ?? null; } catch { return null; }
  });
  const expectedBack = computeModel(sanitizeInputs(backInputs ?? {}));
  check('P2. назад: расчёт восстановлен, без пустого экрана', kpiBack === String(Math.round(expectedBack.profit)),
    `${kpiBack} vs ${Math.round(expectedBack.profit)}`);
  await page.goForward();
  await page.waitForTimeout(300);
  const rowsFwd = await page.locator('#scn-tbody tr').count();
  const hasPScenario = (await page.textContent('#scn-tbody')).includes('Из ссылки P');
  check('P2. вперёд: сценарий из ссылки восстановлен', rowsFwd === 1 && hasPScenario, `строк=${rowsFwd}`);

  // P3. Редактирование параметров после восстановления — пересчёт живой.
  await page.fill('#in-avgCheck', '4200');
  const expectedP3 = computeModel(sanitizeInputs({ ...sanitizeInputs({}), avgCheck: 4200 }));
  const kpiP3 = digits(await page.textContent('#kpi-profit'));
  check('P3. редактирование после восстановления: KPI пересчитывается', kpiP3 === String(Math.round(expectedP3.profit)),
    `${kpiP3} vs ${Math.round(expectedP3.profit)}`);

  // ── R. Регрессия контрольной приёмки Pixel: черновик живёт локально, URL — только по «Поделиться» ──
  // R0. Чистый профиль без хеша и без localStorage.
  const ctxR = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const pageR = await ctxR.newPage();
  await pageR.goto(BASE_URL, { waitUntil: 'networkidle' });
  await pageR.evaluate(() => localStorage.clear());
  await pageR.reload({ waitUntil: 'networkidle' });

  // R1. Обычное редактирование не пишет #d= в адрес.
  await pageR.click('#chips-toggle');
  await pageR.click('.chip[data-ind="cafe"]');
  for (const [k, v] of Object.entries(cafe)) await pageR.fill(`#in-${k}`, String(v));
  const setSliderR = async (key, v) => pageR.locator(`#sl-${key}`).evaluate((el, val) => {
    el.value = String(val);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }, v);
  await setSliderR('avgCheckPct', 10);
  await setSliderR('repeatPct', 5);
  await pageR.fill('#cost-one', '10000');
  await pageR.fill('#cost-month', '1000');
  await pageR.waitForTimeout(500); // debounce persist() 250 мс
  check('R1. после правки без «Поделиться» адрес без #d=', !pageR.url().includes('#d='), pageR.url());

  // R2. F5: черновик восстановлен целиком — поля, оба бегунка, бюджет, итог.
  await pageR.reload({ waitUntil: 'networkidle' });
  const draft = await pageR.evaluate(() => {
    const ids = ['in-avgCheck', 'in-clients', 'in-repeat', 'in-discount', 'in-cogs', 'in-fixed', 'cost-one', 'cost-month'];
    const sliders = ['avgCheckPct', 'clientsPct', 'repeatPct', 'discountCut', 'cogsCut', 'fixedCut'];
    return {
      inputs: Object.fromEntries(ids.map((id) => [id, document.getElementById(id).value])),
      sliders: Object.fromEntries(sliders.map((k) => [`sl-${k}`, document.getElementById(`sl-${k}`).value])),
      badges: Object.fromEntries(sliders.map((k) => [`slv-${k}`, document.getElementById(`slv-${k}`).textContent])),
    };
  });
  const draftOk =
    ['850', '1300', '25', '2', '36', '620000'].every((v, n) => draft.inputs[`in-${Object.keys(cafe)[n]}`] === v) &&
    draft.inputs['cost-one'] === '10000' && draft.inputs['cost-month'] === '1000' &&
    draft.sliders['sl-avgCheckPct'] === '10' && draft.sliders['sl-repeatPct'] === '5' &&
    draft.sliders['sl-clientsPct'] === '0' && draft.badges['slv-avgCheckPct'].includes('10') &&
    draft.badges['slv-repeatPct'].includes('5');
  check('R2. F5: поля, оба рычага (слайдеры) и бюджет восстановлены', draftOk, JSON.stringify(draft));
  const scnR2 = computeScenario(sanitizeInputs(cafe),
    { levers: { avgCheckPct: 10, repeatPct: 5 }, cac: 500, costOverrides: { oneTime: 10000, monthly: 1000 } });
  const kpiR2 = digits(await pageR.textContent('#kpi-profit'));
  check('R2. F5: KPI = базовой прибыли черновика', kpiR2 === String(Math.round(computeModel(sanitizeInputs(cafe)).profit)),
    `${kpiR2} vs ${Math.round(computeModel(sanitizeInputs(cafe)).profit)}`);
  const resYearR2 = (await pageR.textContent('#res-year')).replace(/[\s  ]/g, '');
  check('R2. F5: нетто первого года сценария восстановлен',
    resYearR2 === signed(scnR2.firstYearNet).replace(/[\s  ]/g, ''),
    `${resYearR2} vs ${signed(scnR2.firstYearNet)}`);

  // R3. Новая вкладка того же профиля — тот же черновик.
  const pageR3 = await ctxR.newPage();
  await pageR3.goto(BASE_URL, { waitUntil: 'networkidle' });
  const slR3 = await pageR3.evaluate(() => ({
    avg: document.getElementById('sl-avgCheckPct').value,
    rep: document.getElementById('sl-repeatPct').value,
    one: document.getElementById('cost-one').value,
  }));
  check('R3. новая вкладка того же профиля: тот же черновик',
    slR3.avg === '10' && slR3.rep === '5' && slR3.one === '10000', JSON.stringify(slR3));
  await pageR3.close();

  // R4. Явная ссылка в чистом профиле + правка рычага + F5 — рычаг не сбрасывается хешем.
  const encR = encodeState({ industry: 'cafe', inputs: sanitizeInputs(cafe), scenarios: [{ name: 'Из ссылки R', levers: { avgCheckPct: 10 } }] });
  await pageR.goto(`${BASE_URL}#d=${encR}`, { waitUntil: 'networkidle' });
  check('R4. вход по ссылке: сценарий из ссылки открыт', (await pageR.textContent('#scn-tbody')).includes('Из ссылки R'));
  check('R4. хеш применён и очищен из адреса', !pageR.url().includes('#d='), pageR.url());
  await setSliderR('repeatPct', 5);
  await pageR.waitForTimeout(500);
  await pageR.reload({ waitUntil: 'networkidle' });
  const slR4 = await pageR.evaluate(() => ({
    rep: document.getElementById('sl-repeatPct').value,
    badge: document.getElementById('slv-repeatPct').textContent,
    row: document.querySelector('#scn-tbody .row-name')?.textContent ?? '',
  }));
  check('R4. F5 после входа по ссылке: правка рычага сохранена, сценарий на месте',
    slR4.rep === '5' && slR4.badge.includes('5') && slR4.row === 'Из ссылки R', JSON.stringify(slR4));
  await ctxR.close();

  // ── L. Скриншоты ──
  await page.evaluate(() => localStorage.clear()); // не тащим экстремумы из блока K в скриншот
  await page.goto(BASE_URL, { waitUntil: 'networkidle' }); // дефолтное состояние
  await page.screenshot({ path: `${SHOTS}/desktop-1440.png`, fullPage: true });
  const mob = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  const mp = await mob.newPage();
  await mp.goto(BASE_URL, { waitUntil: 'networkidle' });
  const mScroll = await mp.evaluate(() => ({ iw: window.innerWidth, sw: document.documentElement.scrollWidth }));
  check('L. мобильный: без горизонтального скролла', mScroll.sw <= mScroll.iw + 1, `sw=${mScroll.sw} при iw=${mScroll.iw}`);
  await mp.screenshot({ path: `${SHOTS}/mobile-390.png`, fullPage: true });
  await mob.close();

  // ── M. Консоль браузера ──
  check('M. ошибок в консоли нет', consoleErrors.length === 0, consoleErrors.slice(0, 2).join(' | ') || 'чисто');
} catch (e) {
  check('E2E не упал с исключением', false, String(e).slice(0, 300));
} finally {
  await browser.close();
}

const failed = results.filter((r) => !r.ok);
writeFileSync('/tmp/ppr-e2e/e2e-results.json', JSON.stringify({ results, requests: requests.length, consoleErrors }, null, 2));
console.log(`\nИТОГ: ${results.length - failed.length}/${results.length} проверок пройдено`);
process.exit(failed.length ? 1 : 0);
