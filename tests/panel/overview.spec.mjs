import { expect, test } from '@playwright/test';
import { expectAccessible } from '../a11y.mjs';
import { card, failure, healthy, hoursAgo, issue, repoOf, run, serveGitHub, signIn, TOKEN } from './github.mjs';

const cardOf = (page, name) => page.getByRole('article').filter({ has: page.getByRole('heading', { name }) });

test('shows public projects without a token and says what is hidden', async ({ page, context }, testInfo) => {
  const world = healthy();
  const mulakat = world.repos[repoOf('mulakat-kocu')];
  mulakat.cards.push(card('MLK-MOB-018', { env: 'e2e-emulator' }));
  mulakat.deviceRuns = [run('success', { event: 'schedule' })];
  const calls = await serveGitHub(context, world);
  await page.goto('/');

  await expect(cardOf(page, 'Çeltikci hukuk sitesi')).toContainText('Sağlam');
  await expect(cardOf(page, 'SoundApp')).toContainText('token gerekli');
  await expect(cardOf(page, 'BALSA Dekor')).toContainText("Henüz test-hub'a bağlı değil");
  await expect(cardOf(page, 'BALSA Dekor')).toContainText('Canlı site yayında');
  await expect(page.getByText('SoundApp ve TrackSnap private.')).toBeVisible();
  await expect(page.getByText('Her şey yolunda: 3 projenin testleri geçiyor, 4 canlı site yayında.')).toBeVisible();
  // The hourly limit without a token is 60, so a refresh has to stay cheap.
  expect(calls.filter((call) => call.url.startsWith('https://api.github.com')).length).toBe(15);
  expect(calls.every((call) => call.auth === null)).toBe(true);
  await expectAccessible(page, testInfo);
});

test('shows every project with a token and sends it only to the GitHub API', async ({ page, context }) => {
  await signIn(context);
  const calls = await serveGitHub(context, healthy());
  await page.goto('/');

  await expect(page.getByText('Her şey yolunda: 5 projenin testleri geçiyor')).toBeVisible();
  await expect(page.getByText('token gerekli')).toHaveCount(0);
  for (const call of calls) expect(call.auth, call.url).toBe(call.url.startsWith('https://api.github.com/') ? `Bearer ${TOKEN}` : null);
});

test('puts what is broken at the top, worst first', async ({ page, context }, testInfo) => {
  await signIn(context);
  const world = healthy();
  world.repos[repoOf('soundapp')].issues = [issue(7, 'SND-WEB-001'), issue(8, 'SND-WEB-002', { labels: [{ name: 'flaky' }] })];
  Object.assign(world.repos[repoOf('mulakat-kocu')], { issues: [issue(9, 'run-crash')], runs: [run('failure'), run()] });
  world.live.issues = [issue(3, 'live:tracksnap-web')];
  await serveGitHub(context, world);
  await page.goto('/');

  const items = page.getByRole('region', { name: 'İlgilenmen gerekenler' }).getByRole('listitem');
  await expect(items).toHaveText([
    /TrackSnap.*Canlı site yanıt vermiyor/,
    /SoundApp.*Kalan test: SND-WEB-001/,
    /Mülakat koçu.*Test koşusu çöktü/,
    /SoundApp.*Kararsız test: SND-WEB-002/,
  ]);
  await expect(cardOf(page, 'SoundApp')).toContainText('Kırık');
  await expect(cardOf(page, 'Mülakat koçu')).toContainText('Kırık');
  await expect(page.getByText('Her şey yolunda')).toHaveCount(0);
  await expectAccessible(page, testInfo);
});

test('a run in progress does not hide the last result', async ({ page, context }) => {
  const world = healthy();
  world.repos[repoOf('celtikci')].runs.unshift(run(null, { created_at: hoursAgo(0) }));
  await serveGitHub(context, world);
  await page.goto('/');

  await expect(cardOf(page, 'Çeltikci hukuk sitesi')).toContainText('Koşuyor');
  await expect(cardOf(page, 'Çeltikci hukuk sitesi')).toContainText('Sağlam');
});

test('warns when the live site check itself stopped', async ({ page, context }) => {
  const world = healthy();
  world.live.runs = [run('success', { created_at: hoursAgo(40) })];
  await serveGitHub(context, world);
  await page.goto('/');

  await expect(page.getByRole('region', { name: 'İlgilenmen gerekenler' })).toContainText('Canlı site kontrolü bir gündür koşmuyor');
});

test('keeps the last data when a refresh fails and recovers afterwards', async ({ page, context }, testInfo) => {
  const world = healthy();
  await serveGitHub(context, world);
  await page.goto('/');
  await expect(page.getByText('Her şey yolunda')).toBeVisible();

  world.intercept = () => 'abort';
  await page.getByRole('button', { name: 'Yenile' }).click();
  const celtikci = cardOf(page, 'Çeltikci hukuk sitesi');
  await expect(celtikci).toContainText("GitHub'a ulaşılamadı");
  await expect(celtikci).toContainText('alınan bilgi gösteriliyor');
  await expect(celtikci).toContainText('3 kart');
  await expect(page.getByText('Her şey yolunda')).toHaveCount(0);
  await expectAccessible(page, testInfo);

  world.intercept = undefined;
  await page.getByRole('button', { name: 'Yenile' }).click();
  await expect(page.getByText('Her şey yolunda')).toBeVisible();
  await expect(celtikci).not.toContainText('ulaşılamadı');
});

test('says when the GitHub limit opens again', async ({ page, context }) => {
  const world = healthy();
  const reset = new Date(Date.now() + 25 * 60_000);
  world.intercept = () => failure(403, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(Math.floor(reset / 1000)) });
  await serveGitHub(context, world);
  await page.goto('/');

  const time = reset.toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Istanbul' });
  await expect(cardOf(page, 'Optik sınav koçu')).toContainText(`GitHub istek sınırı doldu. Saat ${time} gibi yeniden açılır.`);
  await expect(page.getByText('Token eklersen')).toBeVisible();
  // Nothing was read, so nothing may claim to be fresh.
  await expect(page.getByRole('button', { name: 'Yenile' })).toBeEnabled();
  await expect(page.getByText('Güncellendi')).toHaveCount(0);
});

test('one broken project does not affect the others', async ({ page, context }) => {
  const world = healthy();
  world.intercept = ({ url }) => (url.pathname.startsWith(`/repos/${repoOf('celtikci')}/issues`) ? failure(502) : null);
  await serveGitHub(context, world);
  await page.goto('/');

  await expect(cardOf(page, 'Çeltikci hukuk sitesi')).toContainText('GitHub şu an yanıt vermiyor (502)');
  await expect(cardOf(page, 'Optik sınav koçu')).toContainText('Sağlam');
});

test('an expired token is explained and public projects stay visible', async ({ page, context }) => {
  await context.addInitScript(() => localStorage.setItem('test-hub-token', 'expired'));
  await serveGitHub(context, healthy());
  await page.goto('/');

  await expect(page.getByRole('alert')).toContainText('Token geçersiz ya da süresi dolmuş.');
  await expect(cardOf(page, 'Çeltikci hukuk sitesi')).toContainText('Sağlam');
  await page.getByRole('link', { name: 'Yeni token ekle' }).click();
  await expect(page.getByRole('heading', { name: 'Ayarlar' })).toBeVisible();
});

test('a missing permission is named and never shown as healthy', async ({ page, context }) => {
  await signIn(context);
  const world = healthy();
  world.repos[repoOf('soundapp')].denied = ['Issues'];
  await serveGitHub(context, world);
  await page.goto('/');

  await expect(cardOf(page, 'SoundApp')).toContainText('İzin eksik');
  await expect(cardOf(page, 'SoundApp')).not.toContainText('açık sorun');
  await expect(page.getByRole('region', { name: 'İlgilenmen gerekenler' })).toContainText("SoundApp Token'da eksik okuma izni: Issues");
});

test('refreshes by itself while open, and not while hidden', async ({ page, context }) => {
  await page.clock.install();
  await signIn(context);
  const calls = await serveGitHub(context, healthy());
  await page.goto('/');
  await expect(page.getByText('Her şey yolunda')).toBeVisible();

  const rounds = () => calls.filter((call) => call.url.endsWith('/rate_limit')).length;
  expect(rounds()).toBe(1);
  await page.clock.runFor(4 * 60_000);
  expect(rounds()).toBe(1);
  // Small steps: a long one would also run out the time limit of the requests.
  await expect
    .poll(async () => {
      await page.clock.runFor(5_000);
      return rounds();
    }, { intervals: [20] })
    .toBe(2);

  await expect(page.getByText('Güncellendi: az önce')).toBeVisible();
  await page.evaluate(() => Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true }));
  await page.clock.runFor(20 * 60_000);
  expect(rounds()).toBe(2);
});
