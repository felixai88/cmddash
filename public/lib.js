/** Template dengan escape otomatis: semua nilai dianggap teks, kecuali hasil html`` lain. */
class Raw {
  constructor(s) { this.s = s; }
  toString() { return this.s; }
}
const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const out = (v) =>
  v instanceof Raw ? v.s : Array.isArray(v) ? v.map(out).join('') : v == null || v === false || v === true ? '' : String(v).replace(/[&<>"']/g, (c) => ESC[c]);
export const html = (parts, ...values) => new Raw(parts.reduce((acc, p, i) => acc + p + (i < values.length ? out(values[i]) : ''), ''));
export const icon = (name, cls = '') => html`<svg class="i ${cls}" aria-hidden="true"><use href="/icons.svg#${name}"/></svg>`;

export async function api(path, { method = 'GET', body } = {}) {
  const res = await fetch(`/api${path}`, {
    method, headers: { 'x-mycmd': '1', ...(body && { 'content-type': 'application/json' }) }, body: body && JSON.stringify(body),
  }).catch(() => { throw new Error('Server tidak bisa dihubungi. Cek koneksi lalu coba lagi.'); });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error ?? `Gagal (HTTP ${res.status})`), { status: res.status });
  return data;
}

let tz = 'Asia/Jakarta';
export const setZone = (z) => (tz = z);
const fmt = (opts) => (ms) => new Intl.DateTimeFormat('id-ID', { timeZone: tz, ...opts }).format(ms);
export const dateTime = fmt({ weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
export const clock = fmt({ hour: '2-digit', minute: '2-digit' });
export const dayKey = (ms) => new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(ms);
export const localInput = (ms) => `${dayKey(ms)}T${new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit' }).format(ms)}`;
export const dateText = (iso, opts = { day: 'numeric', month: 'short' }) => new Intl.DateTimeFormat('id-ID', { timeZone: 'UTC', ...opts }).format(Date.parse(`${iso}T00:00:00Z`));
export function ago(ms) {
  const m = Math.round((Date.now() - ms) / 60000);
  if (m < 1) return 'Baru saja';
  if (m < 60) return `${m} menit lalu`;
  if (m < 1440) return `${Math.round(m / 60)} jam lalu`;
  return dateTime(ms);
}
export const num = (n) => (n == null ? '–' : n.toLocaleString('id-ID'));
export const compact = (n) => new Intl.NumberFormat('id-ID', { notation: 'compact', maximumFractionDigits: 1 }).format(n);
export const pct = (n) => `${(n * 100).toFixed(1).replace('.', ',')}%`;

export const AGENT = { planner: 'Planner', designer: 'Designer', creator: 'Creator' };
export const PLATFORM = { instagram: 'Instagram', tiktok: 'TikTok' };
export const FORMAT = { image: 'Gambar', carousel: 'Carousel', video: 'Video' };
export const STATUS = {
  producing: ['Dikerjakan AI', ''], review: ['Menunggu approval', 'cream'], approved: ['Terjadwal', 'blue'], publishing: ['Sedang dikirim', 'blue'],
  published: ['Terbit', 'mint'], partial: ['Terbit sebagian', 'red'], failed: ['Gagal terbit', 'red'], rejected: ['Ditolak', ''],
};
export const ROLE = { admin: 'Admin', approver: 'Approver', member: 'Anggota' };
export const statusTag = (s) => html`<span class="tag ${STATUS[s][1]}">${STATUS[s][0]}</span>`;
