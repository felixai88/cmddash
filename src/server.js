import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { config, mediaDir, PLATFORMS, FORMATS, AGENTS } from './config.js';
import { db, getBrand, getPost, getSetting, setSetting, postTasks, readPost } from './db.js';
import { bus, changed, log } from './events.js';
import { checkPassword, hashPassword, randomToken, sha256 } from './security.js';
import { localToUtc, localDay } from './time.js';
import * as gate from './approval.js';
import * as orchestrator from './orchestrator.js';
import { PLATFORM, publishDue, retryPublish, startPublisher } from './publisher.js';
import { collectMetrics, makeInsight, report, startAnalytics } from './analytics.js';
import { aiReady } from './agents/llm.js';

if (config.secret.length < 32) {
  console.error('APP_SECRET belum diisi (minimal 32 karakter). Salin .env.example menjadi .env lalu ikuti petunjuk di dalamnya.');
  process.exit(1);
}

const app = express();
const https = config.baseUrl.startsWith('https://');
app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use((req, res, next) => {
  res.set({
    'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'same-origin',
  });
  next();
});

const bad = (message, status = 400) => Object.assign(new Error(message), { status });
const need = (value, label, max = 2000) => {
  const s = String(value ?? '').trim();
  if (!s) throw bad(`${label} wajib diisi.`);
  if (s.length > max) throw bad(`${label} terlalu panjang (maks. ${max} karakter).`);
  return s;
};
const optional = (value, max = 2000) => String(value ?? '').trim().slice(0, max);

// ── Sesi ────────────────────────────────────────────────
const COOKIE = 'mycmd_session';
const SESSION = 14 * 86_400_000;
const cookieOf = (req) => /(?:^|;\s*)mycmd_session=([\w-]+)/.exec(req.headers.cookie ?? '')?.[1];
app.use((req, res, next) => {
  const token = cookieOf(req);
  req.user = token && db.get(
    'SELECT u.id, u.name, u.email, u.role FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ?', sha256(token), Date.now());
  next();
});
function startSession(res, userId) {
  const token = randomToken();
  db.run('DELETE FROM sessions WHERE expires_at < ?', Date.now());
  db.run('INSERT INTO sessions VALUES (?, ?, ?)', sha256(token), userId, Date.now() + SESSION);
  res.cookie(COOKIE, token, { httpOnly: true, sameSite: 'lax', secure: https, maxAge: SESSION, path: '/' });
}

const attempts = new Map();
function throttle(req, res, next) {
  const now = Date.now();
  for (const [k, v] of attempts) if (v.until < now) attempts.delete(k);
  const a = attempts.get(req.ip) ?? { n: 0, until: now + 15 * 60_000 };
  if (++a.n > 10) throw bad('Terlalu banyak percobaan. Coba lagi 15 menit lagi.', 429);
  attempts.set(req.ip, a);
  next();
}

// ── Media: terbuka untuk tim, dan untuk Instagram/TikTok hanya setelah konten disetujui ──
app.get('/media/:file', (req, res) => {
  const row = db.get('SELECT p.status FROM media_files m JOIN posts p ON p.id = m.post_id WHERE m.file = ?', req.params.file);
  const open = row && ['approved', 'publishing', 'published', 'partial', 'failed'].includes(row.status);
  if (!row || (!req.user && !open)) return res.sendStatus(404);
  res.set('Cache-Control', req.user && !open ? 'private, max-age=3600' : 'public, max-age=86400');
  res.sendFile(req.params.file, { root: mediaDir });
});

// Berkas verifikasi domain dari TikTok/Meta: taruh file .txt/.html di folder data/verifikasi
app.get(/^\/([\w-]+\.(?:txt|html))$/, (req, res, next) => {
  const root = path.join(config.dataDir, 'verifikasi');
  fs.existsSync(path.join(root, req.params[0])) ? res.type('text/plain').sendFile(req.params[0], { root }) : next();
});

app.use(express.static(path.join(config.root, 'public'), { maxAge: 0 }));

const api = express.Router();
app.use('/api', api);
api.use((req, res, next) => {
  // Permintaan lintas situs tidak bisa mengirim header ini tanpa izin CORS, yang tidak pernah kami berikan.
  if (req.method !== 'GET' && req.get('x-mycmd') !== '1') throw bad('Permintaan ditolak.', 403);
  res.set('Cache-Control', 'no-store');
  next();
}, express.json({ limit: '200kb' }));

const setupCode = randomToken(6);
const isNew = () => !db.get('SELECT 1 FROM users');

api.get('/me', (req, res) => res.json({ user: req.user ?? null, setup: isNew() }));

const newUser = async ({ name, email, password, role }) => {
  const mail = need(email, 'Email', 200).toLowerCase();
  if (!/^\S+@\S+\.\S+$/.test(mail)) throw bad('Format email tidak benar.');
  if (String(password ?? '').length < 10) throw bad('Kata sandi minimal 10 karakter.');
  if (db.get('SELECT 1 FROM users WHERE email = ?', mail)) throw bad('Email ini sudah terdaftar.');
  const hash = await hashPassword(String(password));
  return Number(db.run('INSERT INTO users (name, email, pass, role, created_at) VALUES (?, ?, ?, ?, ?)', need(name, 'Nama', 80), mail, hash, role, Date.now()).lastInsertRowid);
};

api.post('/setup', throttle, async (req, res) => {
  if (!isNew()) throw bad('Aplikasi sudah disiapkan.', 409);
  if (req.body.code !== setupCode) throw bad('Kode setup salah. Lihat kode di terminal server.', 403);
  startSession(res, await newUser({ ...req.body, role: 'admin' }));
  res.json({ ok: true });
});

const dummyHash = await hashPassword(randomToken());
api.post('/login', throttle, async (req, res) => {
  const u = db.get('SELECT * FROM users WHERE email = ?', String(req.body.email ?? '').trim().toLowerCase());
  const ok = await checkPassword(String(req.body.password ?? ''), u?.pass ?? dummyHash);
  if (!u || !ok) throw bad('Email atau kata sandi salah.', 401);
  attempts.delete(req.ip);
  startSession(res, u.id);
  res.json({ ok: true });
});

api.use((req, res, next) => {
  if (!req.user) throw bad('Silakan masuk dulu.', 401);
  next();
});
const allow = (...roles) => (req, res, next) => {
  if (!roles.includes(req.user.role)) throw bad('Peranmu tidak punya izin untuk tindakan ini.', 403);
  next();
};
const approver = allow('admin', 'approver');
const admin = allow('admin');

api.post('/logout', (req, res) => {
  db.run('DELETE FROM sessions WHERE token_hash = ?', sha256(cookieOf(req)));
  res.clearCookie(COOKIE).json({ ok: true });
});

api.get('/events', (req, res) => {
  res.set({ 'Content-Type': 'text/event-stream', 'X-Accel-Buffering': 'no' });
  res.flushHeaders();
  let timer = null;
  const send = () => (timer ??= setTimeout(() => {
    timer = null;
    res.write('data: changed\n\n');
  }, 250));
  const beat = setInterval(() => res.write(': hidup\n\n'), 25_000);
  bus.on('changed', send);
  req.on('close', () => {
    bus.off('changed', send);
    clearInterval(beat);
    clearTimeout(timer);
  });
});

// ── Data ────────────────────────────────────────────────
const accounts = () => PLATFORMS.map((platform) => {
  const a = db.get('SELECT username, expires_at, connected_at FROM accounts WHERE platform = ?', platform);
  return { platform, configured: Boolean(config[platform].id && config[platform].secret), connected: Boolean(a), ...a, callback: `${config.baseUrl}/oauth/${platform}/callback` };
});
const tasksOf = (id) => postTasks(id).map(({ approved_hash, ...t }) => t);
const pubsOf = (id) => db.all('SELECT platform, status, simulated, url, error, published_at FROM publications WHERE post_id = ?', id);
const full = (row) => {
  const p = readPost(row);
  if (p.approval) delete p.approval.hash;
  p.media = p.media.map(({ base, ...m }) => m);
  return { ...p, tasks: tasksOf(p.id), publications: pubsOf(p.id) };
};
const POSTS = 'SELECT p.*, c.name AS campaign FROM posts p JOIN campaigns c ON c.id = p.campaign_id';

api.get('/state', (req, res) => {
  const tasks = db.all(`SELECT t.agent, t.status, t.post_id, t.updated_at, json_extract(p.plan, '$.title') AS title, c.name AS campaign
    FROM tasks t JOIN campaigns c ON c.id = t.campaign_id LEFT JOIN posts p ON p.id = t.post_id WHERE t.status IN ('queued','running','failed') ORDER BY t.id`);
  res.json({
    mode: { ai: aiReady(), live: config.live, publicUrl: https, textModel: config.openai.textModel, imageModel: config.openai.imageModel },
    timezone: config.timezone, today: localDay(Date.now()), paused: getSetting('paused', false), brand: getBrand(), accounts: accounts(), tasks,
    counts: Object.fromEntries(db.all('SELECT status, COUNT(*) AS n FROM posts GROUP BY status').map((r) => [r.status, r.n])),
    done: Object.fromEntries(db.all("SELECT agent, COUNT(*) AS n FROM tasks WHERE status IN ('done','review','approved') GROUP BY agent").map((r) => [r.agent, r.n])),
    posts: db.all(`${POSTS} ORDER BY p.scheduled_at`).map(full),
    campaigns: db.all(`SELECT c.*, (SELECT status FROM tasks t WHERE t.campaign_id = c.id AND t.post_id IS NULL) AS plan_status,
      (SELECT id FROM tasks t WHERE t.campaign_id = c.id AND t.post_id IS NULL) AS plan_task,
      (SELECT error FROM tasks t WHERE t.campaign_id = c.id AND t.post_id IS NULL) AS plan_error FROM campaigns c ORDER BY c.id DESC`)
      .map((c) => ({ ...c, brief: JSON.parse(c.brief), strategy: c.strategy && JSON.parse(c.strategy) })),
    activity: db.all('SELECT * FROM activity ORDER BY id DESC LIMIT 30'),
  });
});

const subset = (list, allowed, label) => {
  const out = allowed.filter((x) => Array.isArray(list) && list.includes(x));
  if (!out.length) throw bad(`Pilih minimal satu ${label}.`);
  return out;
};

api.post('/campaigns', (req, res) => {
  const b = req.body;
  const count = Number(b.count);
  if (!Number.isInteger(count) || count < 1 || count > 20) throw bad('Jumlah konten harus 1 sampai 20.');
  const [start, end] = [b.start, b.end].map((d) => (/^\d{4}-\d{2}-\d{2}$/.test(d) && Number.isFinite(Date.parse(d)) ? d : null));
  if (!start || !end || end < start) throw bad('Tanggal selesai harus sama atau setelah tanggal mulai.');
  if (end < localDay(Date.now())) throw bad('Periode campaign sudah lewat.');
  const id = orchestrator.createCampaign(need(b.name, 'Nama campaign', 100), {
    goal: need(b.goal, 'Tujuan', 500), product: need(b.product, 'Produk atau topik', 200), audience: optional(b.audience, 500), notes: optional(b.notes, 3000),
    platforms: subset(b.platforms, PLATFORMS, 'platform'), formats: subset(b.formats, FORMATS, 'format'), count, start, end,
  }, req.user);
  res.status(201).json({ id });
});

const post = (req) => getPost(Number(req.params.id)) ?? (() => { throw bad('Konten tidak ditemukan.', 404); })();
const agentOf = (req) => (AGENTS.includes(req.body.agent) ? req.body.agent : (() => { throw bad('Agent tidak dikenal.'); })());
const done = (res) => {
  changed();
  res.json({ ok: true });
};

api.post('/posts/:id/approve-task', approver, (req, res) => (gate.approveTask(post(req).id, agentOf(req), req.user), done(res)));
api.post('/posts/:id/unapprove-task', approver, (req, res) => {
  const p = post(req);
  if (p.status !== 'review') throw bad('Konten sudah dikunci.', 409);
  gate.unapprove(p.id, [agentOf(req)]);
  done(res);
});
api.post('/posts/:id/revise', (req, res) => (orchestrator.requestRevision(post(req).id, agentOf(req), need(req.body.note, 'Catatan revisi', 1000), req.user), done(res)));
api.put('/posts/:id/copy', (req, res) => (orchestrator.editCopy(post(req).id, req.body, req.user), done(res)));
api.post('/posts/:id/reject', approver, (req, res) => {
  const p = post(req);
  const r = db.run("UPDATE posts SET status = 'rejected', updated_at = ? WHERE id = ? AND status = 'review'", Date.now(), p.id);
  if (!r.changes) throw bad('Konten ini tidak sedang menunggu approval.', 409);
  log(req.user.name, `menolak “${p.plan.title}”`, p.id);
  done(res);
});
api.post('/posts/:id/withdraw', approver, (req, res) => (gate.withdraw(post(req).id, req.user), done(res)));

api.post('/posts/:id/finalize', approver, async (req, res) => {
  const p = post(req);
  const { now, local, tiktok: t } = req.body;
  const scheduledAt = now ? Date.now() : localToUtc(local);
  if (!Number.isFinite(scheduledAt)) throw bad('Tanggal publish tidak benar.');
  if (!now && scheduledAt < Date.now()) throw bad('Jadwal sudah lewat. Pilih waktu baru atau publikasikan sekarang.');
  if (config.live) {
    const missing = p.platforms.filter((x) => !db.get('SELECT 1 FROM accounts WHERE platform = ?', x));
    if (missing.length) throw bad(`Hubungkan akun ${missing.join(' dan ')} dulu di halaman Koneksi.`, 409);
  }
  let tiktok = null;
  if (p.platforms.includes('tiktok')) {
    const info = await PLATFORM.tiktok.creatorInfo();
    if (!info.privacy_level_options.includes(t?.privacy)) throw bad('Pilih siapa yang bisa melihat konten di TikTok.');
    if (t.brandedContent && t.privacy === 'SELF_ONLY') throw bad('Konten berbayar pihak ketiga tidak bisa diatur “Hanya saya”.');
    if (!t.consent) throw bad('Centang persetujuan ketentuan TikTok dulu.');
    tiktok = { privacy: t.privacy, comment: Boolean(t.comment), duet: Boolean(t.duet), stitch: Boolean(t.stitch), yourBrand: Boolean(t.yourBrand), brandedContent: Boolean(t.brandedContent) };
  }
  gate.finalize(p.id, { scheduledAt, tiktok }, req.user);
  if (now) void publishDue().catch(console.error);
  done(res);
});
api.post('/posts/:id/retry-publish', approver, (req, res) => {
  if (!PLATFORMS.includes(req.body.platform)) throw bad('Platform tidak dikenal.');
  retryPublish(post(req).id, req.body.platform, req.body.action, req.user);
  done(res);
});
api.post('/tasks/:id/retry', (req, res) => (orchestrator.retryTask(Number(req.params.id), req.user), done(res)));
api.get('/tiktok/creator', approver, async (req, res) => res.json(await PLATFORM.tiktok.creatorInfo()));

api.post('/orchestrator', admin, (req, res) => {
  setSetting('paused', Boolean(req.body.paused));
  log(req.user.name, req.body.paused ? 'menjeda semua agent' : 'menjalankan agent kembali');
  orchestrator.kick();
  done(res);
});

api.get('/analytics', (req, res) => {
  const days = [7, 30, 90].includes(Number(req.query.days)) ? Number(req.query.days) : 30;
  res.json(report(days, PLATFORMS.includes(req.query.platform) ? req.query.platform : null));
});
api.post('/analytics/refresh', async (req, res) => res.json(await collectMetrics()));
api.post('/analytics/insight', async (req, res) => (await makeInsight(req.user.name), done(res)));

api.put('/brand', admin, (req, res) => {
  const b = req.body;
  const colors = (Array.isArray(b.colors) ? b.colors : []).slice(0, 3);
  if (colors.length !== 3 || colors.some((c) => !/^#[0-9a-f]{6}$/i.test(c))) throw bad('Warna brand harus tiga kode hex.');
  setSetting('brand', { name: need(b.name, 'Nama brand', 60), about: optional(b.about), tone: optional(b.tone, 500), audience: optional(b.audience, 500), avoid: optional(b.avoid, 1000), hashtags: optional(b.hashtags, 300), colors });
  log(req.user.name, 'memperbarui profil brand');
  done(res);
});

api.get('/users', admin, (req, res) => res.json(db.all('SELECT id, name, email, role FROM users ORDER BY id')));
api.post('/users', admin, async (req, res) => {
  if (!['admin', 'approver', 'member'].includes(req.body.role)) throw bad('Pilih peran.');
  await newUser(req.body);
  log(req.user.name, `menambahkan ${req.body.name} ke tim`);
  done(res);
});
api.delete('/users/:id', admin, (req, res) => {
  if (Number(req.params.id) === req.user.id) throw bad('Kamu tidak bisa menghapus akunmu sendiri.');
  db.run('DELETE FROM users WHERE id = ?', Number(req.params.id));
  done(res);
});

// ── Menghubungkan akun ──────────────────────────────────
const states = new Map();
app.get('/oauth/:platform/start', (req, res) => {
  const { platform } = req.params;
  if (req.user?.role !== 'admin' || !PLATFORMS.includes(platform)) return res.redirect('/');
  if (!config[platform].id || !config[platform].secret) return res.redirect(`/#/koneksi?gagal=${encodeURIComponent('App ID dan secret belum diisi di file .env')}`);
  const state = randomToken();
  states.set(state, { platform, user: req.user.id, until: Date.now() + 10 * 60_000 });
  res.redirect(PLATFORM[platform].authUrl(state));
});
app.get('/oauth/:platform/callback', async (req, res) => {
  const s = states.get(req.query.state);
  states.delete(req.query.state);
  const back = (msg) => res.redirect(`/#/koneksi${msg ? `?gagal=${encodeURIComponent(msg)}` : '?berhasil=1'}`);
  if (!s || s.platform !== req.params.platform || s.user !== req.user?.id || s.until < Date.now()) return back('Sesi login kedaluwarsa. Coba hubungkan lagi.');
  if (!req.query.code) return back(String(req.query.error_description ?? 'Izin tidak diberikan.').slice(0, 200));
  try {
    await PLATFORM[s.platform].connect(String(req.query.code));
    log(req.user.name, `menghubungkan akun ${s.platform}`);
    back();
  } catch (e) {
    console.error('[oauth]', e.message);
    back(e.message);
  }
});
api.delete('/accounts/:platform', admin, (req, res) => {
  db.run('DELETE FROM accounts WHERE platform = ?', req.params.platform);
  log(req.user.name, `memutus akun ${req.params.platform}`);
  done(res);
});

app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  const known = err.status || err.name === 'PlatformError' || 'ambiguous' in err;
  if (!known) console.error(err);
  res.status(err.status ?? (known ? 502 : 500)).json({ error: known ? err.message : 'Terjadi kesalahan di server.' });
});

app.listen(config.port, () => {
  console.log(`\nMY CMD berjalan di ${config.baseUrl}`);
  console.log(`AI: ${aiReady() ? config.openai.textModel : 'template contoh (OPENAI_API_KEY kosong)'} · Publish: ${config.live ? 'LIVE' : 'simulasi'}`);
  if (isNew()) console.log(`\nKode setup untuk membuat akun admin pertama: ${setupCode}\n`);
  orchestrator.startOrchestrator();
  startPublisher();
  startAnalytics();
});
