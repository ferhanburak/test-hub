import { Badge, EntryNote, ReadinessList } from '../components.jsx';
import { releaseReadiness } from '../lib/data.js';
import { VERDICT } from '../lib/format.js';

export default function Release({ hub, projects }) {
  return (
    <>
      <h1>Release hazırlığı</h1>
      <p className="muted small">
        Kalan kritik test ya da başarısız son koşu release'i durdurur. Diğer kırıklar, kararsız testler ve eski cihaz koşuları
        uyarıdır.
      </p>
      <div className="stack">
        {projects.map((project) => {
          const entry = hub.entries[project.key];
          const readiness = entry?.data?.rows ? releaseReadiness(entry.data) : null;
          return (
            <article key={project.key} className="card">
              <div className="row-between">
                <h2>{readiness ? <a href={`#/p/${project.key}`}>{project.name}</a> : project.name}</h2>
                {readiness && <Badge tone={VERDICT[readiness.verdict].tone}>{VERDICT[readiness.verdict].label}</Badge>}
              </div>
              <EntryNote entry={entry} />
              {readiness && <ReadinessList readiness={readiness} />}
            </article>
          );
        })}
      </div>
    </>
  );
}
