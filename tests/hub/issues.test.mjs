import { beforeEach, describe, expect, test } from 'vitest';
import { createGitHubApi, sanitizeError, shouldAssign, syncIssues, syncRunHealth } from '../../scripts/issues.mjs';

const CARD = { id: 'CLT-WEB-001', title: 'Form', line: 'web', priority: 'critical' };
const RUN_1 = 'https://github.test/o/r/actions/runs/1/attempts/1';
const RUN_2 = 'https://github.test/o/r/actions/runs/2/attempts/1';

function fakeApi() {
  const issues = [];
  const labels = new Set();
  return {
    issues,
    labels,
    listOpenIssues: async () => issues.filter((issue) => issue.state === 'open'),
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
    addLabels: async (number, added) => {
      const issue = issues.find((item) => item.number === number);
      issue.labels = [...new Set([...issue.labels, ...added])];
    },
    ensureLabel: async (label) => labels.add(label),
  };
}

const results = (status, errors = ['boom']) => new Map([[CARD.id, { status, errors }]]);
const sync = (api, map, runUrl = RUN_1, options = {}) =>
  syncIssues({ api, cards: [CARD], results: map, project: 'celtikci', runUrl, ...options });

describe('issue sync', () => {
  let api;
  beforeEach(() => {
    api = fakeApi();
  });

  test('opens one labelled issue for a failed test', async () => {
    const summary = await sync(api, results('failed'));

    expect(summary.opened).toEqual([CARD.id]);
    expect(api.issues).toHaveLength(1);
    expect(api.issues[0].title).toBe('[CLT-WEB-001] Form');
    expect(api.issues[0].body).toContain('<!-- test-hub:CLT-WEB-001 -->');
    expect(api.issues[0].body).toContain(RUN_1);
    expect(api.issues[0].labels).toEqual(['test-hub', 'project:celtikci', 'line:web', 'priority:critical', 'needs-fix']);
  });

  test('adds a note instead of a new issue when it fails again', async () => {
    await sync(api, results('failed'));
    const summary = await sync(api, results('failed'), RUN_2);

    expect(summary.commented).toEqual([CARD.id]);
    expect(api.issues[0].labels).toContain('needs-fix');
    expect(api.issues).toHaveLength(1);
    expect(api.issues[0].comments).toHaveLength(1);
    expect(api.issues[0].comments[0].body).toContain(RUN_2);
  });

  test('does not repeat a note for the same run', async () => {
    await sync(api, results('failed'));
    await sync(api, results('failed'), RUN_2);
    await sync(api, results('failed'), RUN_2);
    await sync(api, results('failed'));

    expect(api.issues[0].comments).toHaveLength(1);
  });

  test('closes the issue when the test passes', async () => {
    await sync(api, results('failed'));
    const summary = await sync(api, results('passed', []), RUN_2);

    expect(summary.closed).toEqual([CARD.id]);
    expect(api.issues[0].state).toBe('closed');
  });

  test('opens a new issue after a closed one fails again', async () => {
    await sync(api, results('failed'));
    await sync(api, results('passed', []), RUN_2);
    await sync(api, results('failed'), 'https://github.test/o/r/actions/runs/3/attempts/1');

    expect(api.issues).toHaveLength(2);
  });

  test('marks flaky tests with a label and keeps them open', async () => {
    await sync(api, results('failed'));
    await sync(api, results('flaky'), RUN_2);

    expect(api.issues[0].state).toBe('open');
    expect(api.issues[0].labels).toContain('flaky');
  });

  test('leaves an open issue alone when the test did not run', async () => {
    await sync(api, results('failed'));
    await sync(api, new Map(), RUN_2);

    expect(api.issues[0].state).toBe('open');
    expect(api.issues[0].comments).toHaveLength(0);
  });

  test('assigns the owner to a failed critical test', async () => {
    await sync(api, results('failed'), RUN_1, { assignee: 'owner' });

    expect(api.issues[0].assignees).toEqual(['owner']);
  });

  test('assigns the owner to a failed high-priority test', async () => {
    await syncIssues({
      api,
      cards: [{ ...CARD, priority: 'high' }],
      results: results('failed'),
      project: 'celtikci',
      runUrl: RUN_1,
      assignee: 'owner',
    });

    expect(api.issues[0].assignees).toEqual(['owner']);
  });

  test('does not assign flaky or lower-priority tests', async () => {
    await sync(api, results('flaky'), RUN_1, { assignee: 'owner' });
    await syncIssues({
      api,
      cards: [{ ...CARD, id: 'CLT-WEB-002', priority: 'medium' }],
      results: new Map([['CLT-WEB-002', { status: 'failed', errors: ['boom'] }]]),
      project: 'celtikci',
      runUrl: RUN_1,
      assignee: 'owner',
    });

    expect(api.issues).toHaveLength(2);
    expect(api.issues.every((issue) => !issue.assignees)).toBe(true);
  });

  test('opens the issue unassigned when the owner cannot be assigned', async () => {
    const create = api.createIssue;
    api.createIssue = async (issue) => {
      if (issue.assignees) throw Object.assign(new Error('GitHub API POST /issues failed: 422'), { status: 422 });
      return create(issue);
    };
    const summary = await sync(api, results('failed'), RUN_1, { assignee: 'some-org' });

    expect(summary.opened).toEqual([CARD.id]);
    expect(api.issues).toHaveLength(1);
    expect(api.issues[0].assignees).toBeUndefined();
  });

  test('does nothing for a passing test without an issue', async () => {
    await sync(api, results('passed', []));

    expect(api.issues).toHaveLength(0);
  });
});

describe('shouldAssign', () => {
  test('assigns only failed critical and high tests', () => {
    expect(shouldAssign({ card: { priority: 'critical' }, status: 'failed' })).toBe(true);
    expect(shouldAssign({ card: { priority: 'high' }, status: 'failed' })).toBe(true);
    expect(shouldAssign({ card: { priority: 'medium' }, status: 'failed' })).toBe(false);
    expect(shouldAssign({ card: { priority: 'critical' }, status: 'flaky' })).toBe(false);
    expect(shouldAssign({ card: undefined, status: 'failed' })).toBe(false);
  });
});

describe('run health', () => {
  let api;
  beforeEach(() => {
    api = fakeApi();
  });
  const health = (testResult, map = new Map(), runUrl = RUN_1) =>
    syncRunHealth({ api, results: map, project: 'celtikci', runUrl, assignee: 'owner', testResult });

  test('opens one assigned issue when the run fails without results', async () => {
    expect(await health('failure')).toBe('opened');

    expect(api.issues).toHaveLength(1);
    expect(api.issues[0].title).toBe('[celtikci] Test koşusu çöktü');
    expect(api.issues[0].body).toContain('<!-- test-hub:run-crash -->');
    expect(api.issues[0].body).toContain(RUN_1);
    expect(api.issues[0].labels).toEqual(['test-hub', 'project:celtikci', 'run-crash']);
    expect(api.issues[0].assignees).toEqual(['owner']);
  });

  test('opens it when the run fails but only passing results came back', async () => {
    expect(await health('failure', results('passed', []))).toBe('opened');
  });

  test('leaves a run explained by a failed test to the test issues', async () => {
    expect(await health('failure', results('failed'))).toBeNull();
    expect(api.issues).toHaveLength(0);
  });

  test('adds one note per run while it keeps crashing', async () => {
    await health('failure');
    expect(await health('failure', new Map(), RUN_2)).toBe('commented');
    expect(await health('failure', new Map(), RUN_2)).toBeNull();

    expect(api.issues).toHaveLength(1);
    expect(api.issues[0].comments).toHaveLength(1);
    expect(api.issues[0].comments[0].body).toContain(RUN_2);
  });

  test('closes the issue after a successful run', async () => {
    await health('failure');
    expect(await health('success', new Map(), RUN_2)).toBe('closed');

    expect(api.issues[0].state).toBe('closed');
  });

  test('does nothing for a successful run without an issue or an unknown result', async () => {
    expect(await health('success')).toBeNull();
    expect(await health('')).toBeNull();
    expect(api.issues).toHaveLength(0);
  });

  test('ignores open test issues of single cards', async () => {
    await sync(api, results('failed'));
    expect(await health('success', new Map(), RUN_2)).toBeNull();

    expect(api.issues[0].state).toBe('open');
  });

  test('opens the issue unassigned when the owner cannot be assigned', async () => {
    const create = api.createIssue;
    api.createIssue = async (issue) => {
      if (issue.assignees) throw Object.assign(new Error('GitHub API POST /issues failed: 422'), { status: 422 });
      return create(issue);
    };
    expect(await health('failure')).toBe('opened');

    expect(api.issues[0].assignees).toBeUndefined();
  });
});

describe('sanitizeError', () => {
  test('removes ANSI codes, mentions, fences and tokens', () => {
    const token = `ghp_${'a'.repeat(30)}`;
    const clean = sanitizeError(`\x1b[31mfailed\x1b[0m @someone \`\`\` ${token}`);

    expect(clean).not.toContain('\x1b');
    expect(clean).not.toContain('@someone');
    expect(clean).not.toContain('```');
    expect(clean).not.toContain(token);
    expect(clean).toContain('[redacted]');
  });

  test('limits long errors', () => {
    expect(sanitizeError('x'.repeat(5000))).toHaveLength(3000);
  });
});

describe('GitHub API client', () => {
  test('follows pagination and skips pull requests', async () => {
    const pages = {
      'https://api.test/repos/o/r/issues?state=open&per_page=100&labels=test-hub': {
        items: [{ number: 1 }, { number: 2, pull_request: {} }],
        link: '<https://api.test/page2>; rel="next"',
      },
      'https://api.test/page2': { items: [{ number: 3 }], link: null },
    };
    const fetchImpl = async (url) => ({
      ok: true,
      status: 200,
      json: async () => pages[url].items,
      headers: { get: () => pages[url].link },
    });
    const api = createGitHubApi({ repo: 'o/r', token: 't', baseUrl: 'https://api.test', fetchImpl });

    const issues = await api.listOpenIssues('test-hub');

    expect(issues.map((issue) => issue.number)).toEqual([1, 3]);
  });

  // Answers with each step in turn and repeats the last one; an Error is thrown.
  function scriptedApi(steps) {
    const calls = [];
    const fetchImpl = async (url, { method }) => {
      const step = steps[Math.min(calls.length, steps.length - 1)];
      calls.push(method);
      if (step instanceof Error) throw step;
      return {
        ok: step === 200,
        status: step,
        json: async () => [{ number: 1 }],
        headers: { get: () => null },
      };
    };
    const api = createGitHubApi({
      repo: 'o/r',
      token: 't',
      baseUrl: 'https://api.test',
      fetchImpl,
      retryDelays: [0, 0],
    });
    return { api, calls };
  }

  test('reads again after a server or network error', async () => {
    const { api, calls } = scriptedApi([502, new TypeError('fetch failed'), 200]);

    expect(await api.listOpenIssues('test-hub')).toEqual([{ number: 1 }]);
    expect(calls).toEqual(['GET', 'GET', 'GET']);
  });

  test('reports the error when every read fails', async () => {
    const server = scriptedApi([502]);
    await expect(server.api.listOpenIssues('test-hub')).rejects.toThrow('failed: 502');
    expect(server.calls).toHaveLength(3);

    const network = scriptedApi([new TypeError('fetch failed')]);
    await expect(network.api.listComments(1)).rejects.toThrow('fetch failed');
    expect(network.calls).toHaveLength(3);
  });

  test('does not repeat a read that was refused', async () => {
    const { api, calls } = scriptedApi([403, 200]);

    await expect(api.listOpenIssues('test-hub')).rejects.toMatchObject({ status: 403 });
    expect(calls).toHaveLength(1);
  });

  test('never repeats a write, even after a server error', async () => {
    const writes = [
      (api) => api.createIssue({ title: 'x' }),
      (api) => api.comment(1, 'x'),
      (api) => api.updateComment(1, 'x'),
      (api) => api.closeIssue(1),
      (api) => api.addLabels(1, ['x']),
      (api) => api.ensureLabel('x'),
    ];
    for (const write of writes) {
      const { api, calls } = scriptedApi([502, 200]);
      await expect(write(api)).rejects.toThrow('failed: 502');
      expect(calls).toHaveLength(1);
    }
  });

  test('exposes the status code on failed requests', async () => {
    const fetchImpl = async () => ({ ok: false, status: 422 });
    const api = createGitHubApi({ repo: 'o/r', token: 't', baseUrl: 'https://api.test', fetchImpl });

    await expect(api.createIssue({ title: 'x' })).rejects.toMatchObject({ status: 422 });
  });

  test('treats an existing label as success', async () => {
    const fetchImpl = async () => ({ ok: false, status: 422 });
    const api = createGitHubApi({ repo: 'o/r', token: 't', baseUrl: 'https://api.test', fetchImpl });

    await expect(api.ensureLabel('test-hub')).resolves.toBeUndefined();
  });
});
