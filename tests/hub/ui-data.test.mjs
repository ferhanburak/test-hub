import { describe, expect, test } from 'vitest';
import { createHash } from 'node:crypto';
import {
  addNote,
  attentionList,
  createClient,
  flakyHistory,
  listRepos,
  liveWatchProblem,
  loadDetails,
  loadLive,
  loadProject,
  parseCard,
  projectFromRepo,
  releaseReadiness,
  runTrend,
  startAnalysis,
  summarize,
} from '../../ui/src/lib/data.js';
import { ago, searchable } from '../../ui/src/lib/format.js';

const card = (id, extra = {}) => ({ id, title: `T ${id}`, priority: 'normal', status: 'passed', ...extra });
const issue = (id, labels = []) => ({ number: 1, body: `<!-- test-hub:${id} -->\n## ${id}`, labels: labels.map((name) => ({ name })) });

describe('format', () => {
  test('counts whole units that have passed', () => {
    const now = Date.parse('2026-12-31T12:00:00Z');
    const before = (minutes) => ago(new Date(now - minutes * 60_000).toISOString(), now);
    expect([0.9, 1.9, 59.9, 60, 47 * 60, 64 * 60, 40 * 24 * 60, 400 * 24 * 60].map(before)).toEqual([
      'az önce',
      '1 dakika önce',
      '59 dakika önce',
      '1 saat önce',
      '1 gün önce',
      '2 gün önce',
      '1 ay önce',
      '1 yıl önce',
    ]);
    expect(ago(null)).toBe('—');
  });

  test('search ignores Turkish letters and case', () => {
    expect(searchable('ÇIKIŞ İşlemi ığdır')).toBe('cikis islemi igdir');
    expect(searchable(undefined)).toBe('');
  });
});

describe('parseCard', () => {
  test('reads frontmatter with CRLF', () => {
    expect(parseCard('---\r\nid: TRK-MOB-001\r\ntitle: A: b\r\nstatus: passed\r\n---\r\nbody', 'x.md')).toEqual({
      id: 'TRK-MOB-001',
      title: 'A: b',
      status: 'passed',
      file: 'x.md',
    });
  });

  test('ignores files without an id', () => {
    expect(parseCard('# README')).toBeNull();
    expect(parseCard('---\ntitle: x\n---\n')).toBeNull();
  });
});

describe('summarize', () => {
  test('marks cards with an open issue as failed or flaky', () => {
    const summary = summarize({
      project: {},
      cards: [card('CLT-WEB-001', { priority: 'critical' }), card('CLT-WEB-002'), card('CLT-WEB-003', { status: '' })],
      issues: [issue('CLT-WEB-001'), issue('CLT-WEB-002', ['flaky']), issue('CLT-WEB-099')],
      runs: [{ event: 'push', conclusion: 'success' }],
    });

    expect(summary.rows.map((row) => [row.id, row.status])).toEqual([
      ['CLT-WEB-001', 'failed'],
      ['CLT-WEB-002', 'flaky'],
      ['CLT-WEB-003', 'not-written'],
    ]);
    expect(summary.counts).toEqual({ failed: 1, flaky: 1, 'not-written': 1 });
    expect(summary.criticalFailures.map((row) => row.id)).toEqual(['CLT-WEB-001']);
    expect(summary.orphanIssues).toHaveLength(1);
    expect(summary.health).toBe('failing');
  });

  test('uses the latest non-PR run and counts device cards', () => {
    const summary = summarize({
      project: { defaultBranch: 'main' },
      cards: [card('TRK-MOB-038', { env: 'e2e-device' }), card('TRK-MOB-039', { env: 'e2e-emulator' }), card('TRK-MOB-001', { env: 'unit' })],
      issues: [],
      runs: [
        { id: 4, event: 'workflow_dispatch', head_branch: 'try-something', conclusion: 'failure' },
        { id: 3, event: 'pull_request', conclusion: 'failure' },
        { id: 2, event: 'push', head_branch: 'main', conclusion: 'success' },
      ],
    });

    expect(summary.lastRun.id).toBe(2);
    expect(summary.recentRuns.map((run) => run.id)).toEqual([2]);
    expect(summary.deviceCards).toBe(2);
    expect(summary.rows.map((row) => [row.device, row.emulator])).toEqual([[false, false], [true, false], [true, true]]);
    expect(summary.health).toBe('passing');
  });

  test('warns on open non-critical issues and fails on a failed run', () => {
    const base = { project: {}, cards: [card('CLT-WEB-001')] };
    expect(summarize({ ...base, issues: [issue('CLT-WEB-001')], runs: [] }).health).toBe('warning');
    expect(summarize({ ...base, issues: [], runs: [{ event: 'push', conclusion: 'failure' }] }).health).toBe('failing');
    expect(summarize({ ...base, issues: [], runs: [] }).health).toBe('unknown');
  });

  test('judges by the last finished run while a new one is going or was cancelled', () => {
    const summary = summarize({
      project: {},
      cards: [card('CLT-WEB-001')],
      issues: [],
      runs: [
        { id: 3, event: 'push', status: 'in_progress', conclusion: null },
        { id: 2, event: 'push', status: 'completed', conclusion: 'cancelled' },
        { id: 1, event: 'push', status: 'completed', conclusion: 'success' },
      ],
    });
    expect([summary.running, summary.lastRun.id, summary.lastFinished.id, summary.health]).toEqual([true, 3, 1, 'passing']);
  });

  test('a run crash issue means broken, and is not a test without a card', () => {
    const summary = summarize({ project: {}, cards: [], issues: [{ number: 6, body: '<!-- test-hub:run-crash -->' }], runs: [{ event: 'push', conclusion: 'success' }] });
    expect(summary.health).toBe('failing');
    expect(summary.crashIssue.number).toBe(6);
    expect(summary.orphanIssues).toEqual([]);
  });

  test('cards that only run in CI count as passed once CI passed', () => {
    const cards = [card('MLK-MOB-002', { env: 'ci-supabase', status: 'skipped' }), card('MLK-MOB-003', { env: 'local', status: 'skipped' })];
    const statuses = (conclusion, issues = []) =>
      summarize({ project: {}, cards, issues, runs: [{ event: 'push', conclusion }] }).rows.map((row) => row.status);
    expect(statuses('success')).toEqual(['passed', 'skipped']);
    expect(statuses('failure')).toEqual(['skipped', 'skipped']);
    expect(statuses('success', [issue('MLK-MOB-002')])).toEqual(['failed', 'skipped']);
  });

  test('is never healthy while the token cannot read everything', () => {
    const base = { project: {}, cards: [card('CLT-WEB-001')], issues: [], runs: [{ event: 'push', conclusion: 'success' }] };
    expect(summarize({ ...base, denied: ['Issues'] }).health).toBe('partial');
  });
});

function fakeFetch(routes) {
  const calls = [];
  const impl = async (url, init) => {
    calls.push({ url, init });
    const body = routes[url];
    if (body === undefined) return { ok: false, status: 404 };
    return { ok: true, status: 200, json: async () => body, text: async () => body };
  };
  impl.calls = calls;
  return impl;
}

describe('runTrend', () => {
  const run = (conclusion, start, end, status = 'completed') => ({
    status,
    conclusion,
    run_started_at: start,
    updated_at: end,
  });

  test('gives the pass rate and average minutes of finished runs', () => {
    const trend = runTrend([
      run('success', '2026-12-01T10:00:00Z', '2026-12-01T10:04:00Z'),
      run('failure', '2026-12-01T11:00:00Z', '2026-12-01T11:06:00Z'),
      run('success', '2026-12-01T12:00:00Z', '2026-12-01T12:05:00Z'),
      run('success', '2026-12-01T13:00:00Z', '2026-12-01T13:05:00Z'),
      run(null, '2026-12-01T14:00:00Z', '2026-12-01T14:01:00Z', 'in_progress'),
      run('cancelled', '2026-12-01T15:00:00Z', '2026-12-01T15:01:00Z'),
    ]);

    expect(trend).toEqual({ count: 4, passRate: 75, avgMinutes: 5 });
  });

  test('is empty without finished runs', () => {
    expect(runTrend([])).toBeNull();
    expect(runTrend([run(null, null, null, 'queued')])).toBeNull();
  });
});

describe('flakyHistory', () => {
  const flaky = (id, created_at, state = 'closed') => ({ ...issue(id), created_at, state });

  test('ranks tests by flaky spells, then by the latest one', () => {
    const top = flakyHistory([
      flaky('SND-WEB-001', '2026-12-01T00:00:00Z'),
      flaky('SND-WEB-002', '2026-12-03T00:00:00Z', 'open'),
      flaky('SND-WEB-001', '2026-12-05T00:00:00Z'),
      flaky('SND-WEB-003', '2026-12-04T00:00:00Z'),
      { number: 9, body: 'no marker', created_at: '2026-12-06T00:00:00Z', state: 'open' },
    ]);

    expect(top).toEqual([
      { id: 'SND-WEB-001', times: 2, last: '2026-12-05T00:00:00Z', open: false },
      { id: 'SND-WEB-003', times: 1, last: '2026-12-04T00:00:00Z', open: false },
      { id: 'SND-WEB-002', times: 1, last: '2026-12-03T00:00:00Z', open: true },
    ]);
  });

  test('keeps only the top entries', () => {
    const issues = ['001', '002', '003'].map((n, i) => flaky(`SND-WEB-${n}`, `2026-12-0${i + 1}T00:00:00Z`));
    expect(flakyHistory(issues, 2).map((entry) => entry.id)).toEqual(['SND-WEB-003', 'SND-WEB-002']);
  });
});

describe('loadProject', () => {
  const project = {
    key: 'demo',
    repo: 'o/demo',
    catalog: { repo: 'o/demo', path: 'tests/catalog' },
  };
  const routes = {
    'https://api.github.com/repos/o/demo': { default_branch: 'main', private: false, html_url: 'https://github.com/o/demo' },
    'https://api.github.com/repos/o/demo/actions/workflows/test-hub.yml/runs?branch=main&per_page=50': {
      workflow_runs: [{ id: 9, event: 'push', conclusion: 'success' }],
    },
    'https://api.github.com/repos/o/demo/issues?state=open&labels=test-hub&per_page=100': [
      issue('MLK-MOB-002'),
      { number: 5, pull_request: {}, body: '' },
    ],
    'https://api.github.com/repos/o/demo/contents/tests/catalog?ref=main': [
      { type: 'file', name: 'MLK-MOB-001.md', path: 'tests/catalog/MLK-MOB-001.md' },
      { type: 'file', name: 'MLK-MOB-002.md', path: 'tests/catalog/MLK-MOB-002.md' },
      { type: 'file', name: 'README.txt', path: 'tests/catalog/README.txt' },
    ],
    'https://raw.githubusercontent.com/o/demo/main/tests/catalog/MLK-MOB-001.md': '---\nid: MLK-MOB-001\nstatus: passed\n---\n',
    'https://raw.githubusercontent.com/o/demo/main/tests/catalog/MLK-MOB-002.md': '---\nid: MLK-MOB-002\nstatus: passed\n---\n',
  };

  test('reads a public project without a token', async () => {
    const fetchImpl = fakeFetch(routes);
    const summary = await loadProject(createClient({ fetchImpl }), project);

    expect(summary.rows.map((row) => [row.id, row.status])).toEqual([
      ['MLK-MOB-001', 'passed'],
      ['MLK-MOB-002', 'failed'],
    ]);
    expect(summary.openIssues).toBe(1);
    expect(summary.lastRun.id).toBe(9);
    expect(fetchImpl.calls.every((call) => !call.init.headers.Authorization)).toBe(true);
  });

  test('asks for a token when a private repository is hidden', async () => {
    const summary = await loadProject(createClient({ fetchImpl: fakeFetch({}) }), project);
    expect(summary).toEqual({ project, needsToken: true, missing: false });
  });

  test('reads card files through the API with a token', async () => {
    const withToken = { ...routes };
    for (const name of ['MLK-MOB-001', 'MLK-MOB-002']) {
      withToken[`https://api.github.com/repos/o/demo/contents/tests/catalog/${name}.md?ref=main`] =
        routes[`https://raw.githubusercontent.com/o/demo/main/tests/catalog/${name}.md`];
    }
    const fetchImpl = fakeFetch(withToken);
    const summary = await loadProject(createClient({ token: 't', fetchImpl }), project);

    expect(summary.rows).toHaveLength(2);
    const fileCall = fetchImpl.calls.find((call) => call.url.includes('/contents/tests/catalog/MLK-MOB-001.md'));
    expect(fileCall.init.headers.Accept).toBe('application/vnd.github.raw');
    expect(fileCall.init.headers.Authorization).toBe('Bearer t');
  });

  test('asks nothing about a private project without a token', async () => {
    const fetchImpl = fakeFetch(routes);
    const summary = await loadProject(createClient({ fetchImpl }), { ...project, private: true });
    expect(summary.needsToken).toBe(true);
    expect(fetchImpl.calls).toEqual([]);
  });

  test('downloads a card once, and again only when its content changed', async () => {
    const text = '---\nid: MLK-MOB-001\nstatus: passed\n---\nTürkçe metin\n';
    const sha = createHash('sha1').update(`blob ${Buffer.byteLength(text)}\0${text}`).digest('hex');
    const listing = 'https://api.github.com/repos/o/demo/contents/tests/catalog?ref=main';
    const file = 'https://raw.githubusercontent.com/o/demo/main/tests/catalog/MLK-MOB-001.md';
    const entry = { type: 'file', name: 'MLK-MOB-001.md', path: 'tests/catalog/MLK-MOB-001.md', sha };
    const cardCache = new Map();
    const downloads = async (served, entries = [entry]) => {
      const fetchImpl = fakeFetch({ ...routes, [listing]: entries, [file]: served });
      const summary = await loadProject(createClient({ fetchImpl }), project, { cardCache });
      return [fetchImpl.calls.filter((call) => call.url === file).length, summary.rows[0]?.status];
    };

    expect(await downloads(text)).toEqual([1, 'passed']);
    expect(await downloads(text)).toEqual([0, 'passed']);
    // A changed card that is still served in its old version is shown but not kept.
    const changed = [{ ...entry, sha: 'f'.repeat(40) }];
    expect(await downloads(text, changed)).toEqual([1, 'passed']);
    expect(await downloads(text, changed)).toEqual([1, 'passed']);
    expect([...cardCache.keys()]).toEqual([sha]);
  });

  test('names a missing permission instead of failing the whole project', async () => {
    const fetchImpl = async (url, init) => (url.includes('/issues?') ? { ok: false, status: 403 } : fakeFetch(routes)(url, init));
    const summary = await loadProject(createClient({ token: 't', fetchImpl }), project);
    expect(summary.denied).toEqual(['Issues']);
    expect(summary.lastRun.id).toBe(9);
  });

  test('skips projects that are not connected yet', async () => {
    const summary = await loadProject(createClient({ fetchImpl: fakeFetch({}) }), { key: 'x', connected: false });
    expect(summary.notConnected).toBe(true);
  });
});

describe('createClient', () => {
  const answer = (status, headers = {}) => ({ ok: status < 400, status, headers: new Headers(headers), json: async () => ({ fine: true }) });
  const clientWith = (...answers) => {
    let calls = 0;
    const fetchImpl = async () => {
      const next = answers[Math.min(calls, answers.length - 1)];
      calls += 1;
      if (next instanceof Error) throw next;
      return next;
    };
    return { client: createClient({ token: 't', fetchImpl, retryDelay: 0 }), count: () => calls };
  };

  test('tries again once after a lost connection or a server error', async () => {
    for (const first of [new TypeError('Failed to fetch'), answer(502)]) {
      const { client, count } = clientWith(first, answer(200));
      expect(await client.json('/x')).toEqual({ fine: true });
      expect(count()).toBe(2);
    }
    const down = clientWith(new TypeError('Failed to fetch'));
    await expect(down.client.json('/x')).rejects.toMatchObject({ kind: 'network' });
    expect(down.count()).toBe(2);
  });

  test('never repeats a write', async () => {
    const { client, count } = clientWith(new TypeError('Failed to fetch'), answer(200));
    await expect(client.post('/x', {})).rejects.toMatchObject({ kind: 'network' });
    expect(count()).toBe(1);
  });

  test('tells the token, the limit and a missing permission apart', async () => {
    const kind = (response) => clientWith(response).client.json('/x').then(() => null, (error) => [error.kind, error.resetAt]);
    expect(await kind(answer(401))).toEqual(['auth', null]);
    expect(await kind(answer(403))).toEqual(['denied', null]);
    expect(await kind(answer(403, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '1800000000' }))).toEqual(['limit', 1_800_000_000_000]);
    expect((await kind(answer(429, { 'retry-after': '60' })))[0]).toBe('limit');
  });

  test('keeps the number of requests at once small', async () => {
    let active = 0;
    let most = 0;
    const fetchImpl = async () => {
      active += 1;
      most = Math.max(most, active);
      await new Promise((resolve) => setTimeout(resolve, 1));
      active -= 1;
      return answer(200);
    };
    const client = createClient({ fetchImpl });
    await Promise.all(Array.from({ length: 60 }, () => client.json('/x')));
    expect(most).toBe(12);
  });
});

describe('live sites', () => {
  const now = Date.parse('2026-12-31T12:00:00Z');
  const hub = 'https://api.github.com/repos/ferhanburak/test-hub';
  const checked = (created_at, conclusion = 'success') => ({ workflow_runs: [{ status: 'in_progress', conclusion: null }, { conclusion, created_at }] });

  test('joins the site list with the open live-down issues', async () => {
    const fetchImpl = fakeFetch({
      [`${hub}/issues?state=open&labels=live-down&per_page=50`]: [{ body: '<!-- test-hub:live:tracksnap-web -->', html_url: 'https://github.com/i/3', created_at: 'then' }],
      [`${hub}/actions/workflows/live-watch.yml/runs?per_page=5`]: checked('2026-12-31T11:00:00Z'),
    });
    const live = await loadLive(createClient({ fetchImpl }), [{ site: 'celtikci', url: 'a' }, { site: 'tracksnap-web', url: 'b' }]);
    expect(live.sites.map((item) => Boolean(item.down))).toEqual([false, true]);
    expect(live.lastCheck.created_at).toBe('2026-12-31T11:00:00Z');
    expect(liveWatchProblem(live, now)).toBeNull();
  });

  test('notices when the check stopped or never ran', () => {
    const lastCheck = { conclusion: 'success', created_at: '2026-12-30T10:00:00Z' };
    expect(liveWatchProblem({ lastCheck }, now)).toContain('bir gündür');
    expect(liveWatchProblem({ lastCheck: { ...lastCheck, conclusion: 'failure' } }, now)).toContain('tamamlanamadı');
    expect(liveWatchProblem({ lastCheck: null }, now)).toContain('hiç koşmamış');
  });

  test('attention lists what is broken first and stays empty when all is well', () => {
    const projects = [{ key: 'a', name: 'A', site: 'a-site' }, { key: 'b', name: 'B' }];
    const fine = summarize({ project: {}, cards: [card('CLT-WEB-001')], issues: [], runs: [{ event: 'push', conclusion: 'success' }] });
    const lastCheck = { conclusion: 'success', created_at: '2026-12-31T11:00:00Z' };
    const live = (down) => ({ sites: [{ site: 'a-site', down }], lastCheck });
    expect(attentionList({ projects, entries: { a: { data: fine }, b: { data: { needsToken: true } } }, live: live(null), now })).toEqual([]);

    const flaky = summarize({ project: {}, cards: [card('CLT-WEB-001')], issues: [issue('CLT-WEB-001', ['flaky'])], runs: [] });
    const broken = summarize({ project: {}, cards: [], issues: [], runs: [{ event: 'push', conclusion: 'failure', html_url: 'run' }] });
    const items = attentionList({ projects, entries: { a: { data: flaky }, b: { data: broken } }, live: live({ html_url: 'down' }), now });
    expect(items.map((item) => [item.tone, item.name, item.href])).toEqual([
      ['bad', 'A', 'down'],
      ['bad', 'B', 'run'],
      ['warn', 'A', '#/p/a'],
    ]);
  });
});

describe('releaseReadiness', () => {
  const now = new Date('2026-11-28T12:00:00');
  const row = (id, extra = {}) => ({ id, priority: 'normal', status: 'passed', device: false, ...extra });
  const ok = { event: 'push', status: 'completed', conclusion: 'success' };
  const releaseOf = (run, rows, extra = {}) => releaseReadiness({ lastRun: run, lastFinished: run, rows, ...extra }, now);

  test('is ready when the last run passed and nothing fails', () => {
    const result = releaseOf(ok, [row('A', { priority: 'critical' }), row('B', { device: true, last_run: '2026-11-27' })]);
    expect(result.verdict).toBe('ready');
    expect(result.blockers).toEqual([]);
    expect(result.passes).toContain('Cihaz testleri 1 gün önce koştu.');
  });

  test('blocks on a failed critical test or a failed last run', () => {
    const failedCritical = releaseOf(ok, [row('A', { priority: 'critical', status: 'failed' })]);
    expect(failedCritical.verdict).toBe('blocked');
    expect(failedCritical.blockers).toEqual(['Kalan kritik test: A.']);

    expect(releaseOf({ ...ok, conclusion: 'failure' }, []).blockers).toEqual(['Son ana dal koşusu: başarısız.']);
    expect(releaseOf(null, []).verdict).toBe('blocked');
    expect(releaseOf(ok, [], { crashIssue: { number: 6 } }).blockers).toEqual(['Test koşusu çöktü (#6).']);
  });

  test('warns while a newer run is going or a permission is missing', () => {
    const going = releaseOf(ok, [], { lastRun: { event: 'push', status: 'in_progress', conclusion: null } });
    expect(going.warnings).toEqual(['Yeni bir koşu sürüyor; bitince sonuç değişebilir.']);
    const hidden = releaseOf(null, [row('A', { priority: 'critical' })], { denied: ['Actions', 'Issues'] });
    expect(hidden).toEqual({ verdict: 'warnings', blockers: [], warnings: ["Token'da eksik okuma izni: Actions, Issues. Sonuç eksik olabilir."], passes: [] });
  });

  test('judges emulator tests by the weekly run, not by the card', () => {
    const rows = [row('E', { device: true, emulator: true })];
    const weekly = (created_at, conclusion = 'success') => releaseOf(ok, rows, { emulatorRun: { created_at, conclusion } });
    expect(weekly('2026-11-25T09:00:00Z').passes).toContain('Emülatör testleri 3 gün önce geçti.');
    expect(weekly('2026-11-10T09:00:00Z').warnings).toEqual(['Emülatör testleri en son 18 gün önce koştu.']);
    expect(weekly('2026-11-25T09:00:00Z', 'failure').warnings).toEqual(['Son emülatör koşusu başarısız.']);
    expect(releaseOf(ok, rows).warnings).toEqual(['Emülatör testleri hiç koşmadı.']);
  });

  test('shortens long lists of tests', () => {
    const rows = Array.from({ length: 7 }, (_, index) => row(`T${index + 1}`, { status: 'failed' }));
    expect(releaseOf(ok, rows).warnings).toEqual(['Kalan diğer test: T1, T2, T3, T4 ve 3 test daha.']);
  });

  test('warns on other failures, flaky, unwritten critical and stale device runs', () => {
    const result = releaseOf(ok, [
      row('A', { status: 'failed' }),
      row('B', { status: 'flaky' }),
      row('C', { priority: 'critical', status: 'not-written' }),
      row('D', { device: true, last_run: '2026-11-01' }),
      row('E', { priority: 'critical', status: 'skipped' }),
    ]);
    expect(result.verdict).toBe('warnings');
    expect(result.warnings).toEqual([
      'Yazılmamış kritik test: C.',
      'Atlanan kritik test: E.',
      'Kalan diğer test: A.',
      'Kararsız test: B.',
      'Cihaz testleri 27 gün önce koştu; release öncesi telefonda yeniden koştur.',
    ]);
  });

  test('warns when a device card has no run date', () => {
    expect(releaseOf(ok, [row('D', { device: true })]).warnings).toEqual(['Cihaz koşusunun tarihi kayıtlı değil: D.']);
  });
});

describe('addNote', () => {
  test('posts a comment on the issue with a panel footer', async () => {
    const calls = [];
    const fetchImpl = async (url, init) => {
      calls.push({ url, init });
      return { ok: true, status: 201, json: async () => ({ id: 1 }) };
    };
    await addNote(createClient({ token: 't', fetchImpl }), 'o/r', 7, '  Yarın bakacağım  ');

    expect(calls[0].url).toBe('https://api.github.com/repos/o/r/issues/7/comments');
    expect(calls[0].init.method).toBe('POST');
    expect(JSON.parse(calls[0].init.body)).toEqual({ body: 'Yarın bakacağım\n\n_test-hub panelinden_' });
  });

  test('needs a token and text, and explains missing write access', async () => {
    const fetchImpl = async () => ({ ok: false, status: 403 });
    await expect(addNote(createClient({ fetchImpl }), 'o/r', 7, 'x')).rejects.toThrow('token gerekli');
    await expect(addNote(createClient({ token: 't', fetchImpl }), 'o/r', 7, '  ')).rejects.toThrow('boş olamaz');
    await expect(addNote(createClient({ token: 't', fetchImpl }), 'o/r', 7, 'x')).rejects.toThrow('yazma izni yok');
  });
});

describe('analysis from the panel', () => {
  const recorder = (response = { ok: true, status: 204 }) => {
    const calls = [];
    const fetchImpl = async (url, init = {}) => {
      calls.push({ url, init });
      return typeof response === 'function' ? response(url) : response;
    };
    return { calls, fetchImpl };
  };

  test('starts the analyze workflow on the default branch', async () => {
    const { calls, fetchImpl } = recorder();
    await startAnalysis(createClient({ token: 't', fetchImpl }), { repo: 'o/r', defaultBranch: 'master' }, { focus: ' giriş ve ödeme ', maxCards: 80 });

    expect(calls[0].url).toBe('https://api.github.com/repos/o/r/actions/workflows/test-hub-analyze.yml/dispatches');
    expect(JSON.parse(calls[0].init.body)).toEqual({ ref: 'master', inputs: { focus: 'giriş ve ödeme', 'max-cards': '50' } });
  });

  test('refuses without a token or with unsafe focus text', async () => {
    const { fetchImpl } = recorder();
    await expect(startAnalysis(createClient({ fetchImpl }), { repo: 'o/r' })).rejects.toThrow('token gerekli');
    await expect(startAnalysis(createClient({ token: 't', fetchImpl }), { repo: 'o/r' }, { focus: 'x $(id)' })).rejects.toThrow('Odak');
  });

  test('lists the owner repositories', async () => {
    const { calls, fetchImpl } = recorder({
      ok: true,
      status: 200,
      json: async () => [{ full_name: 'o/a', private: true, pushed_at: '2026-11-28T00:00:00Z' }],
    });
    expect(await listRepos(createClient({ token: 't', fetchImpl }))).toEqual([{ fullName: 'o/a', private: true, pushedAt: '2026-11-28T00:00:00Z' }]);
    expect(calls[0].url).toContain('/user/repos?per_page=100&sort=updated&affiliation=owner');
    expect(await listRepos(createClient({ fetchImpl }))).toEqual([]);
  });

  test('builds a project from a repository with a unique key', () => {
    expect(projectFromRepo('o/My_App', ['my-app'])).toEqual({
      key: 'my-app-2',
      name: 'My_App',
      repo: 'o/My_App',
      line: '',
      catalog: { repo: 'o/My_App', path: 'tests/catalog' },
      added: true,
    });
    expect(() => projectFromRepo('not a repo')).toThrow('Invalid repository');
  });

  test('loadDetails reports documents, flaky history and workflows', async () => {
    const routes = {
      'https://api.github.com/repos/o/r/actions/workflows?per_page=100': {
        workflows: [
          { path: '.github/workflows/test-hub-analyze.yml', state: 'active' },
          { path: '.github/workflows/test-hub-device.yml', state: 'disabled_inactivity' },
          { path: '.github/workflows/quality.yml', state: 'disabled_manually' },
        ],
      },
      'https://api.github.com/repos/o/r/issues?state=all&labels=test-hub,flaky&per_page=100': [
        { ...issue('MLK-MOB-001'), state: 'closed', created_at: '2026-12-01T00:00:00Z' },
      ],
      'https://api.github.com/repos/o/r/actions/workflows/test-hub-analyze.yml/runs?per_page=1': {
        workflow_runs: [{ id: 4, status: 'completed', conclusion: 'success' }],
      },
      'https://api.github.com/repos/o/r/contents/docs/analysis?ref=main': [
        { name: 'SRS.md' },
        { name: 'TEST-REPORT.md' },
        { name: 'facts.json' },
      ],
    };
    const fetchImpl = async (url) =>
      routes[url] === undefined ? { ok: false, status: 404 } : { ok: true, status: 200, json: async () => routes[url] };
    const data = await loadDetails(createClient({ fetchImpl }), {
      project: { repo: 'o/r', defaultBranch: 'main', url: 'https://github.com/o/r' },
      rows: [{ id: 'MLK-MOB-001', title: 'Giriş' }],
    });

    expect(data.disabledWorkflows).toEqual(['test-hub-device.yml']);
    expect(data.flakyTop).toEqual([{ id: 'MLK-MOB-001', times: 1, last: '2026-12-01T00:00:00Z', open: false, title: 'Giriş' }]);
    expect(data.analysis.enabled).toBe(true);
    expect(data.analysis.lastRun.id).toBe(4);
    expect(data.analysis.docs).toEqual([
      { name: 'TEST-REPORT.md', url: 'https://github.com/o/r/blob/main/docs/analysis/TEST-REPORT.md' },
      { name: 'SRS.md', url: 'https://github.com/o/r/blob/main/docs/analysis/SRS.md' },
    ]);
  });
});
