// Screenshots and computed styles of the search bar on the Add New page, phone emulation.
import { chromium, devices } from 'playwright';
import fs from 'node:fs';

fs.mkdirSync('results', { recursive: true });
const report = {};
for (const [name, args, colorScheme] of [
  ['dark', [], 'dark'],
  ['light', [], 'light'],
  ['light-forced-dark', ['--blink-settings=forceDarkModeEnabled=true'], 'dark'],
  ['dark-forced-dark', ['--blink-settings=forceDarkModeEnabled=true'], 'dark'],
]) {
  const browser = await chromium.launch({ args });
  // For light-forced-dark the page must believe in a light system theme while the browser darkens it.
  const context = await browser.newContext({
    ...devices['Pixel 7'],
    colorScheme: name === 'light-forced-dark' ? 'light' : colorScheme,
  });
  const page = await context.newPage();
  await page.goto('http://localhost:8989/add/new', { waitUntil: 'networkidle' });
  const bar = page.locator('[class*="searchContainer"]').last();
  await bar.waitFor();
  for (const state of ['focused', 'blurred']) {
    await page.evaluate((s) => {
      const input = document.querySelector('input[name="seriesLookup"]');
      s === 'focused' ? input.focus() : input.blur();
    }, state);
    await page.waitForTimeout(500);
    await bar.screenshot({ path: `results/${name}-${state}.png` });
    report[`${name}-${state}`] = await bar.evaluate((el) =>
      [...el.children].map((c) => {
        const s = getComputedStyle(c);
        const r = c.getBoundingClientRect();
        return {
          cls: c.className, x: r.x, width: r.width, height: r.height,
          left: s.borderLeft, right: s.borderRight, top: s.borderTop, shadow: s.boxShadow,
        };
      })
    );
  }
  await browser.close();
}
fs.writeFileSync('results/styles.json', JSON.stringify(report, null, 1));
