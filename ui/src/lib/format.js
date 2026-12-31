// Turkish labels and times shared by the screens.

const STATUS = {
  passed: { label: 'geçti', tone: 'ok' },
  failed: { label: 'kaldı', tone: 'bad' },
  flaky: { label: 'kararsız', tone: 'warn' },
  skipped: { label: 'atlandı', tone: 'muted' },
  running: { label: 'koşuyor', tone: 'info' },
  'not-written': { label: 'yazılmadı', tone: 'muted' },
};
export const STATUS_ORDER = ['failed', 'flaky', 'passed', 'not-written', 'skipped', 'running'];
export const statusInfo = (status) => STATUS[status] ?? { label: status || '—', tone: 'muted' };

export const HEALTH = {
  passing: { label: 'Sağlam', tone: 'ok' },
  warning: { label: 'Açık sorun var', tone: 'warn' },
  failing: { label: 'Kırık', tone: 'bad' },
  partial: { label: 'İzin eksik', tone: 'warn' },
  unknown: { label: 'Koşu yok', tone: 'muted' },
};
export const VERDICT = {
  ready: { label: 'Hazır', tone: 'ok' },
  warnings: { label: 'Uyarılarla hazır', tone: 'warn' },
  blocked: { label: 'Hazır değil', tone: 'bad' },
};

const PRIORITY = { critical: 'kritik', high: 'yüksek', medium: 'orta', normal: 'normal', low: 'düşük' };
export const priorityLabel = (priority) => PRIORITY[priority] ?? priority ?? '—';

const EVENT = { push: 'commit', schedule: 'zamanlanmış', workflow_dispatch: 'elle başlatıldı' };
export const eventLabel = (event) => EVENT[event] ?? event;

const CONCLUSION = {
  success: { label: 'başarılı', tone: 'ok' },
  failure: { label: 'başarısız', tone: 'bad' },
  timed_out: { label: 'zaman aşımı', tone: 'bad' },
  startup_failure: { label: 'başlatılamadı', tone: 'bad' },
  cancelled: { label: 'iptal edildi', tone: 'muted' },
  skipped: { label: 'atlandı', tone: 'muted' },
};
export function runInfo(run) {
  if (!run.conclusion) return { label: run.status === 'in_progress' ? 'sürüyor' : 'sırada', tone: 'info' };
  return CONCLUSION[run.conclusion] ?? { label: run.conclusion, tone: 'muted' };
}

// Whole units that have passed, as releaseReadiness counts its days.
const relative = new Intl.RelativeTimeFormat('tr', { numeric: 'always' });
const STEPS = [
  [60, 'second'],
  [60, 'minute'],
  [24, 'hour'],
  [30, 'day'],
  [12, 'month'],
];

export function ago(time, now = Date.now()) {
  const ms = new Date(time ?? NaN).getTime();
  if (!Number.isFinite(ms)) return '—';
  let value = (ms - now) / 1000;
  if (Math.abs(value) < 60) return 'az önce';
  for (const [size, unit] of STEPS) {
    if (Math.abs(value) < size) return relative.format(Math.trunc(value), unit);
    value /= size;
  }
  return relative.format(Math.trunc(value), 'year');
}

export const dateTime = (iso) =>
  new Date(iso).toLocaleString('tr-TR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
export const day = (iso) => new Date(`${iso}T00:00:00`).toLocaleDateString('tr-TR', { day: 'numeric', month: 'long' });

// "Ç" and "c", "İ" and "i" match each other, so a search works from any keyboard.
export const searchable = (text) =>
  String(text ?? '')
    .toLocaleLowerCase('tr-TR')
    .replace(/ı/g, 'i')
    .normalize('NFD')
    .replace(/\p{M}/gu, '');
