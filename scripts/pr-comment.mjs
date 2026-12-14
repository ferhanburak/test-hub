#!/usr/bin/env node
// Writes one test summary comment on a pull request and updates it on every run.
// Usage: node scripts/pr-comment.mjs --project celtikci --pr 12 --unit path [--results path] [--test-result failure]
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { loadResults, readCards } from './lib/hub.mjs';
import { createGitHubApi } from './issues.mjs';

export const PR_MARKER = '<!-- test-hub:pr-summary -->';
const MAX_LISTED = 20;
const PRIORITY_RANK = { critical: 0, high: 1, medium: 2, normal: 3, low: 4 };

// Card titles come from the pull request's branch: no mentions, no markup that breaks the list.
const clean = (text) => String(text ?? '').replace(/@(?=[\w-])/g, '@​').replace(/[\r\n]+/g, ' ').slice(0, 120);

function listed(ids, cardsById) {
  const sorted = [...ids].sort((a, b) => {
    const rank = (id) => PRIORITY_RANK[cardsById.get(id)?.priority] ?? 9;
    return rank(a) - rank(b) || a.localeCompare(b);
  });
  const lines = sorted.slice(0, MAX_LISTED).map((id) => {
    const card = cardsById.get(id);
    return `- \`${id}\` ${clean(card?.title ?? 'Kartı olmayan test')}${card?.priority ? ` (${card.priority})` : ''}`;
  });
  if (sorted.length > MAX_LISTED) lines.push(`- … ve ${sorted.length - MAX_LISTED} test daha`);
  return lines;
}

export function renderPrComment({ project, cards, results, found, runUrl, testResult }) {
  const head = [PR_MARKER, `### test-hub · ${project}`, ''];
  if (!found) {
    const text =
      testResult === 'failure'
        ? 'Test koşusu sonuç vermeden kaldı: kurulum, derleme ya da workflow hatası olabilir.'
        : 'Bu koşuda test sonucu yok.';
    return [...head, text, '', `Koşu: ${runUrl}`].join('\n');
  }

  const cardsById = new Map(cards.map((card) => [card.id, card]));
  const byStatus = { passed: [], failed: [], flaky: [], skipped: [] };
  for (const [id, result] of results) (byStatus[result.status] ?? byStatus.skipped).push(id);

  const counts = [`**${byStatus.passed.length}** geçti`, `**${byStatus.failed.length}** kaldı`, `**${byStatus.flaky.length}** kararsız`];
  if (byStatus.skipped.length) counts.push(`${byStatus.skipped.length} atlandı`);
  const verdict = byStatus.failed.length ? 'Kalan test var.' : 'Kalan test yok.';
  const lines = [...head, `${verdict} ${counts.join(' · ')}`];
  if (byStatus.failed.length) lines.push('', '**Kalanlar**', ...listed(byStatus.failed, cardsById));
  if (byStatus.flaky.length) lines.push('', '**Kararsızlar** (yeniden denemede geçti)', ...listed(byStatus.flaky, cardsById));
  if (testResult === 'failure' && !byStatus.failed.length) {
    lines.push('', 'Test işi yine de kaldı; kartı olmayan bir test ya da kurulum hatası olabilir.');
  }
  lines.push('', `Rapor, ekran görüntüleri ve trace: ${runUrl} (artifact bölümü)`);
  return lines.join('\n');
}

export async function upsertPrComment({ api, pr, body }) {
  try {
    const existing = (await api.listComments(pr)).find((comment) => comment.body?.includes(PR_MARKER));
    if (existing) {
      if (existing.body === body) return 'unchanged';
      await api.updateComment(existing.id, body);
      return 'updated';
    }
    await api.comment(pr, body);
    return 'created';
  } catch (error) {
    // The project's workflow did not grant pull-requests: write; skip quietly.
    if (error.status === 403) return 'forbidden';
    throw error;
  }
}

export const FORBIDDEN_HINT =
  "::warning::PR yorumu yazılamadı (403). Projenin test-hub.yml dosyasında test işine 'pull-requests: write' izni eklenmeli.";

async function main() {
  const { values: args } = parseArgs({
    options: {
      project: { type: 'string' },
      pr: { type: 'string' },
      results: { type: 'string', default: 'reports/results.json' },
      unit: { type: 'string', multiple: true, default: [] },
      catalog: { type: 'string' },
      'test-result': { type: 'string', default: '' },
    },
  });
  const { GITHUB_TOKEN, GITHUB_REPOSITORY, GITHUB_SERVER_URL, GITHUB_RUN_ID, GITHUB_RUN_ATTEMPT, GITHUB_API_URL } = process.env;
  if (!GITHUB_TOKEN || !GITHUB_REPOSITORY || !GITHUB_RUN_ID) {
    throw new Error('GITHUB_TOKEN, GITHUB_REPOSITORY and GITHUB_RUN_ID are required');
  }
  const pr = Number(args.pr);
  if (!Number.isInteger(pr) || pr < 1) throw new Error(`Invalid pull request number: ${args.pr}`);

  const { results, found } = loadResults({ playwright: args.results, unit: args.unit });
  const runUrl = `${GITHUB_SERVER_URL || 'https://github.com'}/${GITHUB_REPOSITORY}/actions/runs/${GITHUB_RUN_ID}/attempts/${GITHUB_RUN_ATTEMPT || 1}`;
  const body = renderPrComment({
    project: args.project,
    cards: readCards(args.project, args.catalog),
    results,
    found,
    runUrl,
    testResult: args['test-result'],
  });
  const api = createGitHubApi({ repo: GITHUB_REPOSITORY, token: GITHUB_TOKEN, baseUrl: GITHUB_API_URL || 'https://api.github.com' });
  const outcome = await upsertPrComment({ api, pr, body });
  console.log(outcome === 'forbidden' ? FORBIDDEN_HINT : `PR comment: ${outcome}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}
