// The existing series title must only show while the section has rows or loads.
import { chromium, devices, webkit } from 'playwright';

const { BASE_URL, ENGINE } = process.env;
const engine = ENGINE === 'webkit' ? webkit : chromium;
const device = ENGINE === 'webkit' ? devices['iPhone 13'] : devices['Pixel 7'];
const TITLE = "Existing Series";
const browser = await engine.launch();
const page = await (await browser.newContext({ ...device, locale: 'en-US' })).newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
let failed = false;

// the first term matches nothing; the second is taken from the seeded library
await page.goto(`${BASE_URL}/`);
const series = await page.evaluate(async () => {
  const response = await fetch('/api/v3/series', { headers: { 'X-Api-Key': window.Sonarr.apiKey } });
  return response.json();
});

for (const [term, expected] of [['qzxvw', 0], [series[0].title.slice(0, 5), 1]]) {
  await page.goto(`${BASE_URL}/`);
  const box = page.locator('input[name="seriesSearch"]');
  await box.tap();
  await box.pressSequentially(term, { delay: 80 });
  await page.waitForTimeout(3000);
  const rows = await page.locator('[role="option"]').count();
  const titles = await page.getByText(TITLE, { exact: true }).count();
  console.log(`${ENGINE} "${term}": ${rows} rows, ${titles} title(s) "${TITLE}", expected ${expected}`);
  failed ||= titles !== expected || rows < 1 + expected;
}

await page.locator('[role="option"]').last().tap();
await page.waitForTimeout(2000);
const text = await page.locator('#root').innerText();
console.log(`${ENGINE} after tap: ${page.url().replace(BASE_URL, '')}, page errors ${errors.length}`);
failed ||= errors.length > 0 || text.trim() === '';
await browser.close();
process.exit(failed ? 1 : 0);
