import AxeBuilder from '@axe-core/playwright';
import { expect } from '@playwright/test';
import { A11Y_TAGS, sortFindings } from '../scripts/lib/a11y.mjs';

// Content still loading or fading in would be measured half drawn; wait for both.
async function settle(page) {
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((animation) => animation.effect?.getComputedTiming().endTime !== Infinity)
        .map((animation) => animation.finished.catch(() => {})),
    ),
  );
}

// Fails on new serious or critical WCAG 2.1 AA problems. Known and minor findings
// are added to the report as annotations.
export async function expectAccessible(page, testInfo, known = []) {
  await settle(page);
  const { violations } = await new AxeBuilder({ page }).withTags(A11Y_TAGS).analyze();
  const { blocking, known: seen, minor } = sortFindings(violations, known);
  const where = new URL(page.url()).pathname;
  for (const line of seen) testInfo.annotations.push({ type: 'a11y-known', description: `${where} ${line}` });
  for (const line of minor) testInfo.annotations.push({ type: 'a11y-minor', description: `${where} ${line}` });
  expect.soft(blocking, `${where}: new accessibility problems`).toEqual([]);
}

// Checks text contrast in every colour theme (html[data-theme="..."]) of the open page.
// axe cannot measure text on a gradient, so flatCss should replace gradients with one
// solid colour, the one that is hardest to read on.
export async function expectReadableThemes(page, testInfo, { flatCss, known = [] }) {
  const where = new URL(page.url()).pathname;
  await page.addStyleTag({ content: flatCss });
  // Read from the stylesheet, so a new theme is covered without changing the test.
  const themes = await page.evaluate(() => {
    const css = [...document.styleSheets].flatMap((sheet) => [...sheet.cssRules]).map((rule) => rule.cssText).join('\n');
    return [...new Set([...css.matchAll(/\[data-theme="?([\w-]+)"?\]/g)].map((match) => match[1]))];
  });
  expect(themes.length, `${where}: themes in the stylesheet`).toBeGreaterThan(1);

  for (const theme of themes) {
    await page.evaluate((name) => document.documentElement.setAttribute('data-theme', name), theme);
    await settle(page);
    const { passes, violations } = await new AxeBuilder({ page }).withRules(['color-contrast']).analyze();
    expect(passes.length + violations.length, `${where} ${theme}: text was measured`).toBeGreaterThan(0);
    const { blocking, known: seen } = sortFindings(violations, known);
    for (const line of seen) testInfo.annotations.push({ type: 'a11y-known', description: `${where} ${theme} ${line}` });
    expect.soft(blocking, `${where} ${theme}: text that is hard to read`).toEqual([]);
  }
}
