// Prints the browsers a project's devices need, e.g. "chromium webkit".
// Usage: node scripts/browsers.mjs --project soundapp --suite full (fast, e2e, full or live)
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { devices } from '@playwright/test';

const { values } = parseArgs({ options: { project: { type: 'string' }, suite: { type: 'string', default: 'full' } } });
if (!/^[a-z0-9-]+$/.test(values.project ?? '')) throw new Error(`Invalid project: ${values.project}`);

const { default: settings } = await import(pathToFileURL(path.resolve('tests', values.project, 'project.mjs')).href);
const groups = { full: ['local', 'live'], live: ['live'] }[values.suite] ?? ['local'];
const names = groups.flatMap((group) => settings.devices?.[group] ?? ['Desktop Chrome']);
const browsers = names.map((name) => {
  if (!devices[name]) throw new Error(`Unknown device: ${name}`);
  return devices[name].defaultBrowserType;
});
console.log([...new Set(browsers)].join(' '));
