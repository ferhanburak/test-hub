import { expect, test } from '@playwright/test';
import { expectAccessible } from '../a11y.mjs';
import { healthy, repoOf, serveGitHub, TOKEN } from './github.mjs';

const stored = (page) => page.evaluate(() => ({ ...localStorage }));

test('tries a token before keeping it and shows what it can read', async ({ page, context }, testInfo) => {
  const world = healthy();
  world.repos[repoOf('tracksnap')].denied = ['Actions'];
  delete world.repos[repoOf('soundapp')];
  await serveGitHub(context, world);
  await page.goto('/#/ayarlar');
  await expectAccessible(page, testInfo);

  await page.getByLabel('Token', { exact: true }).fill('mistyped');
  await page.getByRole('button', { name: 'Kaydet' }).click();
  await expect(page.getByText("GitHub bu token'ı kabul etmedi.")).toBeVisible();
  expect(await stored(page)).not.toHaveProperty('test-hub-token');

  await page.getByLabel('Token', { exact: true }).fill(` ${TOKEN} `);
  await page.getByRole('button', { name: 'Kaydet' }).click();
  const seen = page.getByRole('list', { name: "Token'ın gördüğü projeler" }).getByRole('listitem');
  await expect(seen).toHaveText([
    /Çeltikci hukuk sitesi: okunuyor/,
    /SoundApp: token'ın erişimi yok/,
    /TrackSnap: eksik okuma izni: Actions/,
    /Mülakat koçu: okunuyor/,
    /Optik sınav koçu: okunuyor/,
  ]);
  expect((await stored(page))['test-hub-token']).toBe(TOKEN);
  await expectAccessible(page, testInfo);
});

test('removing the token removes private data from the page and the browser', async ({ page, context }) => {
  await serveGitHub(context, healthy());
  await page.goto('/#/ayarlar');
  await page.getByLabel('Token', { exact: true }).fill(TOKEN);
  await page.getByRole('button', { name: 'Kaydet' }).click();
  await expect(page.getByText('TrackSnap: okunuyor')).toBeVisible();
  await expect.poll(async () => (await stored(page))['test-hub-snapshot'] ?? '').toContain('TRK-MOB-001');

  await page.getByRole('button', { name: "Kayıtlı token'ı sil" }).click();
  await expect(page.getByRole('button', { name: "Kayıtlı token'ı sil" })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Yenile' })).toBeEnabled();
  const left = await stored(page);
  expect(left).not.toHaveProperty('test-hub-token');
  expect(JSON.stringify(left)).not.toContain('TRK-MOB');
  await page.goto('/#/p/tracksnap');
  await expect(page.getByText('Private repo: görmek için token gerekli.')).toBeVisible();
});

test('adds a repository and removes it again', async ({ page, context }, testInfo) => {
  const world = healthy();
  world.repos['ferhanburak/yeni-proje'] = { ...world.repos[repoOf('celtikci')], private: false, cards: [], runs: [] };
  await serveGitHub(context, world);
  await page.goto('/#/ayarlar');
  await page.getByLabel('Token', { exact: true }).fill(TOKEN);
  await page.getByRole('button', { name: 'Kaydet' }).click();

  await page.getByRole('button', { name: 'Repolarımı listele' }).click();
  await expect(page.getByRole('option')).toHaveText(['Repo seç…', 'ferhanburak/yeni-proje']);
  await page.getByRole('combobox', { name: 'Eklenecek repo' }).selectOption('ferhanburak/yeni-proje');
  await page.getByRole('button', { name: 'Ekle' }).click();
  await expect(page.getByText('ferhanburak/yeni-proje eklendi.')).toBeVisible();
  await expectAccessible(page, testInfo);

  await page.getByRole('link', { name: 'ferhanburak/yeni-proje' }).click();
  await expect(page.getByText('Bu repoda kart yok (tests/catalog).')).toBeVisible();
  await expect(page.getByText('Koşu yok', { exact: true })).toBeVisible();

  await page.goto('/#/ayarlar');
  await page.getByRole('button', { name: 'ferhanburak/yeni-proje projesini kaldır' }).click();
  await expect(page.getByRole('link', { name: 'ferhanburak/yeni-proje' })).toHaveCount(0);
});

test('starts even when the kept data is damaged', async ({ page, context }) => {
  await context.addInitScript(() => {
    if (sessionStorage.getItem('seeded')) return;
    sessionStorage.setItem('seeded', '1');
    localStorage.setItem('test-hub-projects', '{broken');
    localStorage.setItem('test-hub-snapshot', JSON.stringify({ version: 1, value: { entries: { celtikci: { data: { rows: [{}] } } }, live: {} } }));
  });
  await serveGitHub(context, healthy());
  await page.goto('/#/p/celtikci');

  const heading = page.getByRole('heading', { level: 1 });
  await expect(heading).toBeVisible();
  if ((await heading.textContent()) === 'Panel açılamadı') await page.getByRole('button', { name: 'Temizle ve yeniden aç' }).click();
  await expect(page.getByRole('link', { name: 'Giriş ekranı açılıyor' })).toBeVisible();
});
