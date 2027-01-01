// Waits for Sonarr, then adds a root folder and a few series through the API.
const { BASE_URL, API_KEY } = process.env;

// TVDB ids and titles. run.mjs relies on three "Star Trek" matches and one "Firefly" match.
const SERIES = [
  [71470, 'Star Trek: The Next Generation'],
  [72073, 'Star Trek: Deep Space Nine'],
  [74550, 'Star Trek: Voyager'],
  [78874, 'Firefly'],
  [81189, 'Breaking Bad'],
  [360893, 'Chernobyl'],
];

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function api(path, body) {
  const response = await fetch(`${BASE_URL}/api/v3/${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { 'X-Api-Key': API_KEY, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });

  if (!response.ok) {
    throw new Error(`${path}: HTTP ${response.status} ${await response.text()}`);
  }

  return response.json();
}

async function retry(label, attempts, action) {
  for (let i = 1; ; i++) {
    try {
      return await action();
    } catch (error) {
      console.log(`${label}: attempt ${i} of ${attempts} failed: ${error.message}`);

      if (i >= attempts) {
        throw error;
      }

      await sleep(5000);
    }
  }
}

const status = await retry('status', 36, () => api('system/status'));
console.log(`Sonarr ${status.version}, authentication ${status.authentication}`);

const [profile] = await api('qualityprofile');
await retry('root folder', 3, () => api('rootfolder', { path: '/tv' }));

for (const [tvdbId, title] of SERIES) {
  await retry(`series ${title}`, 5, async () => {
    const [series] = await api(`series/lookup?term=tvdb:${tvdbId}`);

    if (series?.tvdbId !== tvdbId || series.title !== title) {
      throw new Error(`lookup of tvdb:${tvdbId} returned "${series?.title}"`);
    }

    await api('series', {
      ...series,
      qualityProfileId: profile.id,
      rootFolderPath: '/tv',
      monitored: false,
      seasonFolder: true,
      addOptions: { monitor: 'none', searchForMissingEpisodes: false, searchForCutoffUnmetEpisodes: false },
    });

    console.log(`added ${title}`);
  });
}

// Let the refresh tasks finish so the series list does not change during the test.
for (let i = 0; i < 60; i++) {
  const commands = await api('command');

  if (!commands.some((c) => c.status === 'queued' || c.status === 'started')) {
    break;
  }

  await sleep(3000);
}

console.log(`library holds ${(await api('series')).length} series`);
