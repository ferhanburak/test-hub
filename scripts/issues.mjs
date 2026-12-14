#!/usr/bin/env node
// Syncs test results to GitHub Issues: opens on failure, comments on repeat, closes on pass.
// Usage: node scripts/issues.mjs --project celtikci --results path --unit path
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { loadResults, readCards } from './lib/hub.mjs';

const BASE_LABEL = 'test-hub';
const FLAKY_LABEL = 'flaky';
// Failed tests are work to do in the project; flaky ones need a look first.
const NEEDS_FIX_LABEL = 'needs-fix';
// The test job failed without a failed test to explain it (setup, build or workflow error).
const RUN_CRASH_LABEL = 'run-crash';
const RUN_CRASH_MARKER = '<!-- test-hub:run-crash -->';
const LABEL_COLORS = { [FLAKY_LABEL]: 'fbca04', [NEEDS_FIX_LABEL]: 'd73a4a', [RUN_CRASH_LABEL]: 'b60205', 'live-down': 'b60205' };
// live-down is used by scripts/live-watch.mjs.
// Failed tests with these priorities are assigned to the owner, so GitHub sends
// a phone (GitHub Mobile) and e-mail notification.
const ASSIGNED_PRIORITIES = new Set(['critical', 'high']);
const MAX_ERROR_LENGTH = 3000;
const SECRET_RE = /gh[pousr]_[A-Za-z0-9]{20,}|github_pat_\w{20,}|sk-[A-Za-z0-9_-]{20,}|eyJ[A-Za-z0-9_-]{20,}/g;

const marker = (id) => `<!-- test-hub:${id} -->`;

export function sanitizeError(text) {
  return String(text)
    .replace(/\x1b\[[0-9;]*m/g, '')
    .replace(SECRET_RE, '[redacted]')
    .replace(/```/g, "'''")
    .replace(/@(?=[\w-])/g, '@​')
    .slice(0, MAX_ERROR_LENGTH);
}

function errorBlock(result) {
  const message = result.errors.length ? sanitizeError(result.errors[0]) : 'Hata mesajı yok.';
  return `\`\`\`text\n${message}\n\`\`\``;
}

function issueBody({ id, card, result, runUrl }) {
  return [
    marker(id),
    `## ${id}: ${card?.title ?? 'Kartı olmayan test'}`,
    '',
    `- **Durum:** ${result.status}`,
    `- **Öncelik:** ${card?.priority ?? 'bilinmiyor'}`,
    `- **Koşu:** ${runUrl}`,
    '',
    '### Hata',
    errorBlock(result),
    '',
    'Ekran görüntüsü ve trace, koşunun artifact bölümündedir.',
  ].join('\n');
}

function labelsFor({ card, project, status }) {
  const labels = [BASE_LABEL, `project:${project}`];
  if (card?.line) labels.push(`line:${card.line}`);
  if (card?.priority) labels.push(`priority:${card.priority}`);
  if (status === 'flaky') labels.push(FLAKY_LABEL);
  if (status === 'failed') labels.push(NEEDS_FIX_LABEL);
  return labels;
}

export const shouldAssign = ({ card, status }) => status === 'failed' && ASSIGNED_PRIORITIES.has(card?.priority);

// An owner that cannot be assigned (e.g. an organization) must not block the issue.
export async function createIssue(api, issue, assignee) {
  if (!assignee) return api.createIssue(issue);
  try {
    return await api.createIssue({ ...issue, assignees: [assignee] });
  } catch (error) {
    if (error.status !== 422) throw error;
    return api.createIssue(issue);
  }
}

export const notedIn = async (api, issue, runUrl) =>
  issue.body?.includes(runUrl) ||
  (await api.listComments(issue.number)).some((comment) => comment.body?.includes(runUrl));

// Issues for failed critical and high tests are assigned to `assignee` (the
// repository owner in CI), so GitHub notifies them on the phone and by e-mail.
export async function syncIssues({ api, cards, results, project, runUrl, assignee }) {
  const cardsById = new Map(cards.map((card) => [card.id, card]));
  const openById = new Map();
  for (const issue of await api.listOpenIssues(BASE_LABEL)) {
    const id = issue.body?.match(/<!-- test-hub:([A-Z]+-[A-Z]+-\d{3}) -->/)?.[1];
    if (id && !openById.has(id)) openById.set(id, issue);
  }

  const summary = { opened: [], commented: [], closed: [] };
  const ensured = new Set();
  const ensureLabels = async (labels) => {
    for (const label of labels) {
      if (ensured.has(label)) continue;
      await api.ensureLabel(label);
      ensured.add(label);
    }
  };

  for (const [id, result] of results) {
    const card = cardsById.get(id);
    const issue = openById.get(id);

    if (result.status === 'passed' && issue) {
      await api.comment(issue.number, `Test tekrar geçti, kayıt kapatılıyor.\n\nKoşu: ${runUrl}`);
      await api.closeIssue(issue.number);
      summary.closed.push(id);
      continue;
    }
    if (result.status !== 'failed' && result.status !== 'flaky') continue;

    const labels = labelsFor({ card, project, status: result.status });
    await ensureLabels(labels);

    if (!issue) {
      const newIssue = {
        title: `[${id}] ${card?.title ?? 'Test kaldı'}`,
        body: issueBody({ id, card, result, runUrl }),
        labels,
      };
      await createIssue(api, newIssue, shouldAssign({ card, status: result.status }) ? assignee : undefined);
      summary.opened.push(id);
      continue;
    }

    if (await notedIn(api, issue, runUrl)) continue;

    await api.comment(
      issue.number,
      `Test yine ${result.status === 'flaky' ? 'kararsız' : 'kaldı'}.\n\nKoşu: ${runUrl}\n\n${errorBlock(result)}`,
    );
    await api.addLabels(issue.number, [result.status === 'flaky' ? FLAKY_LABEL : NEEDS_FIX_LABEL]);
    summary.commented.push(id);
  }
  return summary;
}

// Keeps one assigned issue open while the test job fails without a failed test
// to explain it, and closes it after the next successful run. The issue holds
// no log text: the run link is enough and logs may hold project details.
export async function syncRunHealth({ api, results, project, runUrl, assignee, testResult }) {
  const issue = (await api.listOpenIssues(BASE_LABEL)).find((item) => item.body?.includes(RUN_CRASH_MARKER));
  const explained = [...results.values()].some((result) => result.status === 'failed');

  if (testResult === 'success') {
    if (!issue) return null;
    await api.comment(issue.number, `Test koşusu yeniden tamamlandı, kayıt kapatılıyor.\n\nKoşu: ${runUrl}`);
    await api.closeIssue(issue.number);
    return 'closed';
  }
  if (testResult !== 'failure' || explained) return null;

  if (issue) {
    if (await notedIn(api, issue, runUrl)) return null;
    await api.comment(issue.number, `Test koşusu yine sonuç vermeden kaldı.\n\nKoşu: ${runUrl}`);
    return 'commented';
  }

  const labels = [BASE_LABEL, `project:${project}`, RUN_CRASH_LABEL];
  for (const label of labels) await api.ensureLabel(label);
  await createIssue(
    api,
    {
      title: `[${project}] Test koşusu çöktü`,
      body: [
        RUN_CRASH_MARKER,
        `## ${project}: test koşusu çöktü`,
        '',
        'Test işi kaldı ama kalan bir kartlı test yok. Kurulum, derleme ya da workflow hatası olabilir; kartı olmayan bir test de kalmış olabilir.',
        '',
        `- **Koşu:** ${runUrl}`,
        '',
        'Ayrıntı koşu kaydındadır. Sonraki başarılı koşuda bu kayıt kendiliğinden kapanır.',
      ].join('\n'),
      labels,
    },
    assignee,
  );
  return 'opened';
}

// Waits before reading again after a server or network error.
const READ_RETRY_DELAYS_MS = [2_000, 5_000, 15_000];
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function createGitHubApi({
  repo,
  token,
  baseUrl = 'https://api.github.com',
  fetchImpl = fetch,
  retryDelays = READ_RETRY_DELAYS_MS,
}) {
  const request =async (method, url, body) => {
    const response = await fetchImpl(url.startsWith('http') ? url : `${baseUrl}/repos/${repo}${url}`, {
      method,
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${token}`,
        'X-GitHub-Api-Version': '2022-11-28',
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    return response;
  };
  const send = async (method, url, body) => {
    const response = await request(method, url, body);
    if (!response.ok) {
      throw Object.assign(new Error(`GitHub API ${method} ${url} failed: ${response.status}`), {
        status: response.status,
      });
    }
    return response.status === 204 ? null : response.json();
  };
  // Only reads are retried: GitHub may have applied a write that answered with a
  // server error, so repeating it could open or comment on an issue twice.
  const readPage = async (url) => {
    for (let attempt = 0; ; attempt += 1) {
      const lastAttempt = attempt >= retryDelays.length;
      try {
        const response = await request('GET', url);
        if (response.ok) {
          return {
            items: await response.json(),
            next: response.headers.get('link')?.match(/<([^>]+)>;\s*rel="next"/)?.[1],
          };
        }
        if (response.status < 500 || lastAttempt) {
          throw Object.assign(new Error(`GitHub API GET ${url} failed: ${response.status}`), {
            status: response.status,
          });
        }
      } catch (error) {
        if (error.status || lastAttempt) throw error;
      }
      await sleep(retryDelays[attempt]);
    }
  };
  const paginate = async (url) => {
    const items = [];
    let next = url;
    while (next) {
      const page = await readPage(next);
      items.push(...page.items);
      next = page.next;
    }
    return items;
  };

  return {
    listOpenIssues: async (label) =>
      (await paginate(`/issues?state=open&per_page=100&labels=${encodeURIComponent(label)}`)).filter(
        (issue) => !issue.pull_request,
      ),
    listComments: (number) => paginate(`/issues/${number}/comments?per_page=100`),
    createIssue: (issue) => send('POST', '/issues', issue),
    comment: (number, body) => send('POST', `/issues/${number}/comments`, { body }),
    updateComment: (id, body) => send('PATCH', `/issues/comments/${id}`, { body }),
    closeIssue: (number) => send('PATCH', `/issues/${number}`, { state: 'closed', state_reason: 'completed' }),
    addLabels: (number, labels) => send('POST', `/issues/${number}/labels`, { labels }),
    ensureLabel: async (name) => {
      const response = await request('POST', '/labels', { name, color: LABEL_COLORS[name] ?? 'ededed' });
      if (!response.ok && response.status !== 422) {
        throw new Error(`GitHub API POST /labels failed: ${response.status}`);
      }
    },
  };
}

async function main() {
  const { values: args } = parseArgs({
    options: {
      project: { type: 'string', default: 'celtikci' },
      results: { type: 'string', default: 'reports/results.json' },
      unit: { type: 'string', multiple: true, default: ['reports/unit.json'] },
      catalog: { type: 'string' },
      // The test job's result (success, failure); a failure without results opens a run-crash issue.
      'test-result': { type: 'string', default: '' },
    },
  });
  const {
    GITHUB_TOKEN,
    GITHUB_REPOSITORY,
    GITHUB_REPOSITORY_OWNER,
    GITHUB_SERVER_URL,
    GITHUB_RUN_ID,
    GITHUB_RUN_ATTEMPT,
    GITHUB_API_URL,
  } = process.env;
  if (!GITHUB_TOKEN || !GITHUB_REPOSITORY || !GITHUB_RUN_ID) {
    throw new Error('GITHUB_TOKEN, GITHUB_REPOSITORY and GITHUB_RUN_ID are required');
  }

  const { results, found } = loadResults({ playwright: args.results, unit: args.unit });
  const server = GITHUB_SERVER_URL || 'https://github.com';
  const runUrl = `${server}/${GITHUB_REPOSITORY}/actions/runs/${GITHUB_RUN_ID}/attempts/${GITHUB_RUN_ATTEMPT || 1}`;
  const api = createGitHubApi({
    repo: GITHUB_REPOSITORY,
    token: GITHUB_TOKEN,
    baseUrl: GITHUB_API_URL || 'https://api.github.com',
  });
  const common = { api, results, project: args.project, runUrl, assignee: GITHUB_REPOSITORY_OWNER };

  if (found) {
    const summary = await syncIssues({ ...common, cards: readCards(args.project, args.catalog) });
    console.log(JSON.stringify(summary));
  } else {
    console.log('No test results found, skipping test issues.');
  }
  const crash = await syncRunHealth({ ...common, testResult: args['test-result'] });
  if (crash) console.log(`Run-crash issue: ${crash}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}
