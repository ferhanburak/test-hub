#!/usr/bin/env node
// Watches the live sites: one issue per site that is down, assigned to the owner,
// closed again once the site answers. Issues live in test-hub, which is public, so
// they hold only the site name, a short reason and the run link.
// Usage: node scripts/live-watch.mjs --result celtikci=success --result soundapp=failure
import fs from 'node:fs';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { createGitHubApi, createIssue, notedIn } from './issues.mjs';

const LIVE_LABEL = 'live-down';
const SITES_FILE = new URL('../live-sites.json', import.meta.url);
const marker = (site) => `<!-- test-hub:live:${site} -->`;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Plain page checks for sites without browser tests: status 200 and, when given,
// a text the page must contain. Tries a few times so one slow answer is no alarm.
export async function checkPage({ url, expect, fetchImpl = fetch, delays = [10_000, 30_000], timeoutMs = 20_000 }) {
  let reason = '';
  for (let attempt = 0; attempt <= delays.length; attempt += 1) {
    try {
      const response = await fetchImpl(url, { redirect: 'follow', signal: AbortSignal.timeout(timeoutMs) });
      if (!response.ok) reason = `HTTP ${response.status}`;
      else if (expect && !(await response.text()).includes(expect)) reason = 'Sayfada beklenen metin yok';
      else return { ok: true };
    } catch (error) {
      reason = error.name === 'TimeoutError' ? 'Zaman aşımı' : 'Bağlantı kurulamadı';
    }
    if (attempt < delays.length) await sleep(delays[attempt]);
  }
  return { ok: false, reason };
}

// Browser test results come in as step outcomes; anything but success or failure
// (skipped, cancelled, missing) says nothing about the site and is ignored.
export function browserCheck(outcome) {
  if (outcome === 'success') return { ok: true };
  if (outcome === 'failure') return { ok: false, reason: 'Canlı testler kaldı' };
  return null;
}

export async function syncLiveIssues({ api, checks, runUrl, assignee, now = new Date() }) {
  const open = await api.listOpenIssues(LIVE_LABEL);
  const summary = { opened: [], commented: [], closed: [] };
  let labelReady = false;

  for (const { site, url, ok, reason } of checks) {
    const issue = open.find((item) => item.body?.includes(marker(site)));
    if (ok) {
      if (!issue) continue;
      await api.comment(issue.number, `Site yeniden yanıt veriyor, kayıt kapatılıyor.\n\nKoşu: ${runUrl}`);
      await api.closeIssue(issue.number);
      summary.closed.push(site);
      continue;
    }
    if (issue) {
      if (await notedIn(api, issue, runUrl)) continue;
      await api.comment(issue.number, `Site hâlâ yanıt vermiyor: ${reason}.\n\nKoşu: ${runUrl}`);
      summary.commented.push(site);
      continue;
    }
    if (!labelReady) {
      await api.ensureLabel(LIVE_LABEL);
      labelReady = true;
    }
    await createIssue(
      api,
      {
        title: `[${site}] Canlı site yanıt vermiyor`,
        body: [
          marker(site),
          `## ${site}: canlı site yanıt vermiyor`,
          '',
          `- **Adres:** ${url}`,
          `- **Neden:** ${reason}`,
          `- **Zaman:** ${now.toISOString()}`,
          `- **Koşu:** ${runUrl}`,
          '',
          'Site yeniden yanıt verince bu kayıt kendiliğinden kapanır.',
        ].join('\n'),
        labels: [LIVE_LABEL],
      },
      assignee,
    );
    summary.opened.push(site);
  }
  return summary;
}

async function main() {
  const { values: args } = parseArgs({ options: { result: { type: 'string', multiple: true, default: [] } } });
  const { GITHUB_TOKEN, GITHUB_REPOSITORY, GITHUB_REPOSITORY_OWNER, GITHUB_SERVER_URL, GITHUB_RUN_ID, GITHUB_API_URL } =
    process.env;
  if (!GITHUB_TOKEN || !GITHUB_REPOSITORY || !GITHUB_RUN_ID) {
    throw new Error('GITHUB_TOKEN, GITHUB_REPOSITORY and GITHUB_RUN_ID are required');
  }

  const sites = JSON.parse(fs.readFileSync(SITES_FILE, 'utf8'));
  const outcomes = new Map(args.result.map((pair) => pair.split('=')));
  const checks = [];
  for (const site of sites) {
    const result = site.browserTests ? browserCheck(outcomes.get(site.site)) : await checkPage(site);
    if (result) checks.push({ site: site.site, url: site.url, ...result });
  }
  console.log(JSON.stringify(checks.map(({ site, ok, reason }) => ({ site, ok, reason }))));

  const api = createGitHubApi({
    repo: GITHUB_REPOSITORY,
    token: GITHUB_TOKEN,
    baseUrl: GITHUB_API_URL || 'https://api.github.com',
  });
  const runUrl = `${GITHUB_SERVER_URL || 'https://github.com'}/${GITHUB_REPOSITORY}/actions/runs/${GITHUB_RUN_ID}`;
  console.log(JSON.stringify(await syncLiveIssues({ api, checks, runUrl, assignee: GITHUB_REPOSITORY_OWNER })));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}
