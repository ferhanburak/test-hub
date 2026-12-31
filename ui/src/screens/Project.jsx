import { useCallback, useEffect, useMemo, useState } from 'react';
import { Badge, EntryNote, ReadinessList, SmartLink } from '../components.jsx';
import { addNote, isRunning, loadDetails, releaseReadiness, startAnalysis } from '../lib/data.js';
import {
  ago,
  dateTime,
  day,
  eventLabel,
  HEALTH,
  priorityLabel,
  runInfo,
  searchable,
  STATUS_ORDER,
  statusInfo,
  VERDICT,
} from '../lib/format.js';

// Documents, analysis and flaky history: read when the page opens and again after
// each refresh. While an analysis runs it looks once a minute.
function useDetails(client, entry) {
  const [details, setDetails] = useState({});
  const [round, setRound] = useState(0);
  const reload = useCallback(() => setRound((count) => count + 1), []);
  const data = entry?.data?.rows ? entry.data : null;
  const ready = Boolean(client && data && !entry.loading && !entry.error);

  useEffect(() => {
    if (!ready) return undefined;
    let current = true;
    loadDetails(client, data).then(
      (value) => current && setDetails({ data: value }),
      (error) => current && setDetails((before) => ({ ...before, error })),
    );
    return () => {
      current = false;
    };
  }, [client, data, ready, round]);

  const running = isRunning(details.data?.analysis.lastRun);
  useEffect(() => {
    if (!running) return undefined;
    const timer = setInterval(() => document.visibilityState === 'visible' && reload(), 60_000);
    return () => clearInterval(timer);
  }, [running, reload]);

  return { ...details, reload };
}

export default function Project({ project, entry, hub }) {
  const { client } = hub;
  const details = useDetails(client, entry);
  const data = entry?.data;
  if (!data?.rows) {
    return (
      <>
        <h1>{project.name}</h1>
        <EntryNote entry={entry} />
        {data?.needsToken && (
          <p>
            <a href="#/ayarlar">Ayarlar'dan token ekle</a>
          </p>
        )}
      </>
    );
  }
  const readiness = releaseReadiness(data);
  const { url } = data.project;
  return (
    <>
      <div className="row-between wrap">
        <h1>{project.name}</h1>
        <span className="row">
          {data.running && <Badge tone="info">Koşuyor</Badge>}
          <Badge tone={HEALTH[data.health].tone}>{HEALTH[data.health].label}</Badge>
        </span>
      </div>
      <p className="links">
        <SmartLink href={url}>Repo</SmartLink>
        <SmartLink href={`${url}/actions/workflows/test-hub.yml`}>Koşular</SmartLink>
        <SmartLink href={`${url}/issues?q=is%3Aopen+label%3Atest-hub`}>
          Açık sorunlar{data.denied.includes('Issues') ? '' : ` (${data.openIssues})`}
        </SmartLink>
      </p>
      <EntryNote entry={entry} />
      {data.crashIssue && (
        <p className="notice tone-bad">
          Son koşu test sonucu vermeden çöktü. <SmartLink href={data.crashIssue.html_url}>Sorun #{data.crashIssue.number}</SmartLink>
        </p>
      )}
      {details.data?.disabledWorkflows.length > 0 && (
        <p className="notice tone-warn">
          GitHub'da kapalı duran workflow: {details.data.disabledWorkflows.join(', ')}.{' '}
          <SmartLink href={`${url}/actions`}>Actions sayfasından aç</SmartLink>
        </p>
      )}

      <div className="columns">
        <section>
          <div className="row-between">
            <h2>Release hazırlığı</h2>
            <Badge tone={VERDICT[readiness.verdict].tone}>{VERDICT[readiness.verdict].label}</Badge>
          </div>
          <ReadinessList readiness={readiness} />
        </section>
        <Runs data={data} />
        <Analysis data={data} details={details} client={client} />
        <Flaky details={details} />
      </div>
      <Cards data={data} client={client} />
    </>
  );
}

function Runs({ data }) {
  const { recentRuns, lastRun, trend } = data;
  return (
    <section>
      <h2>Son koşular</h2>
      {recentRuns.length ? (
        <ol className="runs">
          {recentRuns.map((run) => {
            const label = `${runInfo(run).label} · ${eventLabel(run.event)} · ${dateTime(run.created_at)}`;
            return (
              <li key={run.id}>
                <SmartLink className={`run tone-${runInfo(run).tone}`} href={run.html_url} title={label} aria-label={label} />
              </li>
            );
          })}
        </ol>
      ) : (
        <p className="muted">{data.denied.includes('Actions') ? "Token'ın koşuları okuma izni yok." : 'Ana dalda koşu yok.'}</p>
      )}
      {lastRun && (
        <p className="muted small">
          En yenisi solda: {runInfo(lastRun).label} · {eventLabel(lastRun.event)} · {ago(lastRun.created_at)}
        </p>
      )}
      {trend && (
        <p className="muted small">
          Son {trend.count} koşuda başarı %{trend.passRate}
          {trend.avgMinutes !== null && ` · ortalama ${trend.avgMinutes.toLocaleString('tr-TR')} dk`}
        </p>
      )}
      {data.emulatorRun && (
        <p className="muted small">
          Haftalık emülatör koşusu:{' '}
          <SmartLink href={data.emulatorRun.html_url}>
            {runInfo(data.emulatorRun).label}, {ago(data.emulatorRun.created_at)}
          </SmartLink>
        </p>
      )}
    </section>
  );
}

function Flaky({ details }) {
  if (!details.data?.flakyTop.length) return null;
  return (
    <section>
      <h2>Sık kararsız kalan testler</h2>
      <ul className="plain">
        {details.data.flakyTop.map((item) => (
          <li key={item.id}>
            <span className="mono">{item.id}</span> {item.title ?? ''}{' '}
            <span className="muted small">
              {item.times} kez · son {ago(item.last)}
            </span>{' '}
            {item.open && <Badge tone="warn">açık</Badge>}
          </li>
        ))}
      </ul>
    </section>
  );
}

const DOC_LABELS = {
  'TEST-REPORT.md': 'Test raporu',
  'functions.md': 'Fonksiyonlar ve beklenen durumlar',
  'SRS.md': 'SRS (gereksinimler)',
  'SDD.md': 'SDD (tasarım)',
  'README.md': 'Devir paketi',
};
const SETUP_URL = 'https://github.com/ferhanburak/test-hub#analizi-github-actionsta-çalıştırma';

function Analysis({ data, details, client }) {
  const analysis = details.data?.analysis;
  if (!analysis) {
    return (
      <section>
        <h2>Analiz ve belgeler</h2>
        {details.error ? <p className="error small">{details.error.message}</p> : <p className="muted small">Yükleniyor…</p>}
      </section>
    );
  }
  const run = analysis.lastRun;
  return (
    <section>
      <div className="row-between">
        <h2>Analiz ve belgeler</h2>
        {run && <Badge tone={runInfo(run).tone}>{runInfo(run).label}</Badge>}
      </div>
      {analysis.docs.length ? (
        <ul className="plain">
          {analysis.docs.map((doc) => (
            <li key={doc.name}>
              <SmartLink href={doc.url}>{DOC_LABELS[doc.name] ?? doc.name}</SmartLink>
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted small">Ana dalda henüz analiz belgesi yok (docs/analysis).</p>
      )}
      {run && (
        <p className="muted small">
          Son analiz <SmartLink href={run.html_url}>{ago(run.created_at)}</SmartLink>. Sonuç pull request olarak gelir.
        </p>
      )}
      {analysis.enabled ? (
        <AnalysisForm data={data} client={client} running={isRunning(run)} onStarted={details.reload} />
      ) : (
        <p className="small">
          {analysis.unknown ? (
            "Token'ın Actions okuma izni olmadığı için analiz durumu görünmüyor."
          ) : (
            <>
              Bu projede <code>test-hub-analyze.yml</code> yok. <SmartLink href={SETUP_URL}>Kurulum adımları</SmartLink>
            </>
          )}
        </p>
      )}
    </section>
  );
}

function AnalysisForm({ data, client, running, onStarted }) {
  const [focus, setFocus] = useState('');
  const [maxCards, setMaxCards] = useState('25');
  const [status, setStatus] = useState({});
  useEffect(() => {
    if (!status.started) return undefined;
    // GitHub lists the new run a few seconds after accepting it.
    const timer = setTimeout(onStarted, 6_000);
    return () => clearTimeout(timer);
  }, [status.started, onStarted]);

  if (!client?.authenticated) {
    return (
      <p className="muted small">
        Analizi buradan başlatmak için <a href="#/ayarlar">token ekle</a>.
      </p>
    );
  }
  const start = async (event) => {
    event.preventDefault();
    setStatus({ busy: true });
    try {
      await startAnalysis(client, data.project, { focus, maxCards });
      setStatus({ started: true });
    } catch (error) {
      setStatus({ error: error.message });
    }
  };
  return (
    <form className="form" onSubmit={start}>
      <label htmlFor="focus">Önce bakılacak alan (isteğe bağlı)</label>
      <input id="focus" value={focus} maxLength={160} onChange={(event) => setFocus(event.target.value)} placeholder="ör. giriş ve ödeme" />
      <label htmlFor="max-cards">En fazla yeni kart</label>
      <input id="max-cards" type="number" min="1" max="50" value={maxCards} onChange={(event) => setMaxCards(event.target.value)} />
      <div role="status">
        {status.error && <p className="error small">{status.error}</p>}
        {status.started && (
          <p className="small">
            Başlatıldı. Testler ve belgeler hazır olunca <SmartLink href={`${data.project.url}/pulls`}>pull request</SmartLink> açılacak.
          </p>
        )}
      </div>
      <div className="row">
        <button type="submit" className="primary" disabled={status.busy || running}>
          {status.busy ? 'Başlatılıyor…' : running ? 'Analiz sürüyor' : 'Analiz ve test üret'}
        </button>
      </div>
    </form>
  );
}

function Cards({ data, client }) {
  const [filter, setFilter] = useState('all');
  const [query, setQuery] = useState('');
  const { rows, counts, project, orphanIssues } = data;
  const filters = [
    ['all', 'tümü', rows.length],
    ...STATUS_ORDER.filter((status) => counts[status]).map((status) => [status, statusInfo(status).label, counts[status]]),
    ...(data.deviceCards ? [['device', 'cihazda', data.deviceCards]] : []),
  ];
  // A status can disappear after a refresh; then all cards are shown again.
  const active = filters.some(([value]) => value === filter) ? filter : 'all';
  const shown = useMemo(() => {
    const wanted = searchable(query.trim());
    return rows.filter(
      (row) =>
        (active === 'all' || (active === 'device' ? row.device : row.status === active)) &&
        (!wanted || searchable(`${row.id} ${row.title}`).includes(wanted)),
    );
  }, [rows, active, query]);

  if (!rows.length) {
    return (
      <section>
        <h2>Testler</h2>
        <p className="muted">
          {data.denied.includes('Contents') ? "Token'ın dosyaları okuma izni yok." : `Bu repoda kart yok (${project.catalog.path}).`}
        </p>
      </section>
    );
  }
  return (
    <section>
      <h2>Testler</h2>
      <div className="filters">
        <div className="chips" role="group" aria-label="Duruma göre süz">
          {filters.map(([value, label, count]) => (
            <button key={value} type="button" className="chip" aria-pressed={active === value} onClick={() => setFilter(value)}>
              {label} ({count})
            </button>
          ))}
        </div>
        <input type="search" aria-label="Testlerde ara" placeholder="Testlerde ara" value={query} onChange={(event) => setQuery(event.target.value)} />
      </div>
      <p className="sr-only" role="status">
        {shown.length} test gösteriliyor
      </p>
      {shown.length ? (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th scope="col">Test</th>
                <th scope="col" className="wide">
                  Öncelik
                </th>
                <th scope="col">Durum</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((row) => (
                <CardRow key={row.id} row={row} data={data} client={client} />
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="muted">Bu aramaya uyan test yok.</p>
      )}
      {orphanIssues.length > 0 && (
        <p className="small">
          Kartı olmayan açık sorun:{' '}
          {orphanIssues.map((issue, index) => (
            <span key={issue.number}>
              {index > 0 && ', '}
              <SmartLink href={issue.html_url}>
                #{issue.number} {issue.title}
              </SmartLink>
            </span>
          ))}
        </p>
      )}
    </section>
  );
}

function CardRow({ row, data, client }) {
  const { project, emulatorRun } = data;
  const cardUrl =
    project.catalog.repo === project.repo ? `${project.url}/blob/${project.defaultBranch}/${row.file}` : `https://github.com/${project.catalog.repo}/blob/HEAD/${row.file}`;
  const ranOn = row.emulator
    ? `emülatörde · ${emulatorRun ? ago(emulatorRun.created_at) : 'hiç koşmadı'}`
    : `telefonda · ${/^\d{4}-\d{2}-\d{2}$/.test(row.last_run) ? day(row.last_run) : 'tarih kayıtlı değil'}`;
  return (
    <tr>
      <td>
        <span className="mono muted">
          {row.id}
          {row.priority === 'critical' && <span className="narrow"> · kritik</span>}
        </span>
        <SmartLink className="title" href={cardUrl}>
          {row.title ?? row.id}
        </SmartLink>
        {row.device && <span className="muted small">{ranOn}</span>}
        {row.issue && (
          <div className="small">
            <SmartLink href={row.issue.html_url}>Sorun #{row.issue.number}</SmartLink>{' '}
            <span className="muted">{ago(row.issue.created_at)} açıldı</span>
            {client?.authenticated && <NoteForm repo={project.repo} issue={row.issue} client={client} />}
          </div>
        )}
      </td>
      <td className={row.priority === 'critical' ? 'wide strong' : 'wide'}>{priorityLabel(row.priority)}</td>
      <td>
        <Badge tone={statusInfo(row.status).tone}>{statusInfo(row.status).label}</Badge>
      </td>
    </tr>
  );
}

function NoteForm({ repo, issue, client }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [status, setStatus] = useState({});
  if (!open) {
    return (
      <button type="button" className="link-button" onClick={() => setOpen(true)}>
        {status.sent ? 'Not eklendi · yeni not' : 'Not ekle'}
      </button>
    );
  }
  const submit = async (event) => {
    event.preventDefault();
    setStatus({ busy: true });
    try {
      await addNote(client, repo, issue.number, text);
      setText('');
      setOpen(false);
      setStatus({ sent: true });
    } catch (error) {
      setStatus({ error: error.message });
    }
  };
  return (
    <form className="form" onSubmit={submit}>
      <textarea
        aria-label={`Sorun #${issue.number} için not`}
        rows={3}
        value={text}
        onChange={(event) => setText(event.target.value)}
        placeholder="Issue'ya yorum olarak eklenir"
      />
      {status.error && (
        <p className="error small" role="alert">
          {status.error}
        </p>
      )}
      <div className="row">
        <button type="submit" className="primary" disabled={status.busy || !text.trim()}>
          {status.busy ? 'Gönderiliyor…' : 'Gönder'}
        </button>
        <button type="button" onClick={() => setOpen(false)}>
          Vazgeç
        </button>
      </div>
    </form>
  );
}
