// GitHub is the source of truth: cards come from the catalog, failures from
// open test-hub issues, and the overall state from the latest workflow run.
// Plain JavaScript without dependencies, so tests/hub can import it.

const API = 'https://api.github.com';
const RAW = 'https://raw.githubusercontent.com';
const ISSUE_MARKER_RE = /<!-- test-hub:([A-Z]+-[A-Z]+-\d{3}) -->/;
const RUN_CRASH_MARKER = '<!-- test-hub:run-crash -->';
const LIVE_MARKER_RE = /<!-- test-hub:live:([\w-]+) -->/;
// Cards such as `ci-supabase` are skipped on a computer without Docker and say so,
// but CI runs them, and a failure there opens an issue.
const CI_ENV_RE = /^ci-/;
const PHONE_ENV = 'e2e-device';
const EMULATOR_ENV = 'e2e-emulator';
// GitHub refuses more than 100 requests at once; the first load reads every card.
const MAX_PARALLEL = 12;
const DAY = 24 * 60 * 60 * 1000;

export const HUB_REPO = 'ferhanburak/test-hub';
export const TEST_WORKFLOW = 'test-hub.yml';
export const ANALYZE_WORKFLOW = 'test-hub-analyze.yml';
export const DEVICE_WORKFLOW = 'test-hub-device.yml';
export const ANALYSIS_DOCS = ['TEST-REPORT.md', 'functions.md', 'SRS.md', 'SDD.md', 'README.md'];

// kind: auth, limit, denied, network or server. Screens decide by kind, not by text.
export class GitHubError extends Error {
  constructor(message, status, kind = null, resetAt = null) {
    super(message);
    this.status = status;
    this.kind = kind;
    this.resetAt = resetAt;
  }
}

const clock = (ms) => new Date(ms).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });

function limitError(response) {
  const header = (name) => response.headers?.get?.(name) ?? null;
  const spent = header('x-ratelimit-remaining') === '0';
  const wait = header('retry-after');
  if (response.status !== 429 && !(response.status === 403 && (spent || wait))) return null;
  const reset = spent ? Number(header('x-ratelimit-reset')) * 1000 : Date.now() + Number(wait) * 1000;
  const resetAt = Number.isFinite(reset) && reset > 0 ? reset : null;
  return new GitHubError(
    resetAt ? `GitHub istek sınırı doldu. Saat ${clock(resetAt)} gibi yeniden açılır.` : 'GitHub istek sınırı doldu.',
    response.status,
    'limit',
    resetAt,
  );
}

function readError(response) {
  const { status } = response;
  if (status === 401) return new GitHubError('Token geçersiz ya da süresi dolmuş.', status, 'auth');
  const limited = limitError(response);
  if (limited) return limited;
  if (status === 403) return new GitHubError("Token'ın bu bilgiyi okuma izni yok.", status, 'denied');
  if (status >= 500) return new GitHubError(`GitHub şu an yanıt vermiyor (${status}).`, status, 'server');
  return new GitHubError(`GitHub beklenmeyen bir yanıt verdi (${status}).`, status);
}

function limiter(max) {
  let active = 0;
  const waiting = [];
  return async (task) => {
    if (active >= max) await new Promise((resolve) => waiting.push(resolve));
    else active += 1;
    try {
      return await task();
    } finally {
      // A waiting task takes over this slot, so the count stays the same.
      if (waiting.length) waiting.shift()();
      else active -= 1;
    }
  };
}

export function createClient({
  token,
  fetchImpl = (...args) => fetch(...args),
  retryDelay = 1_000,
  timeoutMs = 20_000,
} = {}) {
  const slot = limiter(MAX_PARALLEL);
  const headers = (accept) => ({
    Accept: accept,
    'X-GitHub-Api-Version': '2022-11-28',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  });
  const reach = async (work) => {
    try {
      return await work();
    } catch (error) {
      if (error instanceof GitHubError) throw error;
      throw new GitHubError("GitHub'a ulaşılamadı. İnternet bağlantını kontrol et.", 0, 'network');
    }
  };
  const readOnce = (url, accept) =>
    slot(() =>
      reach(async () => {
        const response = await fetchImpl(url, {
          headers: url.startsWith(API) ? headers(accept) : {},
          signal: AbortSignal.timeout(timeoutMs),
        });
        if (response.status === 404) return null;
        if (!response.ok) throw readError(response);
        return accept.endsWith('raw') || !url.startsWith(API) ? await response.text() : await response.json();
      }),
    );
  const read = async (url, accept = 'application/vnd.github+json') => {
    try {
      return await readOnce(url, accept);
    } catch (error) {
      if (error.kind !== 'network' && error.kind !== 'server') throw error;
      await new Promise((resolve) => setTimeout(resolve, retryDelay));
      return readOnce(url, accept);
    }
  };
  // Writes are never repeated: a lost answer does not mean a lost comment.
  const post = (path, body) =>
    reach(async () => {
      const response = await fetchImpl(`${API}${path}`, {
        method: 'POST',
        headers: { ...headers('application/vnd.github+json'), 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (response.ok) return response.status === 204 ? null : response.json().catch(() => null);
      const { status } = response;
      const limited = limitError(response);
      if (limited) throw limited;
      if (status === 403 || status === 404) throw new GitHubError("Token'ın bu repoda yazma izni yok.", status, 'denied');
      if (status === 422) throw new GitHubError('GitHub bu isteği kabul etmedi (422).', status);
      throw readError(response);
    });
  return {
    authenticated: Boolean(token),
    json: (path) => read(`${API}${path}`),
    post,
    // Raw file text: through the API with a token (private repos), else from raw.githubusercontent.com.
    file: (repo, ref, path) =>
      token
        ? read(`${API}/repos/${repo}/contents/${encodePath(path)}?ref=${encodeURIComponent(ref)}`, 'application/vnd.github.raw')
        : read(`${RAW}/${repo}/${encodeURIComponent(ref)}/${encodePath(path)}`),
  };
}

const encodePath = (path) => path.split('/').map(encodeURIComponent).join('/');

// Asks GitHub about the token itself. This request does not count towards the limit.
export async function checkToken(client) {
  const answer = await client.json('/rate_limit');
  const core = answer?.resources?.core ?? {};
  return { remaining: core.remaining ?? null, limit: core.limit ?? null };
}

export function parseCard(text, file = '') {
  const match = text.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!match) return null;
  const fields = {};
  for (const line of match[1].split(/\r?\n/)) {
    const pair = line.match(/^([\w-]+):\s*(.*)$/);
    if (pair) fields[pair[1]] = pair[2].trim();
  }
  return fields.id ? { ...fields, file } : null;
}

export function issueCardId(issue) {
  return issue.body?.match(ISSUE_MARKER_RE)?.[1] ?? null;
}

const labelNames = (issue) => (issue.labels ?? []).map((label) => label.name ?? label);

// Only what the screens use, so the copy kept in the browser stays small.
const slimIssue = (issue) => ({
  number: issue.number,
  title: issue.title ?? '',
  html_url: issue.html_url ?? '',
  created_at: issue.created_at ?? null,
  labels: labelNames(issue),
  cardId: issueCardId(issue),
  crash: Boolean(issue.body?.includes(RUN_CRASH_MARKER)),
});

const slimRun = (run) => ({
  id: run.id,
  status: run.status ?? null,
  conclusion: run.conclusion ?? null,
  event: run.event,
  html_url: run.html_url ?? '',
  created_at: run.created_at ?? null,
  run_started_at: run.run_started_at ?? null,
  updated_at: run.updated_at ?? null,
});

// Cancelled and skipped runs say nothing about the tests.
const CONCLUSIVE = new Set(['success', 'failure', 'timed_out', 'startup_failure']);
export const isConclusive = (run) => CONCLUSIVE.has(run?.conclusion);
export const isRunning = (run) => Boolean(run) && !run.conclusion && run.status !== 'completed';

const RUN_TREND_SIZE = 20;

// Pass rate and average duration of the finished main-branch runs.
export function runTrend(runs) {
  const finished = runs.filter((run) => run.status === 'completed' && isConclusive(run));
  if (!finished.length) return null;
  const passed = finished.filter((run) => run.conclusion === 'success').length;
  const minutes = finished
    .map((run) => (new Date(run.updated_at) - new Date(run.run_started_at ?? run.created_at)) / 60_000)
    .filter((value) => Number.isFinite(value) && value >= 0);
  const average = minutes.length ? minutes.reduce((sum, value) => sum + value, 0) / minutes.length : null;
  return {
    count: finished.length,
    passRate: Math.round((passed * 100) / finished.length),
    avgMinutes: average === null ? null : Math.round(average * 10) / 10,
  };
}

// Tests that turned flaky most often: one test-hub issue per flaky spell.
export function flakyHistory(issues, limit = 5) {
  const byId = new Map();
  for (const issue of issues) {
    const id = issueCardId(issue);
    if (!id) continue;
    const entry = byId.get(id) ?? { id, times: 0, last: null, open: false };
    entry.times += 1;
    if (!entry.last || issue.created_at > entry.last) entry.last = issue.created_at;
    if (issue.state === 'open') entry.open = true;
    byId.set(id, entry);
  }
  return [...byId.values()]
    .sort((a, b) => b.times - a.times || String(b.last).localeCompare(String(a.last)))
    .slice(0, limit);
}

// Combines cards, open issues and runs into what the screens show. `denied`
// names the token permissions that are missing: then nothing is called healthy.
export function summarize({ project, cards, issues, runs, deviceRuns = [], denied = [], unreadCards = 0 }) {
  const onMain = (run) => !project.defaultBranch || !run.head_branch || run.head_branch === project.defaultBranch;
  const mainRuns = runs.filter((run) => run.event !== 'pull_request' && onMain(run)).map(slimRun);
  const lastRun = mainRuns[0] ?? null;
  const lastFinished = mainRuns.find(isConclusive) ?? null;

  const openIssues = issues.map(slimIssue);
  const issueById = new Map();
  for (const issue of openIssues) {
    if (issue.cardId && !issueById.has(issue.cardId)) issueById.set(issue.cardId, issue);
  }
  const statusOf = (card, issue) => {
    if (issue) return issue.labels.includes('flaky') ? 'flaky' : 'failed';
    if (card.status === 'skipped' && CI_ENV_RE.test(card.env) && lastFinished?.conclusion === 'success') return 'passed';
    return card.status || 'not-written';
  };
  const rows = cards
    .map((card) => {
      const issue = issueById.get(card.id) ?? null;
      const emulator = card.env === EMULATOR_ENV;
      return { ...card, status: statusOf(card, issue), issue, device: emulator || card.env === PHONE_ENV, emulator };
    })
    .sort((a, b) => a.id.localeCompare(b.id));
  const counts = {};
  for (const row of rows) counts[row.status] = (counts[row.status] ?? 0) + 1;
  const criticalFailures = rows.filter((row) => row.priority === 'critical' && row.status === 'failed');
  const crashIssue = openIssues.find((issue) => issue.crash) ?? null;
  const known = new Set(cards.map((card) => card.id));
  const orphanIssues = openIssues.filter((issue) => !issue.crash && !known.has(issue.cardId));

  let health = 'unknown';
  if ((lastFinished && lastFinished.conclusion !== 'success') || criticalFailures.length || crashIssue) health = 'failing';
  else if (openIssues.length) health = 'warning';
  else if (denied.length) health = 'partial';
  else if (lastFinished) health = 'passing';
  const recentRuns = mainRuns.slice(0, RUN_TREND_SIZE);
  return {
    project,
    rows,
    counts,
    lastRun,
    lastFinished,
    running: isRunning(lastRun),
    recentRuns,
    trend: runTrend(recentRuns),
    openIssues: openIssues.length,
    criticalFailures,
    crashIssue,
    orphanIssues,
    emulatorRun: deviceRuns.map(slimRun).find(isConclusive) ?? null,
    deviceCards: rows.filter((row) => row.device).length,
    denied,
    unreadCards,
    health,
  };
}

// A missing permission hides one part of a project; anything else stops the load.
async function permitted(promise) {
  try {
    return { value: await promise, denied: false };
  } catch (error) {
    if (error.kind !== 'denied') throw error;
    return { value: null, denied: true };
  }
}

async function blobSha(text) {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) return null;
  const encoder = new TextEncoder();
  const body = encoder.encode(text);
  const head = encoder.encode(`blob ${body.length}\0`);
  const bytes = new Uint8Array(head.length + body.length);
  bytes.set(head);
  bytes.set(body, head.length);
  const digest = new Uint8Array(await subtle.digest('SHA-1', bytes));
  return [...digest].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

// Reads the catalog. A card is kept under the hash of its content, so a refresh
// only downloads cards that changed. The hash is checked before keeping one:
// raw.githubusercontent.com may serve an older copy for a few minutes.
async function loadCards(client, { repo, path, ref }, cardCache) {
  const listing = await client.json(`/repos/${repo}/contents/${encodePath(path)}?ref=${encodeURIComponent(ref)}`);
  const files = (Array.isArray(listing) ? listing : []).filter((entry) => entry.type === 'file' && entry.name.endsWith('.md'));
  let unread = 0;
  const cards = await Promise.all(
    files.map(async (entry) => {
      const kept = entry.sha ? cardCache.get(entry.sha) : undefined;
      if (kept !== undefined) return kept && { ...kept, file: entry.path };
      const text = await client.file(repo, ref, entry.path);
      if (text === null) {
        unread += 1;
        return null;
      }
      const card = parseCard(text, entry.path);
      if (entry.sha && (await blobSha(text)) === entry.sha) cardCache.set(entry.sha, card);
      return card;
    }),
  );
  return { cards: cards.filter(Boolean), unread };
}

export async function loadProject(client, project, { cardCache = new Map() } = {}) {
  if (project.connected === false) return { project, notConnected: true };
  if (project.private && !client.authenticated) return { project, needsToken: true, missing: false };
  const repo = await client.json(`/repos/${project.repo}`);
  if (!repo) return { project, needsToken: !client.authenticated, missing: client.authenticated };

  const branch = repo.default_branch;
  const catalogRef = async () =>
    project.catalog.repo === project.repo ? branch : ((await client.json(`/repos/${project.catalog.repo}`))?.default_branch ?? 'main');
  const [runs, issues, catalog] = await Promise.all([
    permitted(
      client.json(`/repos/${project.repo}/actions/workflows/${TEST_WORKFLOW}/runs?branch=${encodeURIComponent(branch)}&per_page=50`),
    ),
    permitted(client.json(`/repos/${project.repo}/issues?state=open&labels=test-hub&per_page=100`)),
    permitted(catalogRef().then((ref) => loadCards(client, { ...project.catalog, ref }, cardCache))),
  ]);
  const cards = catalog.value?.cards ?? [];
  const deviceRuns = cards.some((card) => card.env === EMULATOR_ENV)
    ? await permitted(client.json(`/repos/${project.repo}/actions/workflows/${DEVICE_WORKFLOW}/runs?per_page=5`))
    : null;

  return summarize({
    project: { ...project, defaultBranch: branch, private: repo.private, url: repo.html_url },
    cards,
    issues: (issues.value ?? []).filter((issue) => !issue.pull_request),
    runs: runs.value?.workflow_runs ?? [],
    deviceRuns: deviceRuns?.value?.workflow_runs ?? [],
    denied: [runs.denied && 'Actions', issues.denied && 'Issues', catalog.denied && 'Contents'].filter(Boolean),
    unreadCards: catalog.value?.unread ?? 0,
  });
}

// What only the project page shows, read when that page opens.
export async function loadDetails(client, { project, rows = [] }) {
  const base = `/repos/${project.repo}`;
  const [workflows, docs, flakyIssues] = await Promise.all([
    permitted(client.json(`${base}/actions/workflows?per_page=100`)),
    permitted(client.json(`${base}/contents/docs/analysis?ref=${encodeURIComponent(project.defaultBranch)}`)),
    permitted(client.json(`${base}/issues?state=all&labels=test-hub,flaky&per_page=100`)),
  ]);
  const hubWorkflows = (workflows.value?.workflows ?? [])
    .map((workflow) => ({ file: workflow.path.split('/').pop(), state: workflow.state }))
    .filter((workflow) => workflow.file.startsWith('test-hub') && workflow.state !== 'deleted');
  const analyze = hubWorkflows.find((workflow) => workflow.file === ANALYZE_WORKFLOW);
  const analyzeRuns = analyze ? await client.json(`${base}/actions/workflows/${ANALYZE_WORKFLOW}/runs?per_page=1`) : null;

  const docNames = new Set((Array.isArray(docs.value) ? docs.value : []).map((entry) => entry.name));
  const titles = new Map(rows.map((row) => [row.id, row.title]));
  return {
    flakyTop: flakyHistory((flakyIssues.value ?? []).filter((issue) => !issue.pull_request)).map((entry) => ({
      ...entry,
      title: titles.get(entry.id) ?? null,
    })),
    // GitHub switches scheduled workflows off after 60 days without a commit.
    disabledWorkflows: hubWorkflows.filter((workflow) => workflow.state !== 'active').map((workflow) => workflow.file),
    analysis: {
      enabled: Boolean(analyze),
      unknown: workflows.denied,
      lastRun: analyzeRuns?.workflow_runs?.[0] ? slimRun(analyzeRuns.workflow_runs[0]) : null,
      docs: ANALYSIS_DOCS.filter((name) => docNames.has(name)).map((name) => ({
        name,
        url: `${project.url}/blob/${project.defaultBranch}/docs/analysis/${name}`,
      })),
    },
  };
}

// The live-watch workflow of test-hub: one open issue per site that is down.
export async function loadLive(client, sites) {
  const [issues, runs] = await Promise.all([
    client.json(`/repos/${HUB_REPO}/issues?state=open&labels=live-down&per_page=50`),
    client.json(`/repos/${HUB_REPO}/actions/workflows/live-watch.yml/runs?per_page=5`),
  ]);
  const down = new Map();
  for (const issue of issues ?? []) {
    const site = issue.body?.match(LIVE_MARKER_RE)?.[1];
    if (site) down.set(site, { html_url: issue.html_url, created_at: issue.created_at });
  }
  const lastCheck = (runs?.workflow_runs ?? []).find(isConclusive);
  return {
    sites: sites.map(({ site, url }) => ({ site, url, down: down.get(site) ?? null })),
    lastCheck: lastCheck ? slimRun(lastCheck) : null,
  };
}

// GitHub starts hourly schedules late, often hours apart; a full day means it stopped.
export function liveWatchProblem(live, now = Date.now()) {
  if (!live?.lastCheck) return 'Canlı site kontrolü hiç koşmamış.';
  if (live.lastCheck.conclusion !== 'success') return 'Son canlı site kontrolü tamamlanamadı.';
  if (now - new Date(live.lastCheck.created_at).getTime() > DAY) return 'Canlı site kontrolü bir gündür koşmuyor.';
  return null;
}

// A note from the panel is a comment on the test's issue; GitHub stays the source.
export async function addNote(client, repo, issueNumber, text) {
  const body = text.trim();
  if (!client.authenticated) throw new GitHubError('Not yazmak için token gerekli.', 401, 'auth');
  if (!body) throw new GitHubError('Not boş olamaz.', 400);
  return client.post(`/repos/${repo}/issues/${issueNumber}/comments`, { body: `${body}\n\n_test-hub panelinden_` });
}

export const DEVICE_RUN_MAX_DAYS = 7;
// The emulator runs once a week; two days of slack for a late schedule.
export const EMULATOR_RUN_MAX_DAYS = 9;

const MAX_IDS = 4;
const ids = (rows) => {
  const shown = rows.slice(0, rows.length > MAX_IDS + 1 ? MAX_IDS : rows.length).map((row) => row.id).join(', ');
  return rows.length > MAX_IDS + 1 ? `${shown} ve ${rows.length - MAX_IDS} test daha` : shown;
};
const daysAgo = (days) => (days === 0 ? 'bugün' : `${days} gün önce`);
const RUN_RESULT = { failure: 'başarısız', timed_out: 'zaman aşımı', startup_failure: 'başlatılamadı' };

// Release readiness from what the panel already knows. Blockers stop a release,
// warnings need a look. Mirrors the design: a failing critical test stops it.
export function releaseReadiness(summary, now = new Date()) {
  const blockers = [];
  const warnings = [];
  const passes = [];
  const rows = summary.rows ?? [];
  const { lastRun, lastFinished, denied = [] } = summary;

  if (denied.length) warnings.push(`Token'da eksik okuma izni: ${denied.join(', ')}. Sonuç eksik olabilir.`);

  if (!lastFinished) {
    if (isRunning(lastRun)) warnings.push('İlk ana dal koşusu sürüyor.');
    else if (!denied.includes('Actions')) blockers.push('Ana dalda tamamlanmış test-hub koşusu yok.');
  } else if (lastFinished.conclusion === 'success') passes.push('Son ana dal koşusu başarılı.');
  else blockers.push(`Son ana dal koşusu: ${RUN_RESULT[lastFinished.conclusion] ?? lastFinished.conclusion}.`);
  if (lastFinished && isRunning(lastRun)) warnings.push('Yeni bir koşu sürüyor; bitince sonuç değişebilir.');
  if (summary.crashIssue) blockers.push(`Test koşusu çöktü (#${summary.crashIssue.number}).`);

  const critical = rows.filter((row) => row.priority === 'critical');
  const criticalFailed = critical.filter((row) => row.status === 'failed');
  if (criticalFailed.length) blockers.push(`Kalan kritik test: ${ids(criticalFailed)}.`);
  const criticalPassed = critical.filter((row) => row.status === 'passed').length;
  if (criticalPassed && !denied.includes('Issues')) {
    passes.push(criticalPassed === critical.length ? `${critical.length} kritik testin hepsi geçiyor.` : `${critical.length} kritik testten ${criticalPassed} tanesi geçiyor.`);
  }

  const criticalMissing = critical.filter((row) => row.status === 'not-written');
  if (criticalMissing.length) warnings.push(`Yazılmamış kritik test: ${ids(criticalMissing)}.`);
  const criticalSkipped = critical.filter((row) => row.status === 'skipped');
  if (criticalSkipped.length) warnings.push(`Atlanan kritik test: ${ids(criticalSkipped)}.`);

  const otherFailed = rows.filter((row) => row.priority !== 'critical' && row.status === 'failed');
  if (otherFailed.length) warnings.push(`Kalan diğer test: ${ids(otherFailed)}.`);
  const flaky = rows.filter((row) => row.status === 'flaky');
  if (flaky.length) warnings.push(`Kararsız test: ${ids(flaky)}.`);

  const phone = rows.filter((row) => row.device && !row.emulator);
  if (phone.length) {
    const time = (row) => new Date(`${row.last_run}T00:00:00`).getTime();
    const never = phone.filter((row) => !Number.isFinite(time(row)));
    const age = Math.floor((now - Math.min(...phone.map(time).filter(Number.isFinite))) / DAY);
    if (never.length) warnings.push(`Cihaz koşusunun tarihi kayıtlı değil: ${ids(never)}.`);
    else if (age > DEVICE_RUN_MAX_DAYS) warnings.push(`Cihaz testleri ${age} gün önce koştu; release öncesi telefonda yeniden koştur.`);
    else passes.push(`Cihaz testleri ${daysAgo(age)} koştu.`);
  }

  if (rows.some((row) => row.emulator) && !denied.includes('Actions')) {
    const run = summary.emulatorRun;
    const age = run ? Math.floor((now - new Date(run.created_at)) / DAY) : null;
    if (!run) warnings.push('Emülatör testleri hiç koşmadı.');
    else if (run.conclusion !== 'success') warnings.push('Son emülatör koşusu başarısız.');
    else if (age > EMULATOR_RUN_MAX_DAYS) warnings.push(`Emülatör testleri en son ${age} gün önce koştu.`);
    else passes.push(`Emülatör testleri ${daysAgo(age)} geçti.`);
  }

  const verdict = blockers.length ? 'blocked' : warnings.length ? 'warnings' : 'ready';
  return { verdict, blockers, warnings, passes };
}

// Everything that needs the owner now, worst first, for the top of the overview.
export function attentionList({ projects, entries, live, now = Date.now() }) {
  const items = [];
  const add = (tone, name, text, href) => items.push({ tone, name, text, href });
  const nameOf = (site) => projects.find((project) => project.site === site)?.name ?? site;

  for (const { site, down } of live?.sites ?? []) {
    if (down) add('bad', nameOf(site), 'Canlı site yanıt vermiyor', down.html_url);
  }
  for (const project of projects) {
    const data = entries[project.key]?.data;
    if (!data?.rows) continue;
    const page = `#/p/${project.key}`;
    const failed = data.rows.filter((row) => row.status === 'failed');
    const flaky = data.rows.filter((row) => row.status === 'flaky');
    if (data.crashIssue) add('bad', project.name, 'Test koşusu çöktü', data.crashIssue.html_url);
    else if (data.lastFinished && data.lastFinished.conclusion !== 'success' && !failed.length) {
      add('bad', project.name, 'Son koşu başarısız', data.lastFinished.html_url);
    }
    if (failed.length) add('bad', project.name, `Kalan test: ${ids(failed)}`, page);
    if (flaky.length) add('warn', project.name, `Kararsız test: ${ids(flaky)}`, page);
    if (data.orphanIssues.length) add('warn', project.name, `Kartı olmayan açık sorun: ${data.orphanIssues.length}`, page);
    if (data.emulatorRun && data.emulatorRun.conclusion !== 'success') {
      add('warn', project.name, 'Son emülatör koşusu başarısız', data.emulatorRun.html_url);
    }
    if (data.denied.length) add('warn', project.name, `Token'da eksik okuma izni: ${data.denied.join(', ')}`, '#/ayarlar');
  }
  const watch = live ? liveWatchProblem(live, now) : null;
  if (watch) add('warn', 'Canlı siteler', watch, `https://github.com/${HUB_REPO}/actions/workflows/live-watch.yml`);
  return items.sort((a, b) => (a.tone === b.tone ? 0 : a.tone === 'bad' ? -1 : 1));
}

// Starts the project's test-hub-analyze workflow. Needs a token with
// Actions: Read and write on that repository.
export async function startAnalysis(client, project, { focus = '', maxCards = 25 } = {}) {
  if (!client.authenticated) throw new GitHubError('Başlatmak için token gerekli.', 401, 'auth');
  const cleanFocus = focus.trim().slice(0, 160);
  if (/[`$"\\<>{}]/.test(cleanFocus)) throw new GitHubError('Odak metninde tırnak, $ ya da parantez olamaz.', 400);
  const cards = Math.max(1, Math.min(50, Number(maxCards) || 25));
  await client.post(
    `/repos/${project.repo}/actions/workflows/${ANALYZE_WORKFLOW}/dispatches`,
    { ref: project.defaultBranch ?? 'main', inputs: { focus: cleanFocus, 'max-cards': String(cards) } },
  );
}

// Repositories the token can read, newest first, for adding a project.
export async function listRepos(client) {
  if (!client.authenticated) return [];
  const repos = (await client.json('/user/repos?per_page=100&sort=updated&affiliation=owner')) ?? [];
  return repos.map((repo) => ({ fullName: repo.full_name, private: repo.private, pushedAt: repo.pushed_at }));
}

// A project added from the panel: cards in the repository's tests/catalog.
export function projectFromRepo(fullName, existingKeys = []) {
  if (!/^[\w.-]+\/[\w.-]+$/.test(fullName)) throw new Error(`Invalid repository: ${fullName}`);
  const base = fullName.split('/')[1].toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '') || 'proje';
  let key = base;
  for (let n = 2; existingKeys.includes(key); n += 1) key = `${base}-${n}`;
  return { key, name: fullName.split('/')[1], repo: fullName, line: '', catalog: { repo: fullName, path: 'tests/catalog' }, added: true };
}
