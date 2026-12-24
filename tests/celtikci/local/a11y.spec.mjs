import { test, expect } from '@playwright/test';
import { expectAccessible } from '../../a11y.mjs';

// Findings that cannot be fixed right away; each entry needs a reason.
const KNOWN = [];

async function checkPages(page, testInfo, lang) {
  for (const path of ['/', '/iletisim']) {
    await test.step(`${lang} ${path}`, async () => {
      const response = await page.goto(path);
      expect(response?.ok()).toBe(true);
      await expect(page.locator('main h1')).toBeVisible();
      // Screen readers pick the voice from this attribute; axe only checks that it is valid.
      await expect(page.locator('html')).toHaveAttribute('lang', lang);
      await expectAccessible(page, testInfo, KNOWN);
    });
  }
}

test('CLT-WEB-028 pages pass the accessibility check', async ({ page }, testInfo) => {
  await checkPages(page, testInfo, 'tr');
});

test('CLT-WEB-028 English pages pass the accessibility check', async ({ page }, testInfo) => {
  await page.goto('/');
  // The site remembers the choice, so the pages below open in English.
  await page.getByRole('button', { name: 'EN', exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await checkPages(page, testInfo, 'en');
});
