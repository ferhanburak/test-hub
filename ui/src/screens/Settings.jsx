import { useState } from 'react';
import { SmartLink } from '../components.jsx';
import { checkToken, createClient, listRepos, projectFromRepo } from '../lib/data.js';

const NEW_TOKEN_URL = 'https://github.com/settings/personal-access-tokens/new';

export default function Settings({ token, onToken, hub, projects, extras, onExtras }) {
  return (
    <div className="settings">
      <h1>Ayarlar</h1>
      <TokenSettings token={token} onToken={onToken} hub={hub} projects={projects} />
      <ProjectSettings token={token} client={hub.client} projects={projects} extras={extras} onExtras={onExtras} />
    </div>
  );
}

function TokenSettings({ token, onToken, hub, projects }) {
  const [value, setValue] = useState('');
  const [status, setStatus] = useState({});

  const save = async (event) => {
    event.preventDefault();
    const wanted = value.trim();
    if (!wanted) return;
    setStatus({ busy: true });
    try {
      // Tried before it is stored, so a mistyped token never replaces a working one.
      await checkToken(createClient({ token: wanted }));
    } catch (error) {
      setStatus({ error: error.kind === 'auth' ? "GitHub bu token'ı kabul etmedi. Eksik kopyalanmış ya da süresi dolmuş olabilir." : error.message });
      return;
    }
    onToken(wanted);
  };

  return (
    <section>
      <h2>GitHub token'ı</h2>
      <p>
        Public projeler token olmadan görünür. Private projeler için salt okunur bir fine-grained token gerekir. Token yalnızca bu
        tarayıcıda saklanır ve sadece api.github.com'a gönderilir.
      </p>
      {token && <TokenState hub={hub} projects={projects} onRemove={() => onToken('')} />}
      <form className="form" onSubmit={save}>
        <label htmlFor="token">{token ? 'Yeni token' : 'Token'}</label>
        <input
          id="token"
          type="password"
          autoComplete="off"
          spellCheck="false"
          value={value}
          onChange={(event) => setValue(event.target.value)}
          placeholder="github_pat_…"
          aria-describedby="token-status"
        />
        <div id="token-status" role="status">
          {status.error && <p className="error small">{status.error}</p>}
        </div>
        <div className="row">
          <button type="submit" className="primary" disabled={status.busy || !value.trim()}>
            {status.busy ? 'Deneniyor…' : token ? 'Değiştir' : 'Kaydet'}
          </button>
        </div>
      </form>
      <details>
        <summary>Token nasıl alınır?</summary>
        <ol>
          <li>
            GitHub'da <SmartLink href={NEW_TOKEN_URL}>yeni fine-grained token</SmartLink> sayfasını aç.
          </li>
          <li>Repository access bölümünde test-hub'a bağlı proje repolarını seç.</li>
          <li>
            Permissions bölümünde <strong>Actions</strong>, <strong>Contents</strong> ve <strong>Issues</strong> için{' '}
            <em>Read-only</em> seç. Metadata kendiliğinden eklenir.
          </li>
        </ol>
        <p>İsteğe bağlı yazma izinleri:</p>
        <ul>
          <li>
            Kalan testlere not düşmek için <strong>Issues</strong>: <em>Read and write</em>.
          </li>
          <li>
            "Analiz ve test üret" düğmesi için <strong>Actions</strong>: <em>Read and write</em>.
          </li>
        </ul>
      </details>
    </section>
  );
}

function access(entry) {
  if (!entry || (entry.loading && !entry.data)) return ['muted', 'deneniyor…'];
  if (entry.error) return ['bad', entry.error.message];
  const { data } = entry;
  if (data.missing || data.needsToken) return ['bad', "token'ın erişimi yok"];
  return data.denied.length ? ['warn', `eksik okuma izni: ${data.denied.join(', ')}`] : ['ok', 'okunuyor'];
}

function TokenState({ hub, projects, onRemove }) {
  return (
    <>
      {hub.tokenError ? (
        <p className="notice tone-bad">{hub.tokenError.message} Aşağıdan yenisini ekle.</p>
      ) : (
        <ul className="plain" aria-label="Token'ın gördüğü projeler">
          {projects
            .filter((project) => project.connected !== false)
            .map((project) => {
              const [tone, text] = access(hub.entries[project.key]);
              return (
                <li key={project.key}>
                  <span className={`dot tone-${tone}`} aria-hidden="true" /> {project.name}: {text}
                </li>
              );
            })}
        </ul>
      )}
      <button type="button" className="danger" onClick={onRemove}>
        Kayıtlı token'ı sil
      </button>
    </>
  );
}

function ProjectSettings({ token, client, projects, extras, onExtras }) {
  const [repos, setRepos] = useState(null);
  const [choice, setChoice] = useState('');
  const [status, setStatus] = useState({});
  const known = new Set(projects.map((project) => project.repo.toLowerCase()));
  const available = repos?.filter((repo) => !known.has(repo.fullName.toLowerCase()));

  const load = async () => {
    setStatus({ busy: true });
    try {
      setRepos(await listRepos(client));
      setStatus({});
    } catch (error) {
      setStatus({ error: error.message });
    }
  };
  const add = (event) => {
    event.preventDefault();
    if (!choice) return;
    onExtras([...extras, projectFromRepo(choice, projects.map((project) => project.key))]);
    setStatus({ added: choice });
    setChoice('');
  };

  return (
    <section>
      <h2>Projeler</h2>
      <p>
        Hazır gelen {projects.length - extras.length} projenin yanına kendi repolarını ekleyebilirsin. Kartlar reponun{' '}
        <code>tests/catalog/</code> klasöründen okunur. Testleri ve belgeleri Claude'a hazırlatmak için repoda{' '}
        <code>test-hub-analyze.yml</code> bulunmalı.
      </p>
      {extras.length > 0 && (
        <ul className="plain">
          {extras.map((project) => (
            <li key={project.key} className="row-between">
              <a href={`#/p/${project.key}`}>{project.repo}</a>
              <button type="button" aria-label={`${project.repo} projesini kaldır`} onClick={() => onExtras(extras.filter((item) => item.key !== project.key))}>
                Kaldır
              </button>
            </li>
          ))}
        </ul>
      )}
      {!token ? (
        <p className="muted small">Repo eklemek için önce token'ı kaydet.</p>
      ) : !available ? (
        <button type="button" onClick={load} disabled={status.busy || !client?.authenticated}>
          {status.busy ? 'Listeleniyor…' : 'Repolarımı listele'}
        </button>
      ) : available.length ? (
        <form className="row" onSubmit={add}>
          <select aria-label="Eklenecek repo" value={choice} onChange={(event) => setChoice(event.target.value)}>
            <option value="">Repo seç…</option>
            {available.map((repo) => (
              <option key={repo.fullName} value={repo.fullName}>
                {repo.fullName}
                {repo.private ? ' (private)' : ''}
              </option>
            ))}
          </select>
          <button type="submit" disabled={!choice}>
            Ekle
          </button>
        </form>
      ) : (
        <p className="muted small">Token'ın gördüğü bütün repolar zaten panelde.</p>
      )}
      <div role="status">
        {status.error && <p className="error small">{status.error}</p>}
        {status.added && <p className="small">{status.added} eklendi.</p>}
      </div>
    </section>
  );
}
