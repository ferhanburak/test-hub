import AxeBuilder from '@axe-core/playwright';
import { expect } from '@playwright/test';
import { A11Y_TAGS, sortFindings } from '../scripts/lib/a11y.mjs';

// Fails on new serious or critical WCAG 2.1 AA problems. Known and minor findings
// are added to the report as annotations.
export async function expectAccessible(page, testInfo, known = []) {
  // Content still loading or fading in would be measured half drawn; wait for both.
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((animation) => animation.effect?.getComputedTiming().endTime !== Infinity)
        .map((animation) => animation.finished.catch(() => {})),
    ),
  );
  const { violations } = await new AxeBuilder({ page }).withTags(A11Y_TAGS).analyze();
  const { blocking, known: seen, minor } = sortFindings(violations, known);
  const where = new URL(page.url()).pathname;
  for (const line of seen) testInfo.annotations.push({ type: 'a11y-known', description: `${where} ${line}` });
  for (const line of minor) testInfo.annotations.push({ type: 'a11y-minor', description: `${where} ${line}` });
  expect.soft(blocking, `${where}: new accessibility problems`).toEqual([]);
}
