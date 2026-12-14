import { test, expect } from '@playwright/test';
import { expectAccessible } from '../../a11y.mjs';

// Found on 15 Dec 2026 and not fixed yet; remove an entry once the site is fixed.
const KNOWN = [
  { rule: 'color-contrast', target: '.footer-row > div:nth-child(4)' },
  { rule: 'color-contrast', target: '.field-optional' },
];

test('CLT-WEB-028 pages pass the accessibility check', async ({ page }, testInfo) => {
  for (const path of ['/', '/iletisim']) {
    await test.step(path, async () => {
      const response = await page.goto(path);
      expect(response?.ok()).toBe(true);
      await expect(page.locator('main h1')).toBeVisible();
      await expectAccessible(page, testInfo, KNOWN);
    });
  }
});
