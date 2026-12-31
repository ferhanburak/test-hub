import { addShelf, createMember, expect, test, writeDoc } from '../support.mjs';
import { expectReadableThemes } from '../../a11y.mjs';

// The page background is lit by the accent and hot colours; both at full strength is
// the brightest it can get. Accent buttons and selected tabs keep their solid colour.
const FILLED = ':is(.btn-primary, a.bg-accent, button.bg-accent, .seg > [aria-selected="true"], .seg > [aria-pressed="true"])';
const FLAT = `
  html[data-theme] body {
    background: color-mix(in srgb, var(--color-hot) 12%, color-mix(in srgb, var(--color-accent) 16%, var(--color-bg))) !important;
  }
  html[data-theme] ${FILLED} { background-image: none !important; }
  html[data-theme] ${FILLED}::after { display: none !important; }
`;

// Findings that cannot be fixed right away; each entry needs a reason.
const KNOWN = [];

// Opens the pages in a few tabs at once; every page is loaded once and shown in all themes.
// A page is a path, or { path, ready } with the text that shows it has loaded.
async function checkAll(first, testInfo, pages) {
  const tabs = [first, await first.context().newPage(), await first.context().newPage()];
  const queue = [...pages];
  await Promise.all(
    tabs.map(async (page) => {
      while (queue.length) {
        const next = queue.shift();
        const { path, ready } = typeof next === 'string' ? { path: next } : next;
        const response = await page.goto(path);
        expect(response?.ok(), path).toBe(true);
        await expect(ready ? page.getByText(ready).first() : page.locator('h1').first()).toBeVisible();
        await expectReadableThemes(page, testInfo, { flatCss: FLAT, known: KNOWN });
      }
    }),
  );
}

test('SND-WEB-041 guest pages are readable in every theme', async ({ openPhone }, testInfo) => {
  test.setTimeout(180_000);
  await checkAll(await openPhone(), testInfo, [
    '/', '/bugun', '/oyna', '/quiz', '/karaoke', '/manifest', '/sanatci', '/duello', '/yilin-sarkisi', '/login', '/register',
  ]);
});

test('SND-WEB-041 member pages are readable in every theme', async ({ openPhone }, testInfo) => {
  test.setTimeout(120_000);
  const ada = await createMember('ada');
  await addShelf(ada, [1, 2]);
  // Own chat bubbles are filled with the accent colour and can hold a song card.
  const bora = await createMember('bora');
  await writeDoc('chats/deneme', { members: [ada.uid, bora.uid], names: { [ada.uid]: 'ada', [bora.uid]: 'bora' } });
  const track = { id: '1', name: 'Deneme Şarkı 1', artist: 'Deneme Sanatçı 1', imageUrl: 'https://cdn-images.dzcdn.net/images/e2e/shelf.png' };
  for (const [index, member] of [bora, ada].entries()) {
    await writeDoc(`chats/deneme/messages/m${index}`, {
      senderId: member.uid,
      text: 'Bunu dinledin mi?',
      track,
      createdAt: `2026-01-01T00:0${index}:00.000Z`,
    });
  }
  await checkAll(await openPhone(ada), testInfo, [
    '/feed',
    '/profile/ada',
    '/ozet',
    { path: '/chat/deneme', ready: 'Deneme Şarkı 1' },
  ]);
});
