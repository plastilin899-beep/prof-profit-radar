/** Pixel blockers: immediate navigation after editing and print input precision. */
import { chromium } from 'playwright-core';
import { readFile } from 'node:fs/promises';

const browser = await chromium.launch({ channel: 'chrome', headless: true });
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
if (process.env.BASELINE_APP) {
  const source = await readFile(process.env.BASELINE_APP, 'utf8');
  await context.route('**/js/app.js', (route) => route.fulfill({ contentType: 'text/javascript', body: source }));
}
const page = await context.newPage();
const failures = [];
function check(label, ok, detail) {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label}: ${detail}`);
  if (!ok) failures.push(label);
}
const url = 'http://localhost:8177/';
try {
  for (const [id, value, leave] of [
    ['in-avgCheck', '4321', false],
    ['sl-avgCheckPct', '10', false],
    ['cost-one', '12000', false],
    ['cost-month', '1300', true],
  ]) {
    await context.clearCookies();
    await page.goto(url, { waitUntil: 'load' });
    await page.evaluate(() => localStorage.clear());
    await page.reload({ waitUntil: 'load' });
    // Same browser task: dispatch the input and immediately navigate. No sleep or timer.
    await Promise.all([
      page.waitForNavigation({ waitUntil: 'load' }),
      page.evaluate(({ id, value, leave }) => {
        const el = document.getElementById(id);
        el.value = value;
        el.dispatchEvent(new Event('input', { bubbles: true }));
        if (leave) location.href = 'about:blank'; else location.reload();
      }, { id, value, leave }),
    ]);
    if (leave) await page.goto(url, { waitUntil: 'load' });
    const actual = await page.locator(`#${id}`).inputValue();
    check(`${leave ? 'leave' : 'immediate F5'} ${id}`, actual === value, `expected=${value} actual=${actual}`);
  }

  await page.fill('#in-avgCheck', '3500.5');
  await page.fill('#in-clients', '120.5');
  await page.fill('#in-repeat', '60.5');
  await page.fill('#in-fixed', '290000.5');
  await page.fill('#in-discount', '8.5');
  await page.fill('#in-cogs', '32.5');
  await page.locator('#sl-avgCheckPct').evaluate((el) => {
    el.value = '1';
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await page.fill('#cost-one', '1000000');
  await page.fill('#cost-month', '100000');
  await page.fill('#scn-name', 'Убыточный сценарий');
  await page.click('#btn-save-scenario');
  const rows = await page.locator('#print-inputs tr').allTextContents();
  for (const [label, expected] of [
    ['Средний чек', '3 500,5'], ['Новых клиентов', '120,5'],
    ['Повторные покупки', '60,5'], ['Средняя скидка', '8,5'],
    ['Переменные затраты', '32,5'], ['Постоянные расходы', '290 000,5'],
  ]) {
    const row = rows.find((s) => s.includes(label)) ?? '';
    check(`PDF ${label}`, row.includes(expected), `expected=${expected} row=${row}`);
  }
  const negative = await page.locator('#scn-tbody').innerText();
  check('negative scenario', negative.includes('−'), negative.replace(/\s+/g, ' '));
  if (process.env.PDF_OUTPUT) {
    await page.emulateMedia({ media: 'print' });
    await page.pdf({ path: process.env.PDF_OUTPUT, format: 'A4', printBackground: true });
    console.log(`PDF ${process.env.PDF_OUTPUT}`);
  }
} finally {
  await browser.close();
}
if (failures.length) process.exitCode = 1;
