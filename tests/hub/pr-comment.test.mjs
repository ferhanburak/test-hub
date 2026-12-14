import { describe, expect, test } from 'vitest';
import { PR_MARKER, renderPrComment, upsertPrComment } from '../../scripts/pr-comment.mjs';

const RUN = 'https://github.test/o/r/actions/runs/1/attempts/1';
const cards = [
  { id: 'CLT-WEB-001', title: 'Form gönderiliyor', priority: 'critical' },
  { id: 'CLT-WEB-002', title: 'Menü @someone açılıyor', priority: 'low' },
  { id: 'CLT-WEB-003', title: 'Harita', priority: 'high' },
];
const results = (entries) => new Map(entries.map(([id, status]) => [id, { status, errors: [] }]));
const render = (map, extra = {}) =>
  renderPrComment({ project: 'celtikci', cards, results: map, found: true, runUrl: RUN, testResult: 'success', ...extra });

describe('renderPrComment', () => {
  test('counts results and lists failed tests by priority', () => {
    const body = render(
      results([
        ['CLT-WEB-002', 'failed'],
        ['CLT-WEB-001', 'failed'],
        ['CLT-WEB-003', 'flaky'],
        ['CLT-WEB-004', 'passed'],
      ]),
      { testResult: 'failure' },
    );

    expect(body.startsWith(PR_MARKER)).toBe(true);
    expect(body).toContain('Kalan test var. **1** geçti · **2** kaldı · **1** kararsız');
    expect(body.indexOf('CLT-WEB-001')).toBeLessThan(body.indexOf('CLT-WEB-002'));
    expect(body).toContain('**Kararsızlar**');
    expect(body).toContain('`CLT-WEB-003` Harita (high)');
    expect(body).toContain(RUN);
    expect(body).not.toContain('Test işi yine de kaldı');
  });

  test('keeps card titles from mentioning people', () => {
    const body = render(results([['CLT-WEB-002', 'failed']]));
    expect(body).not.toContain('@someone');
  });

  test('says when everything passed', () => {
    const body = render(results([['CLT-WEB-001', 'passed']]));
    expect(body).toContain('Kalan test yok. **1** geçti · **0** kaldı · **0** kararsız');
    expect(body).not.toContain('**Kalanlar**');
  });

  test('explains a failed job without failed tests', () => {
    const body = render(results([['CLT-WEB-001', 'passed']]), { testResult: 'failure' });
    expect(body).toContain('Test işi yine de kaldı');
  });

  test('reports a run without results', () => {
    expect(render(new Map(), { found: false, testResult: 'failure' })).toContain('sonuç vermeden kaldı');
    expect(render(new Map(), { found: false })).toContain('Bu koşuda test sonucu yok.');
  });

  test('shortens long lists', () => {
    const many = Array.from({ length: 25 }, (_, i) => [`CLT-WEB-${String(i + 100).padStart(3, '0')}`, 'failed']);
    expect(render(results(many))).toContain('… ve 5 test daha');
  });
});

describe('upsertPrComment', () => {
  function fakeApi(comments) {
    const calls = [];
    return {
      calls,
      listComments: async () => comments,
      comment: async (pr, body) => calls.push(['create', pr, body]),
      updateComment: async (id, body) => calls.push(['update', id, body]),
    };
  }

  test('creates the comment once and updates it afterwards', async () => {
    const empty = fakeApi([{ id: 1, body: 'other comment' }]);
    expect(await upsertPrComment({ api: empty, pr: 7, body: `${PR_MARKER}\nA` })).toBe('created');
    expect(empty.calls).toEqual([['create', 7, `${PR_MARKER}\nA`]]);

    const existing = fakeApi([{ id: 5, body: `${PR_MARKER}\nA` }]);
    expect(await upsertPrComment({ api: existing, pr: 7, body: `${PR_MARKER}\nB` })).toBe('updated');
    expect(existing.calls).toEqual([['update', 5, `${PR_MARKER}\nB`]]);
  });

  test('skips when the token may not comment', async () => {
    const forbidden = Object.assign(new Error('403'), { status: 403 });
    const api = { ...fakeApi([]), comment: async () => Promise.reject(forbidden) };
    expect(await upsertPrComment({ api, pr: 7, body: 'x' })).toBe('forbidden');

    const broken = { ...fakeApi([]), comment: async () => Promise.reject(Object.assign(new Error('500'), { status: 500 })) };
    await expect(upsertPrComment({ api: broken, pr: 7, body: 'x' })).rejects.toThrow('500');
  });

  test('leaves an unchanged comment alone', async () => {
    const api = fakeApi([{ id: 5, body: `${PR_MARKER}\nA` }]);
    expect(await upsertPrComment({ api, pr: 7, body: `${PR_MARKER}\nA` })).toBe('unchanged');
    expect(api.calls).toEqual([]);
  });
});
