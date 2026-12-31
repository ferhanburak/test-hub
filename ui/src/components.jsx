import { Component } from 'react';
import { ago, STATUS_ORDER, statusInfo } from './lib/format.js';
import { clearData } from './lib/storage.js';

export function Badge({ tone, children }) {
  return <span className={`badge tone-${tone}`}>{children}</span>;
}

// Opens GitHub in a new tab; "#/…" links stay in the panel.
export function SmartLink({ href, children, ...rest }) {
  const outside = href.startsWith('http');
  return (
    <a href={href} {...(outside ? { target: '_blank', rel: 'noreferrer' } : {})} {...rest}>
      {children}
    </a>
  );
}

export function StatusBar({ counts, total }) {
  if (!total) return <div className="bar empty" />;
  const present = STATUS_ORDER.filter((status) => counts[status]);
  return (
    <div className="bar" role="img" aria-label={present.map((status) => `${counts[status]} ${statusInfo(status).label}`).join(', ')}>
      {present.map((status) => (
        <span key={status} className={`tone-${statusInfo(status).tone}`} style={{ flexGrow: counts[status] }} />
      ))}
    </div>
  );
}

// Says why a project shows no data, or that what it shows is old. Null when fresh.
export function EntryNote({ entry }) {
  if (!entry || (entry.loading && !entry.data)) return <p className="muted">Yükleniyor…</p>;
  if (entry.error) {
    return (
      <p className="error small">
        {entry.error.message}
        {entry.data?.rows && ` ${ago(entry.loadedAt)} alınan bilgi gösteriliyor.`}
      </p>
    );
  }
  const { data } = entry;
  if (data.notConnected) return <p className="muted">Henüz test-hub'a bağlı değil.</p>;
  if (data.needsToken) return <p className="muted">Private repo: görmek için token gerekli.</p>;
  if (data.missing) return <p className="error">Repo bulunamadı ya da token'ın bu repoya erişimi yok.</p>;
  if (data.unreadCards > 0) return <p className="muted small">{data.unreadCards} kart henüz okunamadı; birazdan yenile.</p>;
  return null;
}

export function ReadinessList({ readiness }) {
  const groups = [
    ['bad', '✗', 'Engel', readiness.blockers],
    ['warn', '!', 'Uyarı', readiness.warnings],
    ['ok', '✓', 'Tamam', readiness.passes],
  ];
  return (
    <ul className="checks">
      {groups.flatMap(([tone, sign, name, texts]) =>
        texts.map((text) => (
          <li key={text} className={`tone-${tone}`}>
            <span className="sign" aria-hidden="true">
              {sign}
            </span>
            <span className="sr-only">{name}: </span>
            <span>{text}</span>
          </li>
        )),
      )}
    </ul>
  );
}

// One broken screen must not leave a blank page. Kept data is the likeliest cause.
export class ErrorBoundary extends Component {
  state = { error: null };

  static getDerivedStateFromError(error) {
    return { error };
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <main className="app" role="alert">
        <h1>Panel açılamadı</h1>
        <p>Beklenmeyen bir hata oldu. Kayıtlı veriyi temizleyip yeniden açmak çoğu zaman yeter; token'ın silinmez.</p>
        <p className="muted small mono wrap-text">{String(this.state.error?.message ?? this.state.error)}</p>
        <button
          type="button"
          onClick={() => {
            clearData();
            window.location.reload();
          }}
        >
          Temizle ve yeniden aç
        </button>
      </main>
    );
  }
}
