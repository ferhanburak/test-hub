import { test, expect } from '@playwright/test';
import { expectAccessible } from '../../a11y.mjs';

// Findings that cannot be fixed right away; each entry needs a reason.
const KNOWN = [];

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
