import fs from 'node:fs';
import { addShelf, createMember, expect, expectNoOverflow, login, readDoc, serverState, setClock, test, writeDoc } from '../support.mjs';

const today = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Istanbul' });
const answerOf = async (day = today()) => Number((await readDoc(`musicdleAnswers/${day}`)).trackId) - 900000;

// Guesses "Deneme Şarkı <number>" in the open Müzikdle game.
async function guess(page, number) {
  const input = page.locator('#md-guess');
  await expect(input).toBeEnabled();
  await input.fill(`Deneme Şarkı ${number}`);
  const option = page.locator('ul li button').filter({ has: page.getByText(`Deneme Şarkı ${number}`, { exact: true }) });
  await option.click();
}

// Songs that are not the answer.
const wrongSongs = (answer, count) => Array.from({ length: count + 1 }, (_, i) => i + 1).filter((n) => n !== answer).slice(0, count);

test('SND-WEB-029 invited friend registers and both follow each other', async ({ openPhone }) => {
  const ada = await createMember('ada');
  const inviter = await openPhone(ada);
  await inviter.goto('/profile/ada');
  // Without a share sheet the link is copied, or shown when copying is blocked.
  await inviter.evaluate(() => {
    navigator.share = undefined;
    navigator.clipboard.writeText = async (text) => {
      window.copied = text;
    };
  });
  await inviter.getByRole('button', { name: 'Arkadaşını çağır' }).click();
  await expect(inviter.getByText('Bağlantı kopyalandı')).toBeVisible();
  const link = (await inviter.evaluate(() => window.copied)).match(/http\S+/)[0];
  expect(new URL(link).searchParams.get('davet')).toBe('ada');

  const guest = await openPhone();
  await guest.goto(link);
  await guest.getByRole('complementary', { name: 'Davet' }).getByRole('link', { name: 'Üye ol' }).click();
  await expect(guest.locator('.invite-note')).toContainText('@ada');

  await guest.getByLabel('E-posta').fill('isil@example.com');
  await guest.getByLabel('Şifre').fill('deneme-123');
  await guest.getByLabel('Kullanıcı adı').fill('Ada');
  await guest.getByRole('button', { name: 'Hesap oluştur' }).click();
  await expect(guest.getByRole('alert').filter({ hasText: 'alınmış' })).toBeVisible();

  await guest.getByLabel('Kullanıcı adı').fill('Işıl Çağ');
  await expect(guest.getByText('@isilcag')).toBeVisible();
  await expectNoOverflow(guest);
  await guest.getByRole('button', { name: 'Hesap oluştur' }).click();

  await expect(guest.getByRole('heading', { name: 'Neleri seversin?' })).toBeVisible();
  const artists = guest.getByRole('group', { name: 'Sanatçılar' }).getByRole('button');
  for (const index of [0, 1, 2]) await artists.nth(index).click();
  await expectNoOverflow(guest);
  await guest.getByRole('button', { name: 'Devam et' }).click();
  await expect(guest.getByRole('heading', { name: 'Hazırsın' })).toBeVisible();
  await guest.getByRole('main').getByRole('link', { name: 'Oyna' }).click();
  await expect(guest.getByRole('button', { name: '1 sn dinle' })).toBeVisible();

  const { uid } = await readDoc('usernames/isilcag');
  expect(await readDoc(`users/${uid}`)).toMatchObject({ username: 'isilcag', invitedBy: ada.uid });
  expect(await readDoc(`users/${uid}`)).not.toHaveProperty('email');
  expect(await readDoc(`users/${ada.uid}`)).toMatchObject({ invites: 1 });
  expect(await readDoc(`follows/${uid}_${ada.uid}`)).toBeTruthy();
  expect(await readDoc(`follows/${ada.uid}_${uid}`)).toBeTruthy();
  await inviter.goto('/notifications');
  await expect(inviter.getByText('seni takip etmeye başladı')).toBeVisible();
});

test('SND-WEB-030 Müzikdle keeps guesses, scores once and can be shared', async ({ openPhone }) => {
  const ada = await createMember('ada');
  const page = await openPhone(ada);
  await page.goto('/quiz');
  await expect(page.locator('#md-guess')).toBeEnabled();
  const answer = await answerOf();

  await guess(page, wrongSongs(answer, 1)[0]);
  await expect(page.getByText('1 tahmin', { exact: true })).toBeVisible();
  await page.evaluate(() => localStorage.removeItem('musicdle-daily'));
  await page.reload();
  await expect(page.getByText('1 tahmin', { exact: true })).toBeVisible();

  await guess(page, answer);
  await expect(page.getByText('Buldun! 2 tahminde')).toBeVisible();
  await expect(page.getByText('+110 puan')).toBeVisible();
  await expectNoOverflow(page);
  expect(await readDoc(`musicdleDaily/${today()}_${ada.uid}`)).toMatchObject({ guesses: 2, points: 110 });

  const message = new URL(await page.getByRole('link', { name: 'WhatsApp' }).getAttribute('href')).searchParams.get('text');
  expect(message).toContain('🟩');
  expect(message).toContain('davet=ada');
  expect(message).not.toContain(`Deneme Şarkı ${answer}`);

  // Story card: 1080×1920, read from the PNG header.
  await page.evaluate(() => {
    navigator.canShare = undefined;
  });
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Hikâye' }).click();
  const png = fs.readFileSync(await (await download).path());
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1080, 1920]);

  await page.reload();
  await expect(page.getByText('Buldun! 2 tahminde')).toBeVisible();
  await expect(page.locator('#md-guess')).toHaveCount(0);
  expect(await readDoc(`musicdleStats/${ada.uid}`)).toMatchObject({ totalPoints: 110, dailyWins: 1 });
});

test('SND-WEB-030 giving up needs three guesses and a confirmation', async ({ openPhone }) => {
  const ada = await createMember('ada');
  const page = await openPhone(ada);
  await page.goto('/quiz');
  await expect(page.locator('#md-guess')).toBeEnabled();
  const answer = await answerOf();
  const giveUp = page.getByRole('button', { name: 'Pes et', exact: true });

  for (const [index, number] of wrongSongs(answer, 3).entries()) {
    await expect(giveUp).toHaveCount(0);
    await guess(page, number);
    await expect(page.getByText(`${index + 1} tahmin`, { exact: true })).toBeVisible();
  }
  await giveUp.click();
  await page.getByRole('button', { name: 'Devam et' }).click();
  await expect(page.locator('#md-guess')).toBeVisible();
  await giveUp.click();
  await expectNoOverflow(page);
  await page.getByRole('button', { name: 'Cevabı göster' }).click();
  await expect(page.getByText('Cevap buydu')).toBeVisible();
  await expect(page.getByText(`Deneme Şarkı ${answer}`, { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByText('Cevap buydu')).toBeVisible();
  expect(await readDoc(`musicdleDaily/${today()}_${ada.uid}`)).toBeNull();
});

test('SND-WEB-031 everyone gets the same song and a new one starts the next day', async ({ openPhone }) => {
  const phones = [await openPhone(await createMember('ada')), await openPhone(await createMember('bora')), await openPhone()];
  for (const page of phones) {
    await page.goto('/quiz');
    await expect(page.locator('#md-guess')).toBeEnabled();
  }
  const answer = await answerOf();
  for (const page of phones) {
    await guess(page, answer);
    await expect(page.getByText('Buldun! 1 tahminde')).toBeVisible();
  }

  const tomorrow = new Date(Date.now() + 86400000);
  await setClock(tomorrow.toISOString());
  const [page] = phones;
  await page.clock.setFixedTime(tomorrow);
  await page.goto('/quiz');
  await expect(page.locator('#md-guess')).toBeEnabled();
  expect(await answerOf(today())).toBe(answer);
  expect(await readDoc(`musicdleAnswers/${tomorrow.toLocaleDateString('sv-SE', { timeZone: 'Europe/Istanbul' })}`)).toBeTruthy();
});

test('SND-WEB-032 a song gift stays a surprise until it is opened', async ({ openPhone }) => {
  const ada = await createMember('ada');
  const bora = await createMember('bora');
  await writeDoc('pushTokens/bora-phone', { uid: bora.uid });
  const sender = await openPhone(ada);
  const receiver = await openPhone(bora);

  await sender.goto('/profile/bora');
  await sender.getByRole('button', { name: 'Şarkı gönder' }).click();
  const sheet = sender.getByRole('dialog');
  await sheet.getByLabel('Şarkı ara').fill('Deneme Şarkı 7');
  await sheet.getByRole('button', { name: 'Ara', exact: true }).click();
  await sheet.getByRole('button', { name: /Deneme Şarkı 7 / }).click();
  await sheet.getByLabel(/Kısa not/).fill('Bu tam senlik');
  await expectNoOverflow(sender);
  await sheet.getByRole('button', { name: 'Şarkıyı gönder' }).click();
  await expect(sender).toHaveURL(/\/chat\//);

  // The push goes out once and never names the song or the note.
  await expect.poll(async () => (await serverState()).pushes.length).toBe(1);
  const push = JSON.stringify((await serverState()).pushes);
  expect(push).toContain('sana bir şarkı gönderdi');
  expect(push).toContain('/chat/');
  expect(push).not.toContain('Deneme Şarkı');
  expect(push).not.toContain('senlik');

  await receiver.goto('/chat');
  await expect(receiver.getByText('Şarkı hediyesi')).toBeVisible();
  await receiver.goto('/notifications');
  await receiver.getByRole('link', { name: /sana bir şarkı gönderdi/ }).click();
  await expect(receiver).toHaveURL(/\/chat\//);
  await expect(receiver.getByText('@ada sana bir şarkı gönderdi')).toBeVisible();
  await expect(receiver.getByText('Bu tam senlik')).toHaveCount(0);
  await receiver.getByRole('button', { name: 'Aç', exact: true }).click();
  await expect(receiver.getByText('Bu tam senlik')).toBeVisible();
  await receiver.getByRole('button', { name: /Deneme Şarkı 7 önizlemesini oynat/ }).click();
  await expect(receiver.getByRole('button', { name: 'Durdur' })).toBeVisible();
  await expectNoOverflow(receiver);
  await receiver.reload();
  await expect(receiver.getByText('Bu tam senlik')).toBeVisible();
});

test('SND-WEB-033 profile song and year recap work on a phone', async ({ openPhone }) => {
  const ada = await createMember('ada');
  const bora = await createMember('bora');
  await addShelf(ada, [1, 5]);
  const page = await openPhone(ada);
  await page.goto('/profile/ada');
  await page.getByRole('button', { name: 'Profili düzenle' }).click();
  const editor = page.getByRole('region', { name: 'Profili düzenle' });
  await editor.getByRole('button', { name: '+ Şarkı seç' }).click();
  await editor.getByLabel('Şarkı ara').fill('Deneme Şarkı 9');
  await editor.getByRole('button', { name: 'Ara', exact: true }).click();
  await editor.getByRole('button', { name: /Deneme Şarkı 9 / }).click();
  await editor.getByRole('button', { name: 'Kaydet', exact: true }).click();
  await expect(page.getByText('Profil şarkısı')).toBeVisible();
  await expectNoOverflow(page);

  // Profile buttons must not sit under the avatar.
  const avatar = await page.locator('.pf-avatar').boundingBox();
  const actions = await page.locator('.pf-actions').boundingBox();
  expect(actions.y).toBeGreaterThanOrEqual(avatar.y + avatar.height - 1);

  const visitor = await openPhone(bora);
  await visitor.goto('/profile/ada');
  const play = visitor.getByRole('button', { name: /Deneme Şarkı 9 önizlemesini oynat/ });
  await expect(play).toBeVisible();
  await play.click();
  await expect(visitor.locator('.pf-song').getByRole('button', { name: 'Durdur' })).toBeVisible();

  await page.getByRole('link', { name: '2026 özetim' }).click();
  const slides = page.locator('.rc-slide');
  await expect(slides.first()).toBeVisible();
  const count = await slides.count();
  expect(count).toBeGreaterThanOrEqual(4);
  for (let index = 1; index < count; index += 1) {
    await page.getByRole('button', { name: 'İleri' }).click();
    // Wait for the smooth scroll to end; clicking earlier would interrupt it.
    await expect.poll(() => page.locator('.rc-track').evaluate((el) => el.scrollLeft / el.clientWidth)).toBeCloseTo(index, 2);
  }
  await page.getByRole('button', { name: 'Görseli hazırla' }).click();
  const story = page.locator('.rc-story');
  await expect(story).toBeVisible();
  expect(await story.evaluate(async (img) => (await img.decode(), [img.naturalWidth, img.naturalHeight]))).toEqual([1080, 1920]);
  await expectNoOverflow(page);
});

test('SND-WEB-037 the admin sees invites and feedback', async ({ openPhone }) => {
  // One of the two admin accounts listed in the app.
  const admin = await createMember('yonetici', '8W9y53VkIdQ6OlAyVq6vMMT0tSN2');
  const ada = await createMember('ada');
  await writeDoc(`users/${admin.uid}`, { uid: admin.uid, username: 'yonetici', invites: 1, createdAt: new Date().toISOString() });
  await writeDoc(`users/${ada.uid}`, { uid: ada.uid, username: 'ada', invitedBy: admin.uid, createdAt: new Date().toISOString() });

  const member = await openPhone(ada);
  await member.goto('/quiz');
  await member.getByRole('button', { name: 'Menü' }).click();
  await member.getByRole('dialog').getByRole('button', { name: 'Geri bildirim' }).click();
  const sheet = member.getByRole('dialog');
  await sheet.getByRole('button', { name: 'Bir şey bozuk' }).click();
  await sheet.locator('textarea').fill('3.4 bildirim gelmedi');
  await expectNoOverflow(member);
  await sheet.getByRole('button', { name: 'Gönder' }).click();
  await expect(sheet.getByText('Teşekkürler')).toBeVisible();

  // Only admins can read the notes.
  expect(await member.evaluate(async () => (await fetch('/api/feedback')).status)).toBe(401);

  const page = await openPhone(admin);
  await page.goto('/istatistik');
  await expect(page.getByText('3.4 bildirim gelmedi')).toBeVisible();
  await expect(page.getByText(/Davet bağlantısıyla gelen 1 üye/)).toBeVisible();
  await expectNoOverflow(page);
});

test('SND-WEB-038 iPhone members get the add to home screen steps on day two', async ({ openPhone }) => {
  const ada = await createMember('ada');
  const userAgent =
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
  const page = await openPhone(undefined, { userAgent });
  const card = page.getByRole('complementary', { name: 'Ana ekrana ekle' });
  await login(page, ada);
  await page.goto('/quiz');
  await expect(page.locator('#md-guess')).toBeEnabled();
  // The card waits four seconds; it must stay away on the first day.
  await page.waitForTimeout(5000);
  await expect(card).toHaveCount(0);

  await page.evaluate(() => localStorage.setItem('soundapp-install', JSON.stringify({ first: '2020-01-01' })));
  await page.reload();
  await expect(card).toBeVisible({ timeout: 10_000 });
  await expectNoOverflow(page);
  await card.getByRole('button', { name: 'Ekle' }).click();
  await expect(page.getByRole('dialog').getByRole('listitem')).toHaveCount(3);
  await page.getByRole('button', { name: 'Tamam' }).click();
  await page.reload();
  await page.waitForTimeout(5000);
  await expect(card).toHaveCount(0);
});
