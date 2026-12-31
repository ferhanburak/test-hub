// A small stand-in for GitHub, so panel tests never touch the network and can
// show states that real projects are rarely in.
import { PROJECTS } from '../../ui/src/projects.js';

export const TOKEN = 'panel-test-token';
const HOUR = 60 * 60 * 1000;
export const hoursAgo = (hours) => new Date(Date.now() - hours * HOUR).toISOString();

let runId = 0;
export function run(conclusion = 'success', extra = {}) {
  runId += 1;
  const created = extra.created_at ?? hoursAgo(2);
  return {
    id: runId,
    status: conclusion ? 'completed' : 'in_progress',
    conclusion,
    event: 'push',
    head_branch: 'main',
    html_url: `https://github.com/run/${runId}`,
    created_at: created,
    run_started_at: created,
    updated_at: new Date(new Date(created).getTime() + 3 * 60_000).toISOString(),
    ...extra,
  };
}

export const card = (id, extra = {}) => ({ id, title: `Deneme testi ${id}`, priority: 'medium', env: 'unit', status: 'passed', ...extra });

export function issue(number, marker, extra = {}) {
  return {
    number,
    title: `Sorun ${number}`,
    body: `<!-- test-hub:${marker} -->\n`,
    state: 'open',
    html_url: `https://github.com/issue/${number}`,
    created_at: hoursAgo(5),
    labels: [{ name: 'test-hub' }],
    ...extra,
  };
}

const PREFIX = { celtikci: 'CLT-WEB', soundapp: 'SND-WEB', tracksnap: 'TRK-MOB', 'mulakat-kocu': 'MLK-MOB', 'optik-sinav-kocu': 'OPT-MOB' };

// Every connected project healthy; tests change what they need.
export function healthy() {
  const repos = {};
  for (const project of PROJECTS.filter((item) => PREFIX[item.key])) {
    const prefix = PREFIX[project.key];
    repos[project.repo] = {
      private: Boolean(project.private),
      cards: [
        card(`${prefix}-001`, { priority: 'critical', title: 'Giriş ekranı açılıyor' }),
        card(`${prefix}-002`, { priority: 'high', title: 'Çıkış yapınca oturum kapanıyor' }),
        card(`${prefix}-003`),
      ],
      runs: [run(), run('success', { created_at: hoursAgo(30) }), run('failure', { created_at: hoursAgo(50) })],
      issues: [],
      flaky: [],
      docs: ['TEST-REPORT.md', 'SRS.md'],
      workflows: ['test-hub.yml', 'test-hub-analyze.yml'],
      analyzeRuns: [run('success', { created_at: hoursAgo(700), event: 'workflow_dispatch' })],
      deviceRuns: [],
      denied: [],
    };
  }
  return { repos, live: { issues: [], runs: [run('success', { event: 'schedule' })] } };
}

export const repoOf = (key) => PROJECTS.find((project) => project.key === key).repo;

const cardText = ({ id, ...fields }) =>
  `---\nid: ${id}\n${Object.entries(fields).map(([name, value]) => `${name}: ${value}`).join('\n')}\n---\n\n## Amaç\n`;

const json = (body, status = 200, headers = {}) => ({
  status,
  headers: {
    'content-type': 'application/json',
    'access-control-allow-origin': '*',
    'access-control-expose-headers': 'X-RateLimit-Remaining, X-RateLimit-Reset, Retry-After',
    ...headers,
  },
  body: status === 204 ? '' : JSON.stringify(body),
});
export const failure = (status, headers) => json({ message: 'no' }, status, headers);
const text = (body) => ({ status: 200, headers: { 'content-type': 'text/plain', 'access-control-allow-origin': '*' }, body });

// Answers like api.github.com for `world`. `world.intercept(request)` may return
// an answer of its own, or 'abort' for a lost connection. Returns the calls made.
export async function serveGitHub(context, world) {
  const calls = [];
  const answer = (request) => {
    const url = new URL(request.url());
    const auth = request.headers().authorization ?? null;
    const known = auth === `Bearer ${TOKEN}`;
    const special = world.intercept?.({ url, method: request.method(), auth, body: request.postData() });
    if (special) return special;
    if (auth && !known) return failure(401);

    if (url.pathname === '/rate_limit') return json({ resources: { core: { limit: 5000, remaining: 4900 } } });
    if (url.pathname === '/user/repos') {
      return json(Object.keys(world.repos).map((name) => ({ full_name: name, private: false, pushed_at: hoursAgo(1) })));
    }
    const [, repos, owner, name, ...rest] = url.hostname.startsWith('raw.') ? ['', 'raw', ...url.pathname.slice(1).split('/')] : url.pathname.split('/');
    const path = rest.join('/');
    const full = `${owner}/${name}`;
    if (full === 'ferhanburak/test-hub') {
      return path === 'issues' ? json(world.live.issues) : json({ workflow_runs: world.live.runs });
    }
    const repo = world.repos[full];
    if (!repo || (repo.private && !known)) return failure(404);
    if (repos === 'raw' || path.startsWith('contents/tests/catalog/')) {
      const found = repo.cards.find((item) => path.endsWith(`${item.id}.md`));
      return found ? text(cardText(found)) : failure(404);
    }
    if (request.method() === 'POST') return path.endsWith('/dispatches') ? json(null, 204) : json({ id: 1 }, 201);
    const part = path.startsWith('actions') ? 'Actions' : path.startsWith('issues') ? 'Issues' : path.startsWith('contents') ? 'Contents' : null;
    if (repo.denied.includes(part)) return failure(403);
    if (path === '') return json({ default_branch: 'main', private: repo.private, html_url: `https://github.com/${full}` });
    if (path === 'contents/tests/catalog') return json(repo.cards.map(({ id }) => ({ type: 'file', name: `${id}.md`, path: `tests/catalog/${id}.md` })));
    if (path === 'contents/docs/analysis') return repo.docs.length ? json(repo.docs.map((file) => ({ name: file }))) : failure(404);
    if (path === 'issues') return json(url.searchParams.get('state') === 'all' ? repo.flaky : repo.issues);
    if (path === 'actions/workflows') {
      return json({ workflows: repo.workflows.map((item) => ({ path: `.github/workflows/${item.file ?? item}`, state: item.state ?? 'active' })) });
    }
    const workflow = path.match(/^actions\/workflows\/([\w-]+)\.yml\/runs$/)?.[1];
    const runs = { 'test-hub': repo.runs, 'test-hub-analyze': repo.analyzeRuns, 'test-hub-device': repo.deviceRuns }[workflow];
    return runs ? json({ workflow_runs: runs }) : failure(404);
  };
  await context.route(/^https:\/\/(api\.github\.com|raw\.githubusercontent\.com)\//, async (route) => {
    const request = route.request();
    if (request.method() === 'OPTIONS') {
      await route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*, authorization, content-type, x-github-api-version', 'access-control-allow-methods': 'GET, POST' } });
      return;
    }
    calls.push({ method: request.method(), url: request.url(), auth: request.headers().authorization ?? null, body: request.postData() });
    const result = await answer(request);
    if (result === 'abort') await route.abort('internetdisconnected');
    else await route.fulfill(result);
  });
  return calls;
}

export const signIn = (context) => context.addInitScript((token) => localStorage.setItem('test-hub-token', token), TOKEN);
