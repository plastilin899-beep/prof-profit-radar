import { chromium } from 'playwright-core';
import { writeFileSync } from 'node:fs';

const browser = await chromium.launch({ channel: 'chrome', headless: true });
try {
  for (const [name, width, height] of [['desktop', 1440, 1000], ['mobile', 390, 844]]) {
    const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1 });
    const page = await context.newPage();
    await page.goto('http://localhost:8177/', { waitUntil: 'networkidle' });
    const data = await page.evaluate(() => {
      const visible = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < innerHeight; };
      const kpi = document.querySelector('#kpi-profit');
      return { scrollWidth: document.documentElement.scrollWidth, viewport: innerWidth,
        kpiVisible: visible(kpi), demoVisible: [...document.querySelectorAll('#demo-badge, #kpi-sub')].some((el) => visible(el) && /демо|пример/i.test(el.textContent)),
        primaryVisible: [...document.querySelectorAll('.btn.primary')].filter(visible).length };
    });
    console.log(name, JSON.stringify(data));
    if (data.scrollWidth > width || !data.kpiVisible || !data.demoVisible || data.primaryVisible !== 1) process.exitCode = 1;
    await page.screenshot({ path: `acceptance/screenshots/redesign-${name}-${width}.png` });
    if (name === 'desktop') {
      await page.emulateMedia({ media: 'print' });
      writeFileSync('/private/tmp/ppr-local-acceptance.pdf', await page.pdf({ format: 'A4', printBackground: true }));
    }
    await context.close();
  }
} finally { await browser.close(); }
