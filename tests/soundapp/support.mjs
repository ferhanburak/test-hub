import { test as base, expect } from '@playwright/test';

// Must match tests/e2e/env.mjs in the app repository.
const PROJECT = 'demo-soundapp-e2e';
const CONTROL = 'http://127.0.0.1:3211';
const AUTH = 'http://127.0.0.1:9199';
const DOCS = `http://127.0.0.1:8085/v1/projects/${PROJECT}/databases/(default)/documents`;
const OWNER = { authorization: 'Bearer owner', 'content-type': 'application/json' };
const PASSWORD = 'deneme-123';

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

async function call(url, { method = 'GET', body, headers = {} } = {}) {
  const response = await fetch(url, { method, headers, body: body && JSON.stringify(body) });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`${method} ${url}: ${response.status} ${JSON.stringify(data).slice(0, 300)}`);
  return data;
}

// ---------- Server controls ----------
export const reset = () => call(`${CONTROL}/reset`, { method: 'POST' });
export const serverState = () => call(`${CONTROL}/state`);
export const setClock = (now) => call(`${CONTROL}/clock`, { method: 'POST', body: { now } });

// ---------- Firestore emulator ----------
const decode = (value) => {
  if (!value) return null;
  if ('integerValue' in value) return Number(value.integerValue);
  if ('arrayValue' in value) return (value.arrayValue.values ?? []).map(decode);
  if ('mapValue' in value) return decodeFields(value.mapValue.fields);
  return Object.values(value)[0];
};
const decodeFields = (fields = {}) => Object.fromEntries(Object.entries(fields).map(([key, value]) => [key, decode(value)]));
const encode = (value) => {
  if (typeof value === 'string') return { stringValue: value };
  if (typeof value === 'number') return { integerValue: String(value) };
  if (typeof value === 'boolean') return { booleanValue: value };
  if (Array.isArray(value)) return { arrayValue: { values: value.map(encode) } };
  return { mapValue: { fields: encodeFields(value) } };
};
const encodeFields = (data) => Object.fromEntries(Object.entries(data).map(([key, value]) => [key, encode(value)]));

export async function readDoc(path) {
  const response = await fetch(`${DOCS}/${path}`, { headers: OWNER });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`Read ${path}: ${response.status}`);
  return decodeFields((await response.json()).fields);
}
export const writeDoc = (path, data) =>
  call(`${DOCS}/${path}`, { method: 'PATCH', headers: OWNER, body: { fields: encodeFields(data) } });

// Creates a member the way registration does, without the sign-up screens.
export async function createMember(name, uid = `uid-${name}`) {
  const email = `${name}@example.com`;
  await call(`${AUTH}/identitytoolkit.googleapis.com/v1/projects/${PROJECT}/accounts`, {
    method: 'POST',
    headers: OWNER,
    body: { localId: uid, email, password: PASSWORD, displayName: name },
  });
  await writeDoc(`usernames/${name}`, { uid });
  await writeDoc(`users/${uid}`, { uid, username: name, bio: '', genres: [], createdAt: new Date().toISOString() });
  // Artists picked during onboarding; without them a reminder covers the page.
  await writeDoc(`followedArtists/${uid}_1001`, {
    userId: uid,
    artistId: '1001',
    name: 'Deneme Sanatçı 1',
    imageUrl: 'https://cdn-images.dzcdn.net/images/e2e/a1001.png',
  });
  return { name, uid, email };
}

// Puts songs on a member's top 10 shelf ("Deneme Şarkı <number>" of the fake Deezer).
export async function addShelf(member, numbers) {
  for (const [slot, number] of numbers.entries()) {
    await writeDoc(`showcase/${member.uid}_genel_${slot}`, {
      userId: member.uid,
      type: 'genel',
      slot,
      itemType: 'track',
      albumId: String(900000 + number),
      albumName: `Deneme Şarkı ${number}`,
      artistName: `Deneme Sanatçı ${Math.ceil(number / 4)}`,
      imageUrl: 'https://cdn-images.dzcdn.net/images/e2e/shelf.png',
    });
  }
}

// ---------- Phones ----------
// A short silent WAV, so previews really play.
function silentWav(seconds = 2, rate = 8000) {
  const size = seconds * rate;
  const wav = Buffer.alloc(44 + size, 128);
  wav.write('RIFF', 0);
  wav.writeUInt32LE(36 + size, 4);
  wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(rate, 24);
  wav.writeUInt32LE(rate, 28);
  wav.writeUInt16LE(1, 32);
  wav.writeUInt16LE(8, 34);
  wav.write('data', 36);
  wav.writeUInt32LE(size, 40);
  return wav;
}
const WAV = silentWav();

export async function expectNoOverflow(page) {
  const extra = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(extra, `${page.url()} is wider than the screen`).toBeLessThanOrEqual(1);
}

export async function login(page, member) {
  await page.goto('/login');
  await page.getByLabel('E-posta').fill(member.email);
  await page.getByLabel('Şifre').fill(PASSWORD);
  await page.locator('form').getByRole('button', { name: 'Giriş yap' }).click();
  await page.waitForURL((url) => url.pathname !== '/login');
}

export const test = base.extend({
  // Clean data and the real time before every test; nothing may leave the machine.
  clean: [
    async ({}, use) => {
      await reset();
      await use();
      expect((await serverState()).blocked, 'unexpected server requests').toEqual([]);
    },
    { auto: true },
  ],

  // openPhone(member?) gives a separate phone (browser context). Page errors fail the test.
  openPhone: async ({ browser }, use) => {
    const contexts = [];
    const problems = [];
    await use(async (member, options = {}) => {
      const context = await browser.newContext(options);
      contexts.push(context);
      await context.route('**/*', (route) => {
        const { hostname } = new URL(route.request().url());
        if (hostname === '127.0.0.1') return route.continue();
        // Firebase Auth loads this helper for pop-up sign-in, which the app does not use.
        if (hostname === 'apis.google.com') return route.abort();
        if (hostname === 'cdnt-preview.dzcdn.net') return route.fulfill({ body: WAV, contentType: 'audio/wav' });
        if (route.request().resourceType() === 'image') return route.fulfill({ body: PNG, contentType: 'image/png' });
        problems.push(`external request: ${route.request().url()}`);
        return route.abort();
      });
      const page = await context.newPage();
      page.on('pageerror', (error) => problems.push(`${page.url()}: ${error.message}`));
      if (member) await login(page, member);
      return page;
    });
    for (const context of contexts) await context.close();
    expect(problems).toEqual([]);
  },
});

export { expect };
