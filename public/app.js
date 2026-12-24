import { html, icon, api, setZone, num, dateText, AGENT, PLATFORM, ROLE } from './lib.js';
import * as V from './views.js';

const $app = document.getElementById('app');
const $dialog = document.getElementById('dialog');
const $toast = document.getElementById('toast');
const s = { user: null, drafts: {}, slide: {}, filter: { days: 30, platform: '' } };

const NAV = [['ringkasan', 'Ringkasan', 'home'], ['campaign', 'Campaign', 'campaign'], ['approval', 'Approval', 'approval'], ['kalender', 'Kalender', 'calendar'], ['analitik', 'Analitik', 'chart'], ['koneksi', 'Koneksi', 'plug'], ['brand', 'Brand & tim', 'brand']];
const route = () => {
  const [path, q] = location.hash.slice(2).split('?');
  const [page, arg] = path.split('/');
  return { page: page || 'ringkasan', arg, q: new URLSearchParams(q) };
};
const VIEW = {
  ringkasan: () => V.home(s), campaign: (r) => (r.arg === 'baru' ? V.newCampaign(s) : V.campaigns(s)), approval: (r) => V.approval(s, Number(r.arg)),
  konten: (r) => V.content(s, Number(r.arg)), kalender: () => V.calendar(s), analitik: () => V.analytics(s), koneksi: (r) => V.connections(s, r.q), brand: () => V.brand(s),
};

let toastTimer;
function toast(msg, bad) {
  $toast.textContent = msg;
  $toast.className = bad ? 'bad' : '';
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => ($toast.textContent = ''), bad ? 7000 : 3500);
}

let painted = '';
let shell = false;
/** Gambar ulang hanya bila isinya berubah. Pembaruan otomatis menunggu saat orang sedang mengetik atau memutar video. */
function paint(auto = false) {
  const r = route();
  const main = document.querySelector('main');
  if (auto && main && (main.contains(document.activeElement) && document.activeElement.matches('input, textarea, select') || [...main.querySelectorAll('video')].some((v) => !v.paused))) {
    stale = true;
    return;
  }
  stale = false;
  if (!shell) {
    $app.innerHTML = html`<div class="shell"><header class="side"><p class="logo">MY CMD</p><p>Marketing Dashboard</p><nav aria-label="Menu utama"></nav><div class="who"><div><b>${s.user.name}</b>${ROLE[s.user.role]}</div><button data-act="logout" aria-label="Keluar" title="Keluar">${icon('logout')}</button></div></header><main></main></div>`;
    shell = true;
    painted = '';
  }
  const n = s.counts.review ?? 0;
  const active = r.page === 'konten' ? 'campaign' : r.page;
  const nav = String(html`${NAV.map(([id, label, ic]) => html`<a href="#/${id}" ${id === active ? html`aria-current="page"` : ''} aria-label="${label}">${icon(ic)}<span>${label}</span>${id === 'approval' && n ? html`<span class="badge">${n}</span>` : ''}</a>`)}`);
  const $nav = document.querySelector('.side nav');
  if ($nav.dataset.v !== nav) {
    $nav.innerHTML = nav;
    $nav.dataset.v = nav;
  }
  const view = String((VIEW[r.page] ?? VIEW.ringkasan)(r));
  if (view === painted) return;
  painted = view;
  document.querySelector('main').innerHTML = view;
}
let stale = false;
document.addEventListener('focusout', () => setTimeout(() => stale && paint(true), 200));

async function load() {
  Object.assign(s, await api('/state'));
  setZone(s.timezone);
  const { page } = route();
  const jobs = [];
  if (page === 'ringkasan') jobs.push(api('/analytics?days=30').then((a) => (s.analytics = a)));
  if (page === 'analitik') jobs.push(api(`/analytics?days=${s.filter.days}&platform=${s.filter.platform}`).then((a) => (s.analytics = a)));
  if (page === 'brand' && s.user.role === 'admin') jobs.push(api('/users').then((u) => (s.users = u)));
  if (page === 'approval' && s.user.role !== 'member' && !(s.creator && !s.creator.error)) jobs.push(api('/tiktok/creator').then((c) => (s.creator = c), (e) => (s.creator = { error: e.message })));
  await Promise.all(jobs);
}
const refresh = async (auto) => {
  await load();
  paint(auto);
};

const ask = (title, body, button, { note, danger } = {}) => new Promise((resolve) => {
  $dialog.innerHTML = html`<form method="dialog"><h2>${title}</h2><p class="mute">${body}</p>${note ? html`<div class="field"><label for="d-note">Catatan</label><textarea id="d-note" required maxlength="1000" autofocus></textarea></div>` : ''}
    <div class="row"><button class="btn" value="no" formnovalidate>Batal</button><button class="btn ${danger ? 'danger' : 'main'}" value="yes">${button}</button></div></form>`;
  $dialog.returnValue = 'no';
  $dialog.onclose = () => resolve($dialog.returnValue === 'yes' ? $dialog.querySelector('textarea')?.value.trim() || true : null);
  $dialog.showModal();
});
const send = async (path, body, msg, method = 'POST') => {
  await api(path, { method, body });
  if (msg) toast(msg);
  await refresh();
};

const ACT = {
  async logout() { await api('/logout', { method: 'POST' }); location.reload(); },
  pause: (d) => send('/orchestrator', { paused: Boolean(d.paused) }),
  slide(d) { s.slide[d.id] = Number(d.i); paint(); },
  approve: (d) => send(`/posts/${d.id}/approve-task`, { agent: d.agent }, `Hasil ${AGENT[d.agent]} disetujui`),
  unapprove: (d) => send(`/posts/${d.id}/unapprove-task`, { agent: d.agent }),
  async revise(d) {
    const after = { planner: 'Designer dan Creator ikut menyesuaikan, jadi ketiganya perlu disetujui ulang.', designer: 'Creator ikut menyesuaikan, jadi keduanya perlu disetujui ulang.', creator: 'Hanya hasil Creator yang perlu disetujui ulang.' };
    const note = await ask(`Minta revisi ke ${AGENT[d.agent]}`, `Tulis apa yang harus diubah. ${after[d.agent]}`, 'Kirim catatan', { note: true });
    if (note) await send(`/posts/${d.id}/revise`, { agent: d.agent, note }, `Catatan dikirim ke ${AGENT[d.agent]}`);
  },
  edit(d) { s.editing = Number(d.id); paint(); document.getElementById('ig_caption')?.focus(); },
  'edit-cancel'() { s.editing = null; paint(); },
  async reject(d) {
    if (await ask('Tolak konten ini?', 'Konten yang ditolak tidak bisa diterbitkan atau dikembalikan.', 'Tolak konten', { danger: true })) await send(`/posts/${d.id}/reject`, {}, 'Konten ditolak');
  },
  async withdraw(d) {
    if (await ask('Tarik dari jadwal?', 'Konten kembali ke antrean approval dan ketiga tugas perlu disetujui ulang.', 'Tarik konten')) {
      await send(`/posts/${d.id}/withdraw`, {});
      location.hash = `#/approval/${d.id}`;
    }
  },
  mark: (d) => send(`/posts/${d.id}/retry-publish`, { platform: d.platform, action: 'mark' }, 'Ditandai sudah terbit'),
  async republish(d) {
    if (d.unknown && !(await ask(`Sudah cek akun ${PLATFORM[d.platform]}?`, 'Hasil publish sebelumnya tidak diketahui. Kalau ternyata sudah terbit, mencoba lagi akan membuat postingan ganda.', 'Belum terbit, coba lagi'))) return;
    await send(`/posts/${d.id}/retry-publish`, { platform: d.platform, action: 'retry' }, 'Mencoba lagi');
  },
  'retry-task': (d) => send(`/tasks/${d.id}/retry`, {}, 'Tugas dijalankan ulang'),
  month(d) { s.month = d.m; paint(); },
  async filter(d) { s.filter[d.key] = d.key === 'days' ? Number(d.value) : d.value; await refresh(); },
  'refresh-metrics': async () => {
    const r = await api('/analytics/refresh', { method: 'POST' });
    await refresh();
    r.failed ? toast(`${r.failed} dari ${r.total} publikasi gagal diambil. Cek koneksi akun.`, true) : toast('Data diperbarui');
  },
  insight: () => send('/analytics/insight', {}, 'Rekomendasi diperbarui'),
  'use-insight'() { s.prefill = s.analytics.insight.next_campaign; location.hash = '#/campaign/baru'; },
  async disconnect(d) {
    if (await ask(`Putuskan ${PLATFORM[d.platform]}?`, 'Konten terjadwal untuk platform ini akan gagal terbit sampai akun dihubungkan lagi.', 'Putuskan', { danger: true })) await send(`/accounts/${d.platform}`, undefined, 'Akun diputus', 'DELETE');
  },
  async 'del-user'(d) {
    if (await ask(`Hapus ${d.name}?`, 'Akses ke dashboard langsung dicabut.', 'Hapus', { danger: true })) await send(`/users/${d.id}`, undefined, 'Anggota dihapus', 'DELETE');
  },
};

const words = (t) => t.split(/[\s,#]+/).filter(Boolean);
const FORM = {
  async login(f) { await api('/login', { method: 'POST', body: Object.fromEntries(f) }); await start(); },
  async setup(f) { await api('/setup', { method: 'POST', body: Object.fromEntries(f) }); await start(); },
  async campaign(f) {
    await api('/campaigns', { method: 'POST', body: { ...Object.fromEntries(f), platforms: f.getAll('platforms'), formats: f.getAll('formats'), count: Number(f.get('count')) } });
    s.prefill = null;
    toast('Brief dikirim ke Planner');
    location.hash = '#/campaign';
  },
  async copy(f, el) {
    await api(`/posts/${el.dataset.id}/copy`, { method: 'PUT', body: {
      instagram: { caption: f.get('ig_caption'), hashtags: words(f.get('ig_tags')), alt_text: f.get('ig_alt') },
      tiktok: { title: f.get('tt_title'), description: f.get('tt_desc'), hashtags: words(f.get('tt_tags')) },
    } });
    s.editing = null;
    toast('Caption disimpan. Creator perlu disetujui ulang.');
    await refresh();
  },
  async finalize(f, el, how) {
    const id = el.dataset.id;
    const now = how === 'now';
    if (now && !(await ask('Publikasikan sekarang?', s.mode.live ? 'Konten langsung dikirim ke media sosial dan tidak bisa ditarik dari sini.' : 'Mode simulasi: konten ditandai terbit tanpa dikirim ke media sosial.', 'Publikasikan'))) return;
    await api(`/posts/${id}/finalize`, { method: 'POST', body: { now, local: f.get('local'), tiktok: Object.fromEntries(['privacy', 'comment', 'duet', 'stitch', 'yourBrand', 'brandedContent', 'consent'].map((k) => [k, k === 'privacy' ? f.get(k) : f.has(k)])) } });
    delete s.drafts[id];
    toast(now ? 'Sedang dikirim' : 'Konten dikunci dan dijadwalkan');
    location.hash = `#/konten/${id}`;
  },
  brand: (f) => send('/brand', { ...Object.fromEntries(f), colors: [f.get('c0'), f.get('c1'), f.get('c2')] }, 'Profil brand disimpan', 'PUT'),
  user: async (f, el) => { await send('/users', Object.fromEntries(f), 'Anggota ditambahkan'); el.reset?.(); },
};

async function guard(el, fn) {
  if (el?.disabled) return;
  if (el) el.disabled = true;
  try {
    await fn();
  } catch (e) {
    if (e.status === 401 && s.user) return location.reload();
    toast(e.message, true);
  } finally {
    if (el) el.disabled = false;
  }
}
document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-act]');
  if (el) guard(el, () => ACT[el.dataset.act](el.dataset));
});
document.addEventListener('submit', (e) => {
  const el = e.target.closest('[data-form]');
  if (!el) return;
  e.preventDefault();
  guard(e.submitter, () => FORM[el.dataset.form](new FormData(el), el, e.submitter?.value));
});
document.addEventListener('input', (e) => {
  const id = e.target.closest('[data-draft]')?.dataset.draft;
  if (!id) return;
  const { name, type, checked, value } = e.target;
  (s.drafts[id] ??= {})[name] = type === 'checkbox' ? checked : value;
  if (name === 'brandedContent') paint();
});
document.addEventListener('pointermove', (e) => {
  const plot = e.target.closest?.('[data-plot]');
  document.querySelectorAll('[data-plot]').forEach((p) => {
    const tip = p.querySelector('.tip');
    const cross = p.querySelector('[data-cross]');
    if (p !== plot) {
      tip.hidden = true;
      cross.setAttribute('visibility', 'hidden');
      return;
    }
    const { w, l, r } = V.CHART;
    const box = p.getBoundingClientRect();
    const rows = s.analytics.daily;
    const i = Math.min(rows.length - 1, Math.max(0, Math.round((((e.clientX - box.left) / box.width) * w - l) / ((w - l - r) / (rows.length - 1)))));
    const x = l + ((w - l - r) * i) / (rows.length - 1);
    cross.setAttribute('x1', x);
    cross.setAttribute('x2', x);
    cross.setAttribute('visibility', 'visible');
    tip.innerHTML = html`<b>${dateText(rows[i].day)}</b>${(s.filter.platform && route().page === 'analitik' ? [s.filter.platform] : ['instagram', 'tiktok']).map((k) => html`<br>${PLATFORM[k]}: ${num(rows[i][k])}`)}`;
    tip.hidden = false;
    tip.style.left = `${Math.min(box.width - 70, Math.max(70, (x / w) * box.width))}px`;
  });
});
window.addEventListener('hashchange', () => guard(null, async () => {
  if (!s.user) return;
  s.editing = null;
  if (route().page === 'analitik') s.analytics = null;
  await refresh();
  window.scrollTo(0, 0);
}));

let events;
async function start() {
  const me = await api('/me');
  s.user = me.user;
  shell = false;
  if (!me.user) {
    $app.innerHTML = V.login(me.setup);
    return;
  }
  await refresh();
  events?.close();
  events = new EventSource('/api/events');
  events.onmessage = () => guard(null, () => refresh(true));
}
start().catch((e) => {
  $app.innerHTML = html`<div class="gate-page"><div class="card"><h1>Tidak bisa memuat</h1><p>${e.message}</p></div></div>`;
});
