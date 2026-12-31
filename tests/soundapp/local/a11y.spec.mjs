import { createMember, expect, test } from '../support.mjs';
import { expectAccessible } from '../../a11y.mjs';

// Findings that cannot be fixed right away; each entry needs a reason.
const KNOWN = [];

async function check(page, testInfo, path) {
  await test.step(path, async () => {
    const response = await page.goto(path);
    expect(response?.ok(), path).toBe(true);
    await expect(page.locator('h1').first()).toBeVisible();
    await expectAccessible(page, testInfo, KNOWN);
  });
}

test('SND-WEB-041 guest pages pass the accessibility check', async ({ openPhone }, testInfo) => {
  const page = await openPhone();
  for (const path of ['/', '/bugun', '/oyna', '/quiz', '/karaoke', '/manifest', '/sanatci', '/duello', '/yilin-sarkisi', '/login', '/register']) {
    await check(page, testInfo, path);
  }
});

test('SND-WEB-041 member pages pass the accessibility check', async ({ openPhone }, testInfo) => {
  const ada = await createMember('ada');
  const page = await openPhone(ada);
  for (const path of ['/bugun', '/feed', '/profile/ada', '/ozet']) {
    await check(page, testInfo, path);
  }
});
