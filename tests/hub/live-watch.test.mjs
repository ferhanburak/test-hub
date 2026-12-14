import { beforeEach, describe, expect, test } from 'vitest';
import { browserCheck, checkPage, syncLiveIssues } from '../../scripts/live-watch.mjs';

const RUN_1 = 'https://github.test/o/r/actions/runs/1';
const RUN_2 = 'https://github.test/o/r/actions/runs/2';
const SITE = { site: 'balsa', url: 'https://example.test' };

function fakeApi() {
  const issues = [];
  const labels = new Set();
  return {
    issues,
    labels,
    listOpenIssues: async (label) =>
      issues.filter((issue) => issue.state === 'open' && issue.labels.includes(label)),
    listComments: async (number) => issues.find((issue) => issue.number === number).comments,
    createIssue: async (issue) => {
      issues.push({ ...issue, number: issues.length + 1, state: 'open', comments: [] });
    },
    comment: async (number, body) => {
      issues.find((issue) => issue.number === number).comments.push({ body });
    },
    closeIssue: async (number) => {
      issues.find((issue) => issue.number === number).state = 'closed';
    },
    ensureLabel: async (label) => labels.add(label),
  };
}

const page = (status, body = '') => ({ ok: status >= 200 && status < 300, status, text: async () => body });

describe('checkPage', () => {
  test('accepts a page that answers with the expected text', async () => {
    const result = await checkPage({ ...SITE, expect: 'Balsa', fetchImpl: async () => page(200, '<title>Balsa Dekor') });

    expect(result).toEqual({ ok: true });
  });

  test('tries again before calling a site down', async () => {
    const answers = [page(503), page(200, 'ok')];
    const result = await checkPage({ ...SITE, delays: [0], fetchImpl: async () => answers.shift() });

    expect(result).toEqual({ ok: true });
  });

  test('reports the status code when every try fails', async () => {
    let calls = 0;
    const result = await checkPage({
      ...SITE,
      delays: [0, 0],
      fetchImpl: async () => {
        calls += 1;
        return page(502);
      },
    });

    expect(result).toEqual({ ok: false, reason: 'HTTP 502' });
    expect(calls).toBe(3);
  });

  test('reports a page without the expected text', async () => {
    const result = await checkPage({ ...SITE, expect: 'Balsa', delays: [], fetchImpl: async () => page(200, 'Parked') });

    expect(result).toEqual({ ok: false, reason: 'Sayfada beklenen metin yok' });
  });

  test('reports timeouts and connection errors without details', async () => {
    const timeout = await checkPage({
      ...SITE,
      delays: [],
      fetchImpl: async () => {
        throw Object.assign(new Error('aborted'), { name: 'TimeoutError' });
      },
    });
    const refused = await checkPage({
      ...SITE,
      delays: [],
      fetchImpl: async () => {
        throw new TypeError('fetch failed: getaddrinfo ENOTFOUND example.test');
      },
    });

    expect(timeout).toEqual({ ok: false, reason: 'Zaman aşımı' });
    expect(refused).toEqual({ ok: false, reason: 'Bağlantı kurulamadı' });
  });
});

describe('browserCheck', () => {
  test('maps step outcomes and ignores the rest', () => {
    expect(browserCheck('success')).toEqual({ ok: true });
    expect(browserCheck('failure')).toEqual({ ok: false, reason: 'Canlı testler kaldı' });
    expect(browserCheck('skipped')).toBeNull();
    expect(browserCheck('')).toBeNull();
    expect(browserCheck(undefined)).toBeNull();
  });
});

describe('live issue sync', () => {
  let api;
  beforeEach(() => {
    api = fakeApi();
  });
  const down = { ...SITE, ok: false, reason: 'HTTP 502' };
  const up = { ...SITE, ok: true };
  const sync = (checks, runUrl = RUN_1) =>
    syncLiveIssues({ api, checks, runUrl, assignee: 'owner', now: new Date('2026-12-14T10:00:00Z') });

  test('opens one assigned issue for a site that is down', async () => {
    const summary = await sync([down]);

    expect(summary.opened).toEqual(['balsa']);
    expect(api.issues[0].title).toBe('[balsa] Canlı site yanıt vermiyor');
    expect(api.issues[0].body).toContain('<!-- test-hub:live:balsa -->');
    expect(api.issues[0].body).toContain('HTTP 502');
    expect(api.issues[0].body).toContain(RUN_1);
    expect(api.issues[0].labels).toEqual(['live-down']);
    expect(api.issues[0].assignees).toEqual(['owner']);
    expect(api.labels.has('live-down')).toBe(true);
  });

  test('adds one note per run while the site stays down', async () => {
    await sync([down]);
    expect((await sync([down], RUN_2)).commented).toEqual(['balsa']);
    await sync([down], RUN_2);

    expect(api.issues).toHaveLength(1);
    expect(api.issues[0].comments).toHaveLength(1);
  });

  test('closes the issue when the site answers again', async () => {
    await sync([down]);
    const summary = await sync([up], RUN_2);

    expect(summary.closed).toEqual(['balsa']);
    expect(api.issues[0].state).toBe('closed');
  });

  test('keeps sites apart and does nothing for sites that are up', async () => {
    await sync([down, { site: 'soundapp', url: 'https://s.test', ok: true }]);

    expect(api.issues).toHaveLength(1);
    expect((await sync([{ ...down, site: 'soundapp' }], RUN_2)).opened).toEqual(['soundapp']);
    expect(api.issues).toHaveLength(2);
  });

  test('opens the issue unassigned when the owner cannot be assigned', async () => {
    const create = api.createIssue;
    api.createIssue = async (issue) => {
      if (issue.assignees) throw Object.assign(new Error('GitHub API POST /issues failed: 422'), { status: 422 });
      return create(issue);
    };
    await sync([down]);

    expect(api.issues[0].assignees).toBeUndefined();
  });
});
