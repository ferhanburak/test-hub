// Projects shown in the panel. `catalog` is where the cards live: the project's
// own tests/catalog, or test-hub's catalog/<project>. `site` is the project's
// name in live-sites.json. `private` saves a request that would only say 404
// without a token; remove it when a repository goes public.
const project = (key, name, repo, line, extra = {}) => ({
  key,
  name,
  repo: `ferhanburak/${repo}`,
  line,
  catalog: { repo: `ferhanburak/${repo}`, path: 'tests/catalog' },
  ...extra,
});

export const PROJECTS = [
  project('celtikci', 'Çeltikci hukuk sitesi', 'celtikci-law-firm', 'web', { site: 'celtikci' }),
  project('soundapp', 'SoundApp', 'sound-app-v1', 'web', { site: 'soundapp', private: true }),
  project('tracksnap', 'TrackSnap', 'carfollow', 'mobil', { site: 'tracksnap-web', private: true }),
  project('mulakat-kocu', 'Mülakat koçu', 'mulakat-kocu', 'mobil'),
  project('optik-sinav-kocu', 'Optik sınav koçu', 'optik-sinav-kocu', 'mobil'),
  project('balsadekor', 'BALSA Dekor', 'balsadekor', 'web', { site: 'balsa', private: true, connected: false }),
];
