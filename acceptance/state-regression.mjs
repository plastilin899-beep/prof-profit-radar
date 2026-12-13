// Сравнение одного и того же пользовательского сценария с базой Pixel и текущим кодом.
import { chromium } from 'playwright-core';
import { execFileSync } from 'node:child_process';

const browser = await chromium.launch({ channel: 'chrome', headless: true });
async function run(baseline) {
  const context = await browser.newContext();
  if (baseline) await context.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== 'http://localhost:8177') return route.abort();
    const path = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
    try {
      const body = execFileSync('git', ['show', `31981e8:${path}`]);
      const type = path.endsWith('.js') ? 'text/javascript' : path.endsWith('.css') ? 'text/css' : 'text/html';
      await route.fulfill({ status: 200, contentType: type, body });
    } catch { await route.abort(); }
  });
  const page = await context.newPage();
  await page.goto('http://localhost:8177/', { waitUntil: 'load' });
  await page.fill('#in-avgCheck', '4000');
  for (const key of ['avgCheckPct', 'clientsPct']) await page.locator(`#sl-${key}`).evaluate((el) => {
    el.value = '10'; el.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await page.fill('#cost-one', '10000');
  await page.fill('#cost-month', '1000');
  await page.waitForTimeout(500);
  const noHash = !page.url().includes('#d=');
  await page.reload({ waitUntil: 'load' });
  const result = await page.evaluate(() => Object.fromEntries(['in-avgCheck', 'sl-avgCheckPct', 'sl-clientsPct', 'cost-one', 'cost-month'].map((id) => [id, document.getElementById(id).value])));
  const pass = noHash && JSON.stringify(Object.values(result)) === JSON.stringify(['4000', '10', '10', '10000', '1000']);
  console.log(`${baseline ? '31981e8' : 'WORKTREE'}: ${pass ? 'PASS' : 'FAIL'} ${JSON.stringify({ noHash, result })}`);
  await context.close();
  return pass;
}
try {
  const oldPass = await run(true);
  const newPass = await run(false);
  if (oldPass || !newPass) process.exitCode = 1;
} finally { await browser.close(); }
