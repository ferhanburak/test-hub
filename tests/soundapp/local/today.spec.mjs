import { createMember, expect, expectNoOverflow, readDoc, setClock, test, writeDoc } from '../support.mjs';

const istanbul = (ms = Date.now()) => new Date(ms).toLocaleDateString('sv-SE', { timeZone: 'Europe/Istanbul' });
// The song of the day is written when the first page asks for it.
async function songOf(day = istanbul()) {
  await expect.poll(() => readDoc(`secondAnswers/${day}`)).not.toBeNull();
  return Number((await readDoc(`secondAnswers/${day}`)).trackId) - 900000;
}
const listen = (page, seconds) => page.getByRole('button', { name: `${seconds} sn dinle`, exact: true });
const skip = (page) => page.getByRole('button', { name: /^Bilemedim/ });

async function guess(page, number) {
  await page.getByLabel('Tahminin').fill(`Deneme Şarkı ${number}`);
  await page.getByRole('list', { name: 'Arama sonuçları' })
    .getByRole('button')
    .filter({ has: page.getByText(`Deneme Şarkı ${number}`, { exact: true }) })
    .click();
}

async function crewOf(members, code = 'OKUL22') {
  await writeDoc(`crews/${code}`, {
    name: 'Okul',
    emoji: '🎧',
    ownerId: members[0].uid,
    members: members.map((m) => m.uid),
    memberNames: Object.fromEntries(members.map((m) => [m.uid, m.name])),
  });
}

test('SND-WEB-042 guest plays on the first screen and keeps the result after signing in', async ({ openPhone }) => {
  const ada = await createMember('ada');
  const page = await openPhone();
  await page.goto('/');
  await listen(page, 1).click();
  // The clip stops by itself after one second.
  await expect(page.getByRole('button', { name: 'Durdur' })).toBeVisible();
  await expect(listen(page, 1)).toBeVisible();
  await expectNoOverflow(page);

  const song = await songOf();
  await guess(page, song === 1 ? 2 : 1);
  await expect(page.locator('.os-status')).toContainText(/Yanlış|Sanatçı doğru/);
  await expect(skip(page)).toBeVisible();
  // The round survives a reload and continues on the home page.
  await page.goto('/bugun');
  await expect(listen(page, 2)).toBeVisible();
  await guess(page, song);
  await expect(page.getByText('2 saniyede tanıdın')).toBeVisible();
  await expect(page.getByRole('link', { name: `Deneme Şarkı ${song}` })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Sonucun kaybolmasın' })).toBeVisible();
  expect(await readDoc(`secondRuns/${istanbul()}_${ada.uid}`)).toBeNull();

  await page.getByRole('main').getByRole('link', { name: 'Giriş yap' }).click();
  await page.getByLabel('E-posta').fill(ada.email);
  await page.getByLabel('Şifre').fill('deneme-123');
  await page.locator('form').getByRole('button', { name: 'Giriş yap' }).click();
  await page.waitForURL('**/bugun');
  await expect(page.getByText('+80 puan')).toBeVisible();
  expect(await readDoc(`secondRuns/${istanbul()}_${ada.uid}`)).toMatchObject({ won: true, points: 80 });
  await expect.poll(async () => (await readDoc(`users/${ada.uid}`)).streak).toBe(1);
});

test('SND-WEB-042 five skips end the round and show the song', async ({ openPhone }) => {
  const page = await openPhone(await createMember('ada'));
  await page.goto('/bugun');
  for (const seconds of [1, 2, 4, 8, 15]) {
    await expect(page.locator('.os-label b')).toHaveText(`${seconds} sn`);
    await skip(page).click();
  }
  await expect(page.getByText('Bu sefer olmadı')).toBeVisible();
  await expect(page.getByRole('link', { name: `Deneme Şarkı ${await songOf()}` })).toBeVisible();
  const message = new URL(await page.getByRole('link', { name: 'WhatsApp' }).getAttribute('href')).searchParams.get('text');
  expect(message).toContain('/bugun');
  expect(message).not.toContain('Deneme Şarkı');
  await page.reload();
  await expect(page.getByText('Bu sefer olmadı')).toBeVisible();
});

test('SND-WEB-043 crew results open after your own round and the streak grows', async ({ openPhone }) => {
  const [ada, bora] = [await createMember('ada'), await createMember('bora')];
  await crewOf([ada, bora]);
  await writeDoc(`users/${ada.uid}`, {
    uid: ada.uid, username: 'ada', bio: '', genres: [], createdAt: '2026-01-01T00:00:00.000Z',
    streak: 4, longestStreak: 4, lastAnswerDate: istanbul(Date.now() - 86_400_000),
  });
  await writeDoc(`secondRuns/${istanbul()}_${bora.uid}`, { tries: [{ kind: 'skip' }, { kind: 'skip' }, { kind: 'right' }], done: true, won: true, points: 60 });

  const page = await openPhone(ada);
  await page.waitForURL('**/bugun');
  const row = page.getByRole('row').filter({ hasText: 'bora' });
  await expect(row).toContainText('oynadı, sonucu sen oynayınca açılır');
  await expect(row).not.toContainText('4 sn');
  await expect(page.getByLabel(/^4 günlük seri/)).toBeVisible();

  await guess(page, await songOf());
  await expect(page.getByText('1 saniyede tanıdın')).toBeVisible();
  await expect(row).toContainText('4 sn');
  await expect(page.getByLabel(/^5 günlük seri, bugün 1\/3/)).toBeVisible();
  expect(await readDoc(`users/${ada.uid}`)).toMatchObject({ streak: 5, longestStreak: 5, lastAnswerDate: istanbul() });
  await expectNoOverflow(page);

  await page.goto('/ekip/OKUL22');
  await expect(row).toContainText('4 sn');
  await expect(page.locator('section').filter({ hasText: 'Haftalık ekip ligi' }).getByRole('listitem').first()).toContainText('100');
});

test('SND-WEB-043 the menu leads to every part of the app', async ({ openPhone }) => {
  const page = await openPhone(await createMember('ada'));
  await page.waitForURL('**/bugun');
  const dock = page.getByRole('navigation', { name: 'Bölümler' });
  for (const [label, path] of [['Oyna', '/oyna'], ['Keşfet', '/feed'], ['Ekip', '/ekip'], ['Profil', '/profile/ada'], ['Bugün', '/bugun']]) {
    await dock.getByRole('link', { name: label }).click();
    await page.waitForURL(`**${path}`);
    await expect(dock.getByRole('link', { name: label })).toHaveAttribute('aria-current', 'page');
    await expectNoOverflow(page);
  }
  await page.goto('/feed');
  const tabs = page.getByRole('navigation', { name: 'Keşfet' });
  await expect(tabs.getByRole('link')).toHaveText(['Akış', 'Müzik bul', 'Eşleşme', 'Listeler', 'Konserler']);
  await tabs.getByRole('link', { name: 'Eşleşme' }).click();
  await page.waitForURL('**/match');
  await expect(tabs.getByRole('link', { name: 'Eşleşme' })).toHaveAttribute('aria-current', 'page');

  await page.goto('/oyna');
  await page.getByRole('main').getByRole('link', { name: /^Dinle ve bil/ }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Dinle ve bil' })).toBeVisible();
});

test('SND-WEB-042 a new day brings a new round', async ({ openPhone }) => {
  const page = await openPhone();
  await page.goto('/bugun');
  const first = await songOf();
  await guess(page, first);
  await expect(page.getByText('1 saniyede tanıdın')).toBeVisible();
  const tomorrow = Date.now() + 86_400_000;
  await setClock(new Date(tomorrow).toISOString());
  await page.reload();
  await expect(listen(page, 1)).toBeVisible();
  expect(await songOf(istanbul(tomorrow))).not.toBe(first);
});
