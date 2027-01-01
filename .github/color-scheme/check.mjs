// Does Dark Reader (with "Detect dark theme") follow the declared color scheme?
import { chromium, devices } from 'playwright';
import fs from 'node:fs';

const ext = process.env.DR_DIR;
const base = 'http://localhost:8989';
const api = async (method, body) => {
  const res = await fetch(`${base}/api/v3/config/ui`, {
    method, headers: { 'X-Api-Key': process.env.API_KEY, 'Content-Type': 'application/json' },
    body: body && JSON.stringify(body) });
  if (!res.ok) throw new Error(`${method} ${res.status}`);
  return res.json();
};
const report = [];
for (const [theme, phone] of [['auto', 'dark'], ['auto', 'light'], ['dark', 'light'], ['light', 'dark']]) {
  await api('PUT', { ...(await api('GET')), theme });
  const context = await chromium.launchPersistentContext('', {
    ...devices['Pixel 7'], channel: 'chromium', colorScheme: phone,
    args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`] });
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
  await new Promise((r) => setTimeout(r, 5000));
  const popup = await context.newPage();
  await popup.goto(`chrome-extension://${new URL(worker.url()).host}/ui/popup/index.html`);
  await popup.evaluate(() => chrome.runtime.sendMessage(
    { type: 'ui-bg-change-settings', data: { detectDarkTheme: true, enabled: true } }));
  await new Promise((r) => setTimeout(r, 2000));
  const control = await context.newPage();
  await control.goto('http://localhost:7879/');
  await control.waitForTimeout(3000);
  const active = await control.evaluate(() => document.querySelectorAll('style.darkreader').length);
  await control.close();
  await popup.close();
  const loads = [];
  for (let load = 1; load <= 6; load++) {
    const page = await context.newPage();
    await page.goto(`${base}/add/new`, { waitUntil: 'networkidle' });
    await page.waitForTimeout(4000);
    loads.push(await page.evaluate(() => ({
      dr: document.querySelectorAll('style.darkreader').length,
      meta: document.querySelector('meta[name="color-scheme"]')?.content,
      css: getComputedStyle(document.documentElement).colorScheme })));
    await page.close();
  }
  report.push({ theme, phone, controlStyles: active, loads });
  await context.close();
}
fs.mkdirSync('results', { recursive: true });
fs.writeFileSync('results/report.json', JSON.stringify(report));
console.log(JSON.stringify(report, null, 1));
