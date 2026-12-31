import { useEffect, useMemo, useRef, useState } from 'react';
import { ago } from './lib/format.js';
import { clearData, readExtras, readToken, writeExtras, writeToken } from './lib/storage.js';
import { useHubData } from './lib/useHubData.js';
import { PROJECTS } from './projects.js';
import Overview from './screens/Overview.jsx';
import Project from './screens/Project.jsx';
import Release from './screens/Release.jsx';
import Settings from './screens/Settings.jsx';

function useRoute() {
  const read = () => window.location.hash.replace(/^#\/?/, '');
  const [route, setRoute] = useState(read);
  useEffect(() => {
    const update = () => setRoute(read());
    window.addEventListener('hashchange', update);
    return () => window.removeEventListener('hashchange', update);
  }, []);
  return route;
}

// Redraws now and then so "3 dakika önce" stays true.
function useClock(every = 30_000) {
  const [, setTick] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setTick((tick) => tick + 1), every);
    return () => clearInterval(timer);
  }, [every]);
}

const NAV = [
  ['', 'Projeler', '#/'],
  ['release', 'Release', '#/release'],
  ['ayarlar', 'Ayarlar', '#/ayarlar'],
];

export default function App() {
  const [token, setToken] = useState(readToken);
  // A new token is a new viewer: everything loaded with the old one goes away.
  const [visit, setVisit] = useState(0);
  const saveToken = (value) => {
    clearData();
    const kept = writeToken(value);
    setToken(value);
    setVisit((count) => count + 1);
    return kept;
  };
  return <Panel key={visit} token={token} onToken={saveToken} />;
}

function Panel({ token, onToken }) {
  const route = useRoute();
  const [extras, setExtras] = useState(readExtras);
  const projects = useMemo(() => [...PROJECTS, ...extras], [extras]);
  const hub = useHubData({ token, projects });
  useClock();

  const saveExtras = (next) => {
    writeExtras(next);
    setExtras(next);
  };

  const [page, key] = route.split('/');
  const selected = page === 'p' ? projects.find((project) => project.key === key) : null;
  let title = 'Projeler';
  let body;
  if (page === 'ayarlar') {
    title = 'Ayarlar';
    body = <Settings token={token} onToken={onToken} hub={hub} projects={projects} extras={extras} onExtras={saveExtras} />;
  } else if (page === 'release') {
    title = 'Release hazırlığı';
    body = <Release hub={hub} projects={projects} />;
  } else if (selected) {
    title = selected.name;
    body = <Project key={selected.key} project={selected} entry={hub.entries[selected.key]} hub={hub} />;
  } else if (page) {
    title = 'Sayfa bulunamadı';
    body = (
      <>
        <h1>Sayfa bulunamadı</h1>
        <p>
          Bu adreste bir proje yok. Projeyi yalnızca başka bir tarayıcıda eklemiş olabilirsin. <a href="#/">Projelere dön</a>
        </p>
      </>
    );
  } else body = <Overview hub={hub} projects={projects} hasToken={Boolean(token)} />;

  // A new page starts at the top, and screen readers hear where they are.
  const main = useRef(null);
  const shown = useRef(route);
  useEffect(() => {
    document.title = page ? `${title} · test-hub` : 'test-hub';
    if (shown.current === route) return;
    shown.current = route;
    window.scrollTo(0, 0);
    main.current?.focus({ preventScroll: true });
  }, [route, page, title]);

  // Projects without data (private, not connected) say nothing about how fresh the page is.
  const shownEntries = Object.values(hub.entries).filter((entry) => entry.data?.rows);
  const times = shownEntries.map((entry) => entry.loadedAt);
  const limited = !token && [...Object.values(hub.entries), hub.live].some((entry) => entry.error?.kind === 'limit');
  const updated = times.length ? `Güncellendi: ${ago(Math.min(...times))}` : '';
  return (
    <div className="app">
      <header className="topbar">
        <a className="brand" href="#/">
          <img src="./icon.svg" alt="" width="24" height="24" />
          test-hub
        </a>
        <nav aria-label="Sayfalar">
          {NAV.map(([name, label, href]) => (
            <a key={name} href={href} aria-current={page === name || (name === '' && page === 'p') ? 'page' : undefined}>
              {label}
            </a>
          ))}
        </nav>
        <div className="refresh">
          <span className="muted small" role="status">
            {hub.refreshing ? 'Yenileniyor…' : updated}
          </span>
          <button type="button" onClick={hub.refresh} disabled={hub.refreshing}>
            Yenile
          </button>
        </div>
      </header>
      <main ref={main} tabIndex={-1}>
        {hub.tokenError && page !== 'ayarlar' && (
          <p className="notice tone-bad" role="alert">
            {hub.tokenError.message} Private projeler bu yüzden görünmüyor. <a href="#/ayarlar">Yeni token ekle</a>
          </p>
        )}
        {limited && page !== 'ayarlar' && (
          <p className="notice tone-warn">
            GitHub token'sız kullanımda saatte 60 istek tanır, bu sınır doldu. <a href="#/ayarlar">Token eklersen</a> 5.000'e çıkar.
          </p>
        )}
        {body}
      </main>
    </div>
  );
}
