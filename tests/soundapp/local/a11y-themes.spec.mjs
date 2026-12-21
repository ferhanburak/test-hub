import { addShelf, createMember, expect, test } from '../support.mjs';
import { expectReadableThemes } from '../../a11y.mjs';

// The page background is lit by the accent and hot colours; both at full strength is
// the brightest it can get. Accent buttons keep their solid accent colour.
const FLAT = `
  html[data-theme] body {
    background: color-mix(in srgb, var(--color-hot) 12%, color-mix(in srgb, var(--color-accent) 16%, var(--color-bg))) !important;
  }
  html[data-theme] :is(.btn-primary, a.bg-accent, button.bg-accent) { background-image: none !important; }
  html[data-theme] :is(.btn-primary, a.bg-accent, button.bg-accent)::after { display: none !important; }
`;

// Found on 21 Dec 2026 and not fixed yet; remove an entry once the app is fixed.
const KNOWN = [
  // White text on the accent colour, in every theme but "piksel".
  { rule: 'color-contrast', html: 'btn-primary' },
  { rule: 'color-contrast', html: 'bg-accent' },
  // Current step of the tournament calendar, in "piksel" and "gece".
  { rule: 'color-contrast', target: '.is-now' },
];

// Opens the pages in a few tabs at once; every page is loaded once and shown in all themes.
async function checkAll(first, testInfo, paths) {
  const tabs = [first, await first.context().newPage(), await first.context().newPage()];
  const queue = [...paths];
  await Promise.all(
    tabs.map(async (page) => {
      while (queue.length) {
        const path = queue.shift();
        const response = await page.goto(path);
        expect(response?.ok(), path).toBe(true);
        await expect(page.locator('h1').first()).toBeVisible();
        await expectReadableThemes(page, testInfo, { flatCss: FLAT, known: KNOWN });
      }
    }),
  );
}

test('SND-WEB-041 guest pages are readable in every theme', async ({ openPhone }, testInfo) => {
  test.setTimeout(180_000);
  await checkAll(await openPhone(), testInfo, [
    '/', '/quiz', '/karaoke', '/manifest', '/sanatci', '/duello', '/yilin-sarkisi', '/login', '/register',
  ]);
});

test('SND-WEB-041 member pages are readable in every theme', async ({ openPhone }, testInfo) => {
  test.setTimeout(120_000);
  const ada = await createMember('ada');
  await addShelf(ada, [1, 2]);
  await checkAll(await openPhone(ada), testInfo, ['/feed', '/profile/ada', '/ozet']);
});
