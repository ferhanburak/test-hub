import { createMember, expect, test } from '../support.mjs';
import { expectAccessible } from '../../a11y.mjs';

// Found on 15 Dec 2026 and not fixed yet; remove an entry once the app is fixed.
const KNOWN = [
  { rule: 'aria-prohibited-attr', target: 'span[aria-label="tutkun"]' },
  { rule: 'label-content-name-mismatch', target: '.text-xl' },
  { rule: 'scrollable-region-focusable', target: 'ol' },
  // Profile shelf: empty slots.
  { rule: 'label-content-name-mismatch', target: 'sıraya ekle' },
  { rule: 'color-contrast', target: '.shelf-empty' },
  // Profile badges: progress bar label and description text.
  { rule: 'aria-prohibited-attr', target: '.badge-bar' },
  { rule: 'color-contrast', target: '.badge-desc' },
];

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
  for (const path of ['/', '/quiz', '/karaoke', '/manifest', '/sanatci', '/duello', '/yilin-sarkisi', '/login', '/register']) {
    await check(page, testInfo, path);
  }
});

test('SND-WEB-041 member pages pass the accessibility check', async ({ openPhone }, testInfo) => {
  const ada = await createMember('ada');
  const page = await openPhone(ada);
  for (const path of ['/feed', '/profile/ada', '/ozet']) {
    await check(page, testInfo, path);
  }
});
