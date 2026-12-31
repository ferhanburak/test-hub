import { Badge, EntryNote, SmartLink, StatusBar } from '../components.jsx';
import { attentionList } from '../lib/data.js';
import { ago, HEALTH, STATUS_ORDER, statusInfo } from '../lib/format.js';

export default function Overview({ hub, projects, hasToken }) {
  const { entries, live } = hub;
  const hidden = projects.filter((project) => entries[project.key]?.data?.needsToken);
  return (
    <>
      <h1 className="sr-only">Projeler</h1>
      {hidden.length > 0 && !hasToken && (
        <p className="notice">
          {hidden.map((project) => project.name).join(' ve ')} private. Görmek için <a href="#/ayarlar">Ayarlar</a> bölümünden bir
          GitHub token'ı ekle.
        </p>
      )}
      <Attention hub={hub} projects={projects} />
      <div className="grid">
        {projects.map((project) => (
          <ProjectCard
            key={project.key}
            project={project}
            entry={entries[project.key]}
            site={live.data?.sites.find((item) => item.site === project.site)}
          />
        ))}
      </div>
      <p className="muted small">
        {live.error
          ? `Canlı sitelerin durumu alınamadı: ${live.error.message}`
          : live.data?.lastCheck && `Canlı siteler en son ${ago(live.data.lastCheck.created_at)} kontrol edildi.`}
      </p>
    </>
  );
}

function Attention({ hub, projects }) {
  const { entries, live } = hub;
  const items = attentionList({ projects, entries, live: live.data });
  if (items.length) {
    return (
      <section className="attention" aria-labelledby="attention">
        <h2 id="attention">İlgilenmen gerekenler</h2>
        <ul>
          {items.map((item) => (
            <li key={`${item.name} ${item.text}`} className={`tone-${item.tone}`}>
              <strong>{item.name}</strong> <SmartLink href={item.href}>{item.text}</SmartLink>
            </li>
          ))}
        </ul>
      </section>
    );
  }
  // "All good" only when every answer has arrived and every readable project passes.
  const all = projects.map((project) => entries[project.key]);
  const readable = all.filter((entry) => entry?.data?.rows);
  const settled = all.every((entry) => entry?.data && !entry.error) && live.data && !live.error;
  if (!settled || !readable.length || readable.some((entry) => entry.data.health !== 'passing')) return null;
  return (
    <p className="notice tone-ok">
      Her şey yolunda: {readable.length} projenin testleri geçiyor, {live.data.sites.length} canlı site yayında.
    </p>
  );
}

function ProjectCard({ project, entry, site }) {
  const data = entry?.data;
  const hasRows = Boolean(data?.rows);
  return (
    <article className={hasRows ? 'card link' : 'card'}>
      <div className="row-between">
        <h2>{hasRows ? <a href={`#/p/${project.key}`}>{project.name}</a> : project.name}</h2>
        <span className="muted small">{project.line}</span>
      </div>
      <EntryNote entry={entry} />
      {hasRows && (
        <>
          <div className="row-between">
            <span className="row">
              <Badge tone={HEALTH[data.health].tone}>{HEALTH[data.health].label}</Badge>
              {data.running && <Badge tone="info">Koşuyor</Badge>}
            </span>
            <span className="muted small">{data.lastRun ? `Son koşu ${ago(data.lastRun.created_at)}` : 'Koşu yok'}</span>
          </div>
          <StatusBar counts={data.counts} total={data.rows.length} />
          <ul className="facts">
            <li>
              <strong>{data.rows.length}</strong> kart
            </li>
            {STATUS_ORDER.filter((status) => data.counts[status]).map((status) => (
              <li key={status}>
                <strong>{data.counts[status]}</strong> {statusInfo(status).label}
              </li>
            ))}
            {data.deviceCards > 0 && (
              <li>
                <strong>{data.deviceCards}</strong> cihazda
              </li>
            )}
            {!data.denied.includes('Issues') && (
              <li>
                <strong>{data.openIssues}</strong> açık sorun
              </li>
            )}
          </ul>
        </>
      )}
      {site && (
        <p className="site small">
          <span className={`dot tone-${site.down ? 'bad' : 'ok'}`} aria-hidden="true" />
          <SmartLink href={site.url}>Canlı site</SmartLink> {site.down ? 'yanıt vermiyor' : 'yayında'}
        </p>
      )}
    </article>
  );
}
