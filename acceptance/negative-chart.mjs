/** Regression: a comparison chart must not turn negative net values into zero. */
import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const browser = await chromium.launch({ channel: 'chrome', headless: true });
try {
  const page = await browser.newPage();
  if (process.env.BASELINE_APP) {
    const source = await readFile(process.env.BASELINE_APP, 'utf8');
    await page.route('**/js/app.js', (route) => route.fulfill({ contentType: 'text/javascript', body: source }));
  }
  await page.goto('http://localhost:8177/', { waitUntil: 'networkidle' });
  const slider = page.locator('#sl-avgCheckPct');
  const setSlider = (value) => slider.evaluate((element, v) => {
    element.value = v;
    element.dispatchEvent(new Event('input', { bubbles: true }));
  }, value);
  await setSlider('10');
  await page.fill('#scn-name', 'Положительный');
  await page.click('#btn-save-scenario');
  assert.equal(await page.locator('#compare-bars-block').isVisible(), true, 'positive comparison chart visible');
  await page.click('#btn-reset-levers');
  await setSlider('1');
  await page.fill('#cost-one', '1000000');
  await page.fill('#cost-month', '100000');
  await page.fill('#scn-name', 'Убыточный');
  await page.click('#btn-save-scenario');
  const row = page.locator('#scn-tbody tr').filter({ hasText: 'Убыточный' });
  assert.match(await row.innerText(), /−/, 'negative value remains in table');
  assert.equal(await page.locator('#compare-bars-block').isHidden(), true, 'misleading comparison chart hidden');
  await row.locator('[data-del]').click();
  assert.equal(await page.locator('#compare-bars-block').isVisible(), true, 'positive comparison chart restored');
  console.log('PASS: отрицательное значение в таблице, график скрыт; после удаления сценария график восстановлен');
} finally {
  await browser.close();
}
