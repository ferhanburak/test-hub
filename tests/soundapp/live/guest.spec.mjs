import { test as base, expect } from '@playwright/test';

// Read-only: no form is submitted and every write request is stopped in the browser.
const test = base.extend({
  guest: async ({ page }, use) => {
    const errors = [];
    page.on('pageerror', (error) => {
      // WebKit reports requests cut off by the next navigation this way.
      if (!/due to access control checks\.?$/.test(error.message)) errors.push(`${page.url()}: ${error.message}`);
    });
    await page.route('**/*', (route) =>
      ['GET', 'HEAD', 'OPTIONS'].includes(route.request().method())
        ? route.continue()
        : route.fulfill({ status: 204, body: '' }),
    );
    await use(page);
    expect(errors).toEqual([]);
  },
});

async function open(page, path) {
  const response = await page.goto(path);
  expect(response?.ok(), path).toBe(true);
  await expect(page.locator('h1').first()).toBeVisible();
}

async function expectNoOverflow(page) {
  const extra = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(extra, `${page.url()} is wider than the screen`).toBeLessThanOrEqual(1);
}

test('SND-WEB-028 guest pages fit the phone', async ({ guest }) => {
  for (const path of ['/', '/quiz', '/karaoke', '/manifest', '/sanatci', '/duello', '/yilin-sarkisi', '/login', '/register']) {
    await test.step(path, async () => {
      await open(guest, path);
      await expectNoOverflow(guest);
    });
  }
});

test('SND-WEB-028 invite link is remembered until registration', async ({ guest }) => {
  await open(guest, '/?davet=ornekuye');
  const card = guest.getByRole('complementary', { name: 'Davet' });
  await expect(card).toContainText('@ornekuye seni Tutkun');
  await card.getByRole('link', { name: 'Üye ol' }).click();
  await expect(guest).toHaveURL(/\/register/);
  await expect(guest.locator('.invite-note')).toContainText('@ornekuye');
  await expectNoOverflow(guest);
});

test('SND-WEB-028 member pages send guests to login and back', async ({ guest }) => {
  for (const path of ['/ozet', '/ekip/ABCDEF', '/ekip/ABCDEF/kimin']) {
    await test.step(path, async () => {
      await open(guest, path);
      const next = `next=${encodeURIComponent(path)}`;
      await expect(guest.getByRole('main').locator(`a[href="/login?${next}"]`).first()).toBeVisible();
      await expect(guest.getByRole('main').locator(`a[href="/register?${next}"]`).first()).toBeVisible();
    });
  }
});

test('SND-WEB-028 daily song stays secret', async ({ request }) => {
  const start = await request.get('/api/musicdle/start?mode=daily');
  expect(start.ok()).toBe(true);
  expect(Object.keys(await start.json()).sort()).toEqual(['day', 'token']);
});
