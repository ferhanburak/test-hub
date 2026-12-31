import { expect, test } from '@playwright/test';
import { healthy, serveGitHub } from './github.mjs';

test.use({ serviceWorkers: 'allow' });

test('opens offline after one visit and shows the last data', async ({ page, context }) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const world = healthy();
  await serveGitHub(context, world);
  await page.goto('/');
  await expect(page.getByText('Her şey yolunda')).toBeVisible();
  await page.evaluate(async () => {
    const registration = await navigator.serviceWorker.ready;
    if (registration.active.state !== 'activated') {
      await new Promise((resolve) => registration.active.addEventListener('statechange', resolve, { once: true }));
    }
  });

  // Mocked answers also arrive offline, so the stand-in has to go away too.
  world.intercept = () => 'abort';
  await context.setOffline(true);
  await page.reload();
  const celtikci = page.getByRole('article').filter({ has: page.getByRole('heading', { name: 'Çeltikci hukuk sitesi' }) });
  await expect(celtikci).toContainText('3 kart');
  await expect(celtikci).toContainText("GitHub'a ulaşılamadı");
  expect(errors).toEqual([]);

  world.intercept = undefined;
  await context.setOffline(false);
  await expect(page.getByText('Her şey yolunda')).toBeVisible();
});

test('the published page only talks to itself and GitHub', async ({ page, context }) => {
  await serveGitHub(context, healthy());
  const blocked = [];
  page.on('console', (message) => message.text().includes('Content Security Policy') && blocked.push(message.text()));
  await page.goto('/');
  await expect(page.getByText('Her şey yolunda')).toBeVisible();
  expect(blocked).toEqual([]);

  const outside = await page.evaluate(() => fetch('https://example.com/').then(() => 'reached', () => 'blocked'));
  expect(outside).toBe('blocked');
  expect(blocked.join()).toContain('connect-src');
});
