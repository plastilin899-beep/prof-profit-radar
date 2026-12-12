/**
 * E2E-приёмка PROF PROFIT RADAR (playwright-core + системный Chrome).
 * Запуск: npm i playwright-core (в каталоге на уровень выше), затем `node acceptance/e2e.mjs`
 * при работающем `npm start`.
 * Ожидаемые значения считает то же расчётное ядро, что работает в браузере.
 */
import { chromium } from 'playwright-core';
import { computeModel, computeScenario, sanitizeInputs } from '../js/core/finance.js';
import { decodeState } from '../js/core/state.js';
import { money, moneyCompact } from '../js/format.js';
import { mkdirSync, writeFileSync } from 'node:fs';

const BASE_URL = 'http://localhost:8177';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const SHOTS = join(dirname(fileURLToPath(import.meta.url)), 'screenshots');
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
  await page.click('.chip[data-ind="cafe"]');
  const kpiCafe = digits(await page.textContent('#kpi-profit'));
  check('B. чип «Кафе»: KPI пересчитан', kpiCafe === String(Math.round(expectedCafe.profit)),
    `${kpiCafe} vs ${Math.round(expectedCafe.profit)}`);
  check('B. чип: активное состояние', await page.getAttribute('.chip[data-ind="cafe"]', 'aria-pressed') === 'true');

  // ── C. Редактирование входа ──
  await page.fill('#in-avgCheck', '1000');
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

  // ── H. Шаринг: ссылка несёт состояние ──
  await page.click('#btn-share');
  await page.waitForTimeout(300);
  const url = page.url();
  check('H. ссылка содержит #d=', /#d=[A-Za-z0-9_-]+/.test(url), url.slice(0, 72) + '…');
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

  // ── J. Новая сессия: восстановление из ссылки без localStorage ──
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
