// What the panel keeps in this browser: the token, added projects, and a copy of
// the last data so it opens at once and still shows something offline.
// Storage can be blocked or full; the panel then simply works without it.

const TOKEN_KEY = 'test-hub-token';
const EXTRAS_KEY = 'test-hub-projects';
const SNAPSHOT_KEY = 'test-hub-snapshot';
const CARDS_KEY = 'test-hub-cards';
// Raise when the shape of the kept data changes; older copies are then ignored.
const VERSION = 1;

function read(key) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key, value) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

function readJson(key) {
  try {
    return JSON.parse(read(key));
  } catch {
    return null;
  }
}

function readVersioned(key) {
  const kept = readJson(key);
  return kept?.version === VERSION ? kept.value : null;
}

export const readToken = () => read(TOKEN_KEY) ?? '';
export const writeToken = (token) => write(TOKEN_KEY, token || null);

export function readExtras() {
  const list = readJson(EXTRAS_KEY);
  return Array.isArray(list) ? list.filter((item) => item?.key && item?.repo && item?.catalog) : [];
}
export const writeExtras = (list) => write(EXTRAS_KEY, JSON.stringify(list));

export const readSnapshot = () => readVersioned(SNAPSHOT_KEY);
export const writeSnapshot = (value) => write(SNAPSHOT_KEY, JSON.stringify({ version: VERSION, value }));

// Cards by content hash, see loadCards in data.js.
export function openCardCache() {
  const kept = new Map(Object.entries(readVersioned(CARDS_KEY) ?? {}));
  const used = new Map();
  return {
    get(sha) {
      const card = used.get(sha) ?? kept.get(sha);
      if (card !== undefined) used.set(sha, card);
      return card;
    },
    set: (sha, card) => used.set(sha, card),
    // Keeps only the cards read since opening, so old versions do not pile up.
    save: () => write(CARDS_KEY, JSON.stringify({ version: VERSION, value: Object.fromEntries(used) })),
  };
}

// Private project data must not outlive the token that could read it.
export function clearData() {
  write(SNAPSHOT_KEY, null);
  write(CARDS_KEY, null);
}
