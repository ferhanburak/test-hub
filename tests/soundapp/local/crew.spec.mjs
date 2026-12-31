import { addShelf, createMember, expect, expectNoOverflow, readDoc, setClock, test, writeDoc } from '../support.mjs';

const today = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Istanbul' });
const monday = (day) => {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7));
  return date.toISOString().slice(0, 10);
};

const memberRow = (page, name) => page.locator('section').filter({ hasText: 'Üyeler' }).getByRole('listitem').filter({ hasText: `@${name}` });

test('SND-WEB-034 three phones create, join, leave and delete a crew', async ({ openPhone }) => {
  const [ada, bora, can] = [await createMember('ada'), await createMember('bora'), await createMember('can')];
  const owner = await openPhone(ada);
  owner.on('dialog', (dialog) => dialog.accept());
  await owner.goto('/ekip');
  await owner.getByLabel('Ekip adı').fill('Okul');
  await owner.getByRole('button', { name: 'Ekibi kur' }).click();
  await expect(owner).toHaveURL(/\/ekip\/[A-Z0-9]{6}$/);
  const code = owner.url().slice(-6);
  await expectNoOverflow(owner);

  // Bora opens the link, Can types the code.
  const second = await openPhone(bora);
  await second.goto(`/ekip/${code}?davet=ada`);
  await second.getByRole('button', { name: 'Ekibe katıl' }).click();
  await expect(memberRow(second, 'bora')).toBeVisible();
  const third = await openPhone(can);
  third.on('dialog', (dialog) => dialog.accept());
  await third.goto('/ekip');
  await third.getByLabel('Ekip kodu').fill(code);
  await third.getByRole('button', { name: 'Ekibe git' }).click();
  await third.getByRole('button', { name: 'Ekibe katıl' }).click();

  // Everyone sees all three without reloading.
  for (const page of [owner, second, third]) {
    for (const name of ['ada', 'bora', 'can']) await expect(memberRow(page, name)).toBeVisible();
    await expectNoOverflow(page);
  }
  await expect(second.getByRole('button', { name: 'Çıkar' })).toHaveCount(0);

  await third.getByRole('button', { name: 'Ekipten ayrıl' }).click();
  await expect(third).toHaveURL(/\/ekip$/);
  await expect(memberRow(owner, 'can')).toHaveCount(0);
  await third.goto(`/ekip/${code}`);
  await third.getByRole('button', { name: 'Ekibe katıl' }).click();
  await expect(memberRow(owner, 'can')).toBeVisible();

  await memberRow(owner, 'can').getByRole('button', { name: 'Çıkar' }).click();
  await expect(third.getByRole('button', { name: 'Ekibe katıl' })).toBeVisible();
  await expect(third.getByText('Haftalık ekip ligi')).toHaveCount(0);
  expect((await readDoc(`crews/${code}`)).members).toEqual([ada.uid, bora.uid]);

  await owner.getByRole('button', { name: 'Ekibi sil' }).click();
  await expect(second.getByRole('heading', { name: 'Ekip bulunamadı' })).toBeVisible();
  expect(await readDoc(`crews/${code}`)).toBeNull();
});

test('SND-WEB-035 three phones play "Bu şarkı kimin?" and score in the league', async ({ openPhone }) => {
  const members = [await createMember('ada'), await createMember('bora'), await createMember('can')];
  await addShelf(members[0], [1, 2, 3]);
  await addShelf(members[1], [9, 10, 11]);
  await addShelf(members[2], [17, 18, 19]);
  await writeDoc('crews/OKUL22', {
    name: 'Okul',
    emoji: '🎧',
    ownerId: members[0].uid,
    members: members.map((m) => m.uid),
    memberNames: Object.fromEntries(members.map((m) => [m.uid, m.name])),
  });

  const day = today();
  const phones = [];
  for (const member of members) phones.push(await openPhone(member));
  // Ada answers everything right, Bora only the first, Can nothing.
  const rights = [5, 1, 0];
  const expected = [120, 20, 0];

  for (const [who, page] of phones.entries()) {
    await page.goto('/ekip/OKUL22');
    await page.locator('section').filter({ hasText: 'Bu şarkı kimin?' }).getByRole('link', { name: 'Oyna' }).click();
    await expect(page).toHaveURL(/\/kimin$/);
    await expect(page.getByRole('heading', { name: 'Bu kimin?' })).toBeVisible();
    const { questions } = await readDoc(`whoseDaily/${day}_OKUL22_${members[who].uid}`);
    expect(questions).toHaveLength(5);

    for (const [index, question] of questions.entries()) {
      expect(question.owner).not.toBe(members[who].uid);
      await expect(page.getByText(question.item.name, { exact: true })).toBeVisible();
      await expectNoOverflow(page);
      const pick = index < rights[who] ? question.owner : question.options.find((o) => o.uid !== question.owner).uid;
      await page.locator('.wh-options').getByRole('button', { name: `@${question.options.find((o) => o.uid === pick).name}` }).click();
      await expect(page.getByRole('heading', { name: index < rights[who] ? 'Doğru, +20 puan' : 'Olmadı' })).toBeVisible();
      await page.getByRole('button', { name: index === 4 ? 'Sonucu gör' : 'Sonraki' }).click();
    }

    await expect(page.getByRole('heading', { name: `${rights[who]}/5 doğru` })).toBeVisible();
    if (expected[who]) await expect(page.getByText(`Haftalık lige +${expected[who]} puan eklendi.`)).toBeVisible();
    await page.reload();
    await expect(page.getByRole('heading', { name: `${rights[who]}/5 doğru` })).toBeVisible();
    const league = await readDoc(`leagues/${monday(day)}/players/${members[who].uid}`);
    expect(league?.points ?? 0).toBe(expected[who]);
  }

  await phones[1].goto('/ekip/OKUL22');
  const league = phones[1].locator('section').filter({ hasText: 'Haftalık ekip ligi' }).getByRole('listitem');
  await expect(league.first()).toContainText('@ada');
  await expect(league.first()).toContainText('120');
});

test('SND-WEB-035 a second crew does not add league points on the same day', async ({ openPhone }) => {
  const members = [await createMember('ada'), await createMember('bora'), await createMember('can')];
  await addShelf(members[1], [9, 10, 11]);
  await addShelf(members[2], [17, 18, 19]);
  for (const code of ['BIRIN1', 'IKINC2']) {
    await writeDoc(`crews/${code}`, {
      name: code,
      emoji: '🎧',
      ownerId: members[0].uid,
      members: members.map((m) => m.uid),
      memberNames: Object.fromEntries(members.map((m) => [m.uid, m.name])),
    });
  }
  const page = await openPhone(members[0]);
  for (const code of ['BIRIN1', 'IKINC2']) {
    await page.goto(`/ekip/${code}/kimin`);
    await expect(page.getByRole('heading', { name: 'Bu kimin?' })).toBeVisible();
    const { questions } = await readDoc(`whoseDaily/${today()}_${code}_${members[0].uid}`);
    for (const [index, question] of questions.entries()) {
      await page.locator('.wh-options').getByRole('button', { name: `@${question.options.find((o) => o.uid === question.owner).name}` }).click();
      await page.getByRole('button', { name: index === questions.length - 1 ? 'Sonucu gör' : 'Sonraki' }).click();
    }
    await expect(page.getByText(code === 'BIRIN1' ? 'Haftalık lige +120 puan eklendi.' : 'bu tur lige eklenmedi')).toBeVisible();
  }
  expect(await readDoc(`leagues/${monday(today())}/players/${members[0].uid}`)).toMatchObject({ points: 120, games: 1 });
});

test('SND-WEB-036 members nominate songs, then vote in a fixed bracket', async ({ openPhone }) => {
  const ada = await createMember('ada');
  const bora = await createMember('bora');
  await setClock('2026-12-03T09:00:00Z');
  const first = await openPhone(ada);
  const second = await openPhone(bora);

  const addSong = async (page, number) => {
    await page.getByRole('button', { name: '+ Şarkı ekle' }).click();
    await page.getByLabel('Şarkı ara').fill(`Deneme Şarkı ${number}`);
    await page.getByRole('button', { name: 'Ara', exact: true }).click();
    await page.getByRole('button', { name: new RegExp(`Deneme Şarkı ${number} `) }).click();
  };
  const mine = (page) => page.locator('section').filter({ hasText: 'Senin adayların' }).getByRole('listitem');
  const leaders = (page) => page.locator('section').filter({ hasText: 'Şu an önde olanlar' });

  await first.goto('/yilin-sarkisi');
  for (const number of [50, 60, 70]) await addSong(first, number);
  await first.getByRole('button', { name: 'Adaylarımı kaydet' }).click();
  await expect(first.getByText('Adayların kaydedildi')).toBeVisible();
  await first.reload();
  await expect(mine(first)).toContainText(['Deneme Şarkı 50', 'Deneme Şarkı 60', 'Deneme Şarkı 70']);
  await expectNoOverflow(first);

  // Replacing a song keeps one nomination per member.
  await mine(first).nth(2).getByRole('button', { name: 'Çıkar' }).click();
  await addSong(first, 80);
  await first.getByRole('button', { name: 'Adaylarımı kaydet' }).click();
  await expect(first.getByText('Adayların kaydedildi')).toBeVisible();
  await second.goto('/yilin-sarkisi');
  await addSong(second, 80);
  await second.getByRole('button', { name: 'Adaylarımı kaydet' }).click();
  await expect(leaders(second)).toContainText('2 kişi önerdi');
  await expect(leaders(second).getByRole('listitem').first()).toContainText('Deneme Şarkı 80');
  await expect(leaders(second)).not.toContainText('Deneme Şarkı 70');

  await setClock('2026-12-08T09:00:00Z');
  const titles = async (page) => {
    await page.goto('/yilin-sarkisi');
    await expect(page.locator('.tn-match')).toHaveCount(8);
    return page.locator('.tn-pick .font-semibold').allTextContents();
  };
  const bracket = await titles(first);
  expect(new Set(bracket).size).toBe(16);
  expect(bracket[0]).toBe('Deneme Şarkı 80');
  expect(await titles(second)).toEqual(bracket);
  await expectNoOverflow(first);

  const sides = (page) => page.locator('.tn-match').first().locator('.tn-pick');
  await sides(first).nth(0).click();
  await first.getByRole('button', { name: 'Oyla (1/8)' }).click();
  await expect(sides(first).nth(0)).toContainText('%100');
  await sides(second).nth(1).click();
  await second.getByRole('button', { name: 'Oyla (1/8)' }).click();
  await expect(sides(second).nth(0)).toContainText('%50');

  // Changing a vote moves it instead of adding one.
  await first.reload();
  await expect(sides(first).nth(0)).toHaveAttribute('aria-pressed', 'true');
  await sides(first).nth(1).click();
  await first.getByRole('button', { name: 'Oylarımı güncelle' }).click();
  await expect(sides(first).nth(1)).toContainText('%100');
  await expect(first.getByText('2 kişi oyladı')).toBeVisible();

  await setClock('2026-12-13T09:00:00Z');
  await first.goto('/yilin-sarkisi');
  await expect(first.locator('.tn-match')).toHaveCount(4);
  await expect(first.locator('.tn-pick .font-semibold').first()).toHaveText(bracket[1]);
});
