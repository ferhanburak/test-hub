import { expect, test } from '@playwright/test';
import { expectAccessible } from '../a11y.mjs';
import { card, failure, healthy, hoursAgo, issue, repoOf, run, serveGitHub, signIn } from './github.mjs';

test('opens from the overview and shows runs, documents and tests', async ({ page, context }, testInfo) => {
  await serveGitHub(context, healthy());
  await page.goto('/');
  await page.getByRole('link', { name: 'Çeltikci hukuk sitesi' }).click();

  await expect(page).toHaveTitle('Çeltikci hukuk sitesi · test-hub');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Çeltikci hukuk sitesi');
  await expect(page.getByRole('link', { name: 'Test raporu' })).toHaveAttribute(
    'href',
    'https://github.com/ferhanburak/celtikci-law-firm/blob/main/docs/analysis/TEST-REPORT.md',
  );
  await expect(page.getByRole('link', { name: 'Giriş ekranı açılıyor' })).toHaveAttribute('href', /tests\/catalog\/CLT-WEB-001\.md$/);
  await expect(page.getByRole('link', { name: /^başarısız · commit · / })).toBeVisible();
  await expect(page.getByText('Son 3 koşuda başarı %67 · ortalama 3 dk')).toBeVisible();
  await expectAccessible(page, testInfo);
});

test('filters and searches the tests', async ({ page, context }) => {
  const world = healthy();
  world.repos[repoOf('celtikci')].issues = [issue(4, 'CLT-WEB-002')];
  await serveGitHub(context, world);
  await page.goto('/#/p/celtikci');

  const rows = page.locator('tbody tr');
  await expect(rows).toHaveCount(3);
  await page.getByRole('button', { name: 'kaldı (1)' }).click();
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText('CLT-WEB-002');
  await expect(page.getByRole('button', { name: 'kaldı (1)' })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'tümü (3)' }).click();
  await page.getByRole('searchbox', { name: 'Testlerde ara' }).fill('CIKIS');
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText('Çıkış yapınca');
  await page.getByRole('searchbox').fill('yok böyle bir şey');
  await expect(page.getByText('Bu aramaya uyan test yok.')).toBeVisible();
});

test('adds a note to a failing test', async ({ page, context }, testInfo) => {
  await signIn(context);
  const world = healthy();
  world.repos[repoOf('tracksnap')].issues = [issue(12, 'TRK-MOB-001')];
  const calls = await serveGitHub(context, world);
  await page.goto('/#/p/tracksnap');

  await page.getByRole('button', { name: 'Not ekle' }).click();
  await expect(page.getByRole('button', { name: 'Gönder' })).toBeDisabled();
  await page.getByRole('textbox', { name: 'Sorun #12 için not' }).fill('Yarın bakacağım');
  await expectAccessible(page, testInfo);
  await page.getByRole('button', { name: 'Gönder' }).click();

  await expect(page.getByRole('button', { name: 'Not eklendi · yeni not' })).toBeVisible();
  const posts = calls.filter((call) => call.method === 'POST');
  expect(posts).toHaveLength(1);
  expect(posts[0].url).toBe('https://api.github.com/repos/ferhanburak/carfollow/issues/12/comments');
  expect(JSON.parse(posts[0].body).body).toContain('Yarın bakacağım');
});

test('keeps the note text when GitHub refuses it', async ({ page, context }) => {
  await signIn(context);
  const world = healthy();
  world.repos[repoOf('tracksnap')].issues = [issue(12, 'TRK-MOB-001')];
  world.intercept = ({ method }) => (method === 'POST' ? failure(403) : null);
  await serveGitHub(context, world);
  await page.goto('/#/p/tracksnap');

  await page.getByRole('button', { name: 'Not ekle' }).click();
  await page.getByRole('textbox', { name: 'Sorun #12 için not' }).fill('Kaybolmasın');
  await page.getByRole('button', { name: 'Gönder' }).click();
  await expect(page.getByRole('alert')).toHaveText("Token'ın bu repoda yazma izni yok.");
  await expect(page.getByRole('textbox', { name: 'Sorun #12 için not' })).toHaveValue('Kaybolmasın');
});

test('starts an analysis once and then shows that it runs', async ({ page, context }) => {
  await page.clock.install();
  await signIn(context);
  const world = healthy();
  const calls = await serveGitHub(context, world);
  await page.goto('/#/p/soundapp');

  await page.getByLabel('Önce bakılacak alan (isteğe bağlı)').fill('giriş');
  await page.getByRole('button', { name: 'Analiz ve test üret' }).click();
  await expect(page.getByText('Başlatıldı.')).toBeVisible();
  world.repos[repoOf('soundapp')].analyzeRuns = [run(null, { created_at: hoursAgo(0) })];
  await page.clock.runFor(7_000);
  await expect(page.getByRole('button', { name: 'Analiz sürüyor' })).toBeDisabled();

  const posts = calls.filter((call) => call.method === 'POST');
  expect(posts).toHaveLength(1);
  expect(JSON.parse(posts[0].body)).toEqual({ ref: 'main', inputs: { focus: 'giriş', 'max-cards': '25' } });
});

test('says when a workflow is switched off and when emulator tests last ran', async ({ page, context }) => {
  const world = healthy();
  Object.assign(world.repos[repoOf('mulakat-kocu')], {
    cards: [card('MLK-MOB-018', { env: 'e2e-emulator' }), card('MLK-MOB-019', { env: 'e2e-device' })],
    deviceRuns: [run('success', { created_at: hoursAgo(72), event: 'schedule' })],
    workflows: ['test-hub.yml', { file: 'test-hub-device.yml', state: 'disabled_inactivity' }],
  });
  await serveGitHub(context, world);
  await page.goto('/#/p/mulakat-kocu');

  await expect(page.getByText("GitHub'da kapalı duran workflow: test-hub-device.yml.")).toBeVisible();
  await expect(page.getByText('Emülatör testleri 3 gün önce geçti.')).toBeVisible();
  await expect(page.locator('tbody tr').first()).toContainText('emülatörde · 3 gün önce');
  await expect(page.locator('tbody tr').last()).toContainText('telefonda · tarih kayıtlı değil');
  await expect(page.getByText('test-hub-analyze.yml yok.')).toBeVisible();
});

test('an unknown address leads back to the projects', async ({ page, context }) => {
  await serveGitHub(context, healthy());
  await page.goto('/#/p/olmayan');

  await expect(page.getByRole('heading', { name: 'Sayfa bulunamadı' })).toBeVisible();
  await page.getByRole('link', { name: 'Projelere dön' }).click();
  await expect(page.getByRole('link', { name: 'Çeltikci hukuk sitesi' })).toBeVisible();
});

test('release page names blockers and warnings', async ({ page, context }, testInfo) => {
  await signIn(context);
  const world = healthy();
  world.repos[repoOf('soundapp')].issues = [issue(7, 'SND-WEB-001')];
  world.repos[repoOf('tracksnap')].issues = [issue(8, 'TRK-MOB-003')];
  await serveGitHub(context, world);
  await page.goto('/#/release');

  const project = (name) => page.getByRole('article').filter({ has: page.getByRole('heading', { name }) });
  await expect(project('SoundApp')).toContainText('Hazır değil');
  await expect(project('SoundApp')).toContainText('Kalan kritik test: SND-WEB-001.');
  await expect(project('TrackSnap')).toContainText('Uyarılarla hazır');
  await expect(project('Optik sınav koçu')).toContainText('1 kritik testin hepsi geçiyor.');
  await expectAccessible(page, testInfo);
});
