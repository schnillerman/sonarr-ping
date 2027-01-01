// Measures what happens when a suggestion of the header series search is chosen.
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium, devices, webkit } from 'playwright';
import { SourceMapConsumer } from 'source-map';

const {
  BASE_URL,
  UI_DIR,
  UI_LABEL = 'unknown',
  OUT_DIR = 'results',
  ATTEMPTS = '10',
  GITHUB_STEP_SUMMARY,
  ENGINE,
} = process.env;

const attemptsPerScenario = Number(ATTEMPTS) || 10;

const ENGINES = [
  { name: 'chromium', type: chromium, device: devices['Pixel 7'] },
  { name: 'webkit', type: webkit, device: devices['iPhone 13'] },
];

// Search terms and the number of library series each one matches (see seed.mjs).
const SEVERAL = { term: 'star trek', existing: 3 };
const ONE = { term: 'firefly', existing: 1 };
const NONE = { term: 'qzxvw', existing: 0 };
const EXISTING_ROW = 'Star Trek: Voyager';
// Search that precedes the measured one in the "second search" scenarios. It must not
// match a series: it only has to succeed.
const FIRST_TERM = 'wkzzq';

function buildScenarios() {
  const scenarios = [];
  const add = (id, { term, existing }, options) =>
    scenarios.push({ id: `${id} [${term}]`, term, existing, target: 'addNew', input: 'tap', timing: 'settled', ...options });

  for (const query of [ONE, SEVERAL, NONE]) {
    add('tap, immediately', query, { timing: 'immediate' });
    add('tap, settled', query, {});
    add('tap, second search without reload', query, { second: true });
  }

  add('existing series: tap, settled', SEVERAL, { target: 'series' });
  // Enter without a highlighted row opens the first library match.
  add('control: Enter, settled', SEVERAL, { input: 'enter', target: 'series' });
  add('control: Enter, settled', NONE, { input: 'enter' });
  add('control: Tab, settled', NONE, { input: 'tab' });

  return scenarios;
}

// Records the order of input events and the dropdown state at each of them.
function recordEvents() {
  window.__events = [];

  const types = ['touchstart', 'touchmove', 'touchend', 'touchcancel', 'mousedown', 'mouseup', 'click', 'focusout'];

  for (const type of types) {
    document.addEventListener(
      type,
      (event) => {
        const row = event.target.closest?.('[role="option"]');
        const rows = [...document.querySelectorAll('li[data-section-index]')];

        window.__events.push({
          type,
          ms: Math.round(performance.now()),
          section: row?.getAttribute('data-section-index') ?? null,
          index: row?.getAttribute('data-suggestion-index') ?? null,
          row: row?.textContent.trim().slice(0, 80) ?? null,
          // react-autosuggest marks rows with a section index, the floating-ui list uses groups.
          sections:
            new Set(rows.map((r) => r.getAttribute('data-section-index'))).size ||
            document.querySelectorAll('[role="listbox"] [role="group"]').length,
        });
      },
      { capture: true, passive: true }
    );
  }
}

const consumers = new Map();

// Translates minified stack frames with the source maps of the build under test.
async function mapStack(stack = '') {
  const frames = [];

  for (const line of stack.split('\n').slice(0, 25)) {
    const match = line.match(/\/([^/?\s():]+\.js)(?:\?[^:\s]*)?:(\d+):(\d+)/);

    if (!match) {
      frames.push(line.trim());
      continue;
    }

    const [, file, row, column] = match;

    try {
      if (!consumers.has(file)) {
        const map = JSON.parse(readFileSync(join(UI_DIR, `${file}.map`), 'utf8'));
        consumers.set(file, await new SourceMapConsumer(map));
      }

      const position = consumers.get(file).originalPositionFor({ line: Number(row), column: Number(column) - 1 });

      frames.push(
        position.source
          ? `at ${position.name ?? '?'} (${position.source.replace(/^webpack:\/\/[^/]*\//, '')}:${position.line})`
          : line.trim()
      );
    } catch {
      frames.push(line.trim());
    }
  }

  return frames.join('\n');
}

async function typeTerm(page, input, term) {
  const box = page.locator('input[name="seriesSearch"]');

  if (input === 'tap') {
    await box.tap();
  } else {
    await box.click();
  }

  if (await box.inputValue()) {
    await box.fill('');
  }

  await box.pressSequentially(term, { delay: 80 });
}

// Visible text of the row to choose. It is the same for every implementation of the dropdown.
function rowText(scenario, term) {
  return scenario.target === 'series' ? EXISTING_ROW : `Search for ${term}`;
}

// Scrolls the row into the visible part of the dropdown and returns a point on it.
// One evaluate call, so the dropdown cannot change between measuring and checking.
async function aim(row) {
  await row.waitFor({ timeout: 5000 });

  const point = await row.evaluate((element) => {
    element.scrollIntoView({ block: 'nearest', inline: 'nearest' });

    const box = element.getBoundingClientRect();
    const x = Math.round(box.x + Math.min(box.width / 2, 60));
    const y = Math.round(box.y + box.height / 2);
    const hit = document.elementFromPoint(x, y);

    return { x, y, inside: box.height > 0 && !!hit && element.contains(hit) };
  });

  if (!point.inside) {
    throw new Error(`point ${point.x},${point.y} is not inside the suggestion row`);
  }

  return point;
}

async function choose(page, scenario, term, attempt) {
  await typeTerm(page, scenario.input, term);

  let delay = 0;

  if (scenario.timing === 'settled') {
    delay = 1200;
  } else if (scenario.timing === 'swept') {
    delay = 150 + (attempt % 10) * 33;
  }

  await page.waitForTimeout(delay);

  if (scenario.input === 'enter' || scenario.input === 'tab') {
    await page.keyboard.press(scenario.input === 'enter' ? 'Enter' : 'Tab');
    return { delay };
  }

  const { x, y } = await aim(page.locator('[role="option"]').filter({ hasText: rowText(scenario, term) }).first());

  // A settled dropdown shows every library match plus the "Search for" row.
  if (scenario.timing === 'settled' && scenario.existing !== undefined) {
    const rows = await page.locator('[role="option"]').count();

    if (rows !== scenario.existing + 1) {
      throw new Error(`dropdown has ${rows} rows, expected ${scenario.existing + 1}`);
    }
  }

  if (scenario.input === 'click') {
    await page.mouse.click(x, y);
  } else {
    await page.touchscreen.tap(x, y);
  }

  return { delay, x, y };
}

function classify(scenario, term, before, state, lookups) {
  if (state.blank) {
    return 'blank';
  }

  if (state.url === before) {
    return 'noNavigation';
  }

  const url = new URL(state.url);
  const isSeries = url.pathname.startsWith('/series/');

  if (scenario.target === 'series') {
    return isSeries ? 'ok' : 'wrongTarget';
  }

  if (url.pathname !== '/add/new' || url.searchParams.get('term') !== term) {
    return 'wrongTarget';
  }

  // The address is right: did the page render and start the search?
  return state.lookupValue === term && lookups.includes(term) ? 'ok' : 'notSearched';
}

async function collectErrors(sink) {
  return {
    pageErrors: await Promise.all(sink.pageErrors.map(async (e) => ({ message: e.message, stack: await mapStack(e.stack) }))),
    consoleErrors: await Promise.all(sink.consoleErrors.map((message) => mapStack(message))),
  };
}

// The row can move between aim() and the input. Such an attempt did not test the row.
function missedRow(scenario, events) {
  if (scenario.input === 'enter' || scenario.input === 'tab') {
    return false;
  }

  const type = scenario.input === 'tap' ? 'touchstart' : 'mousedown';
  const down = events.findLast((event) => event.type === type);

  return !down?.row?.includes(rowText(scenario, scenario.term));
}

async function runFirstSearch(page, scenario, attempt) {
  try {
    await choose(page, { ...scenario, existing: undefined }, FIRST_TERM, attempt);
    await page.waitForURL((url) => url.pathname === '/add/new' && url.searchParams.get('term') === FIRST_TERM, {
      timeout: 5000,
    });
    await page.waitForTimeout(1000);
    await page.locator('input[name="seriesSearch"]').waitFor({ timeout: 2000 });
  } catch (error) {
    throw Object.assign(new Error(`first search failed: ${error.message.split('\n')[0]}`), { firstSearch: true });
  }
}

async function runAttempt(page, scenario, attempt, sink) {
  const seriesLoaded = page.waitForResponse((r) => /\/api\/v3\/series(\?|$)/.test(r.url()), { timeout: 30000 });
  seriesLoaded.catch(() => {});

  await page.goto(`${BASE_URL}/`);
  await seriesLoaded;
  await page.locator('input[name="seriesSearch"]').waitFor({ timeout: 30000 });
  await page.waitForTimeout(500);

  if (scenario.second) {
    await runFirstSearch(page, scenario, attempt);
  }

  sink.pageErrors.length = 0;
  sink.consoleErrors.length = 0;
  sink.lookups.length = 0;
  await page.evaluate(() => (window.__events = []));

  const before = page.url();
  const action = await choose(page, scenario, scenario.term, attempt);

  await page
    .waitForFunction((url) => location.href !== url || !document.getElementById('root')?.childElementCount, before, {
      timeout: 3000,
    })
    .catch(() => {});
  await page.waitForTimeout(1200);

  const state = await page.evaluate(() => {
    const root = document.getElementById('root');

    return {
      url: location.href,
      blank: !root || root.childElementCount === 0 || root.innerText.trim() === '',
      lookupValue: document.querySelector('input[name="seriesLookup"]')?.value ?? null,
      events: window.__events ?? [],
    };
  });

  let outcome = classify(scenario, scenario.term, before, state, sink.lookups);
  let message;

  if ((outcome === 'wrongTarget' || outcome === 'noNavigation') && missedRow(scenario, state.events)) {
    outcome = 'harness';
    message = 'the input did not land on the suggestion row';
  }

  return {
    attempt,
    outcome,
    message,
    url: state.url.replace(BASE_URL, ''),
    blank: state.blank,
    ...action,
    events: state.events,
    ...(await collectErrors(sink)),
  };
}

async function runScenario(browser, engine, scenario, slug) {
  const context = await browser.newContext({ ...engine.device, locale: 'en-US' });
  await context.addInitScript(recordEvents);
  await context.tracing.start({ screenshots: true, snapshots: true });

  const page = await context.newPage();
  page.setDefaultTimeout(10000);

  const sink = { pageErrors: [], consoleErrors: [], lookups: [] };
  page.on('pageerror', (error) => sink.pageErrors.push(error));
  page.on('console', (message) => {
    if (message.type() === 'error') {
      sink.consoleErrors.push(message.text().slice(0, 2000));
    }
  });

  // Answer lookups locally so hundreds of attempts do not hit the metadata service.
  await page.route(/\/api\/v3\/series\/lookup\?/, async (route) => {
    sink.lookups.push(new URL(route.request().url()).searchParams.get('term'));
    await route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
  });

  const results = [];
  let saved = 0;

  for (let attempt = 0; attempt < attemptsPerScenario; attempt++) {
    await context.tracing.startChunk();
    let result;
    sink.pageErrors.length = 0;
    sink.consoleErrors.length = 0;

    try {
      result = await runAttempt(page, scenario, attempt, sink);
    } catch (error) {
      // A crash can also remove the dropdown before the script gets to it.
      const blank = await page
        .evaluate(() => document.getElementById('root')?.childElementCount === 0)
        .catch(() => false);

      result = {
        attempt,
        // A failed first search says nothing about the measured second one.
        outcome: blank && !error.firstSearch ? 'blank' : 'harness',
        url: page.url().replace(BASE_URL, ''),
        message: error.message.split('\n')[0],
        ...(await collectErrors(sink)),
      };
    }

    const bad = result.outcome !== 'ok' || result.pageErrors.length > 0;
    const keep = bad && saved < 2;
    const name = `${slug}-${attempt}`;

    if (keep || attempt === 0) {
      await page.screenshot({ path: join(OUT_DIR, 'screenshots', `${name}-${result.outcome}.png`) }).catch(() => {});
    }

    await context.tracing.stopChunk(keep ? { path: join(OUT_DIR, 'traces', `${name}.zip`) } : {});
    saved += keep ? 1 : 0;
    results.push(result);
  }

  await context.close();

  return results;
}

const cell = (text) => String(text).replace(/\|/g, '\\|').replace(/[\r\n]+/g, ' ');

function report(text) {
  console.log(text);

  if (GITHUB_STEP_SUMMARY) {
    appendFileSync(GITHUB_STEP_SUMMARY, `${text}\n`);
  }
}

mkdirSync(join(OUT_DIR, 'screenshots'), { recursive: true });
mkdirSync(join(OUT_DIR, 'traces'), { recursive: true });

const all = [];
const stacks = new Map();

report(`## Header search suggestions: UI from \`${UI_LABEL}\``);

for (const engine of ENGINES.filter((e) => !ENGINE || e.name === ENGINE)) {
  const browser = await engine.type.launch();

  report(`\n### ${engine.name} ${browser.version()}\n`);
  report('| Scenario | Attempts | OK | Blank | Wrong target | Not searched | No navigation | With errors | Harness failure |');
  report('|---|--:|--:|--:|--:|--:|--:|--:|--:|');

  for (const [index, scenario] of buildScenarios().entries()) {
    const results = await runScenario(browser, engine, scenario, `${engine.name}-${index}`);
    const count = (outcome) => results.filter((r) => r.outcome === outcome).length;
    const withErrors = results.filter((r) => r.pageErrors.length || r.consoleErrors.length).length;

    report(
      `| ${cell(scenario.id)} | ${results.length} | ${count('ok')} | ${count('blank')} | ${count('wrongTarget')} | ` +
        `${count('notSearched')} | ${count('noNavigation')} | ${withErrors} | ${count('harness')} |`
    );

    for (const result of results) {
      const errors = [
        ...result.pageErrors,
        ...result.consoleErrors.map((message) => ({ message, stack: '' })),
      ];

      if (result.outcome === 'harness') {
        errors.push({ message: `harness: ${result.message}`, stack: '' });
      }

      for (const error of errors) {
        const key = error.message.slice(0, 300);
        const entry = stacks.get(key) ?? { count: 0, scenario: `${engine.name}: ${scenario.id}`, stack: error.stack };
        entry.count++;
        entry.stack ||= error.stack;
        stacks.set(key, entry);
      }
    }

    all.push({ engine: engine.name, scenario, results });
    writeFileSync(join(OUT_DIR, 'results.json'), JSON.stringify(all, null, 1));
  }

  await browser.close();
}

report('\n### Distinct errors\n');

if (!stacks.size) {
  report('No page errors, console errors or harness failures.');
}

for (const [message, entry] of [...stacks].slice(0, 20)) {
  report(`**${entry.count}x** (first in ${entry.scenario})\n\n\`\`\`\n${message}\n${entry.stack.slice(0, 3000)}\n\`\`\`\n`);
}

const results = all.flatMap((s) => s.results);
const failed = results.filter((r) => r.outcome === 'harness').length;

// The job only fails when the measurement itself did not run.
if (!results.length || failed > results.length / 2) {
  report(`\nMeasurement invalid: ${failed} of ${results.length} attempts failed in the harness.`);
  process.exit(1);
}
