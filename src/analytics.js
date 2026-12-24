import { db, getBrand } from './db.js';
import { config } from './config.js';
import { sha256 } from './security.js';
import { localDay, utcToLocal } from './time.js';
import { log } from './events.js';
import { PLATFORM } from './publisher.js';
import { learn } from './agents/index.js';

const DAY = 86_400_000;

/** Angka contoh untuk publikasi simulasi: tetap untuk tiap konten dan melandai seiring waktu. */
export function simulated(pub, format, at) {
  const r = (i) => parseInt(sha256(`${pub.id}:${pub.platform}`).slice(i * 4, i * 4 + 4), 16) / 65535;
  const days = Math.max(0, at - pub.published_at) / DAY;
  const peak = (900 + r(0) * 5200) * { image: 0.8, carousel: 1.15, video: 1.9 }[format] * (pub.platform === 'tiktok' ? 1.35 : 1);
  const views = Math.round(peak * (1 - Math.exp(-days / 2.4)));
  const eng = (0.035 + r(1) * 0.04) * { image: 0.9, carousel: 1.3, video: 1.1 }[format];
  return {
    views, reach: pub.platform === 'instagram' ? Math.round(views * 0.78) : null, likes: Math.round(views * eng * 0.78),
    comments: Math.round(views * eng * 0.08), shares: Math.round(views * eng * 0.14), saves: pub.platform === 'instagram' ? Math.round(views * eng * 0.18) : null,
  };
}

export const saveMetric = (pubId, at, m) =>
  db.run('INSERT OR REPLACE INTO metrics VALUES (?, ?, ?, ?, ?, ?, ?, ?)', pubId, at, m.views, m.reach, m.likes, m.comments, m.shares, m.saves);

export async function collectMetrics() {
  const pubs = db.all(`SELECT p.*, posts.format FROM publications p JOIN posts ON posts.id = p.post_id
    WHERE p.status = 'published' AND p.published_at > ?`, Date.now() - 60 * DAY);
  let failed = 0;
  for (const p of pubs) {
    try {
      if (!p.simulated && !config.live) continue;
      const m = p.simulated ? simulated(p, p.format, Date.now()) : p.remote_id || p.publish_id ? await PLATFORM[p.platform].metrics(p) : null;
      if (m) saveMetric(p.id, Date.now(), m);
    } catch (e) {
      failed++;
      console.error(`[analitik] publikasi ${p.id}:`, e.message);
    }
  }
  if (failed) log('Analitik', `gagal mengambil data ${failed} publikasi. Cek koneksi akun.`);
  return { total: pubs.length, failed };
}

const rate = (m) => (m.views ? (m.likes + m.comments + m.shares + (m.saves ?? 0)) / m.views : 0);

export function report(days = 30, platform = null) {
  const since = Date.now() - days * DAY;
  const pubs = db.all(`SELECT p.id, p.platform, p.url, p.simulated, p.published_at, p.post_id, posts.format, posts.plan
    FROM publications p JOIN posts ON posts.id = p.post_id WHERE p.status = 'published' AND (? IS NULL OR p.platform = ?)`, platform, platform);
  const daily = {};
  for (let t = since + DAY; t <= Date.now() + 1000; t += DAY) daily[localDay(t)] = { instagram: 0, tiktok: 0 };
  const posts = [];
  for (const p of pubs) {
    const rows = db.all('SELECT * FROM metrics WHERE publication_id = ? ORDER BY at', p.id);
    if (!rows.length) continue;
    let prev = 0;
    for (const m of rows) {
      const d = daily[localDay(m.at)];
      if (d) d[p.platform] += Math.max(0, m.views - prev);
      prev = Math.max(prev, m.views);
    }
    if (p.published_at < since) continue;
    const m = rows.at(-1);
    const plan = JSON.parse(p.plan);
    posts.push({
      id: p.post_id, title: plan.title, pillar: plan.pillar, format: p.format, platform: p.platform, url: p.url, simulated: Boolean(p.simulated),
      published_at: p.published_at, hour: Number(utcToLocal(p.published_at).slice(11, 13)),
      views: m.views, reach: m.reach, likes: m.likes, comments: m.comments, shares: m.shares, saves: m.saves, engagement_rate: rate(m),
    });
  }
  posts.sort((a, b) => b.views - a.views);
  const sum = (list, k) => list.reduce((s, x) => s + (x[k] ?? 0), 0);
  const total = (list) => {
    const t = { views: sum(list, 'views'), likes: sum(list, 'likes'), comments: sum(list, 'comments'), shares: sum(list, 'shares'), saves: sum(list, 'saves') };
    return { ...t, posts: list.length, engagement_rate: rate(t) };
  };
  const group = (k) => [...new Set(posts.map((p) => p[k]))].map((key) => ({ key, ...total(posts.filter((p) => p[k] === key)) })).sort((a, b) => b.engagement_rate - a.engagement_rate);
  const last = db.get('SELECT * FROM insights ORDER BY id DESC LIMIT 1');
  return {
    days, totals: total(posts), daily: Object.entries(daily).map(([day, v]) => ({ day, ...v })), posts,
    by_format: group('format'), by_pillar: group('pillar'),
    updated_at: db.get('SELECT MAX(at) AS at FROM metrics').at, insight: last && { at: last.created_at, ...JSON.parse(last.content) },
  };
}

export async function makeInsight(actor) {
  const { totals, posts, by_format, by_pillar } = report(90);
  if (!posts.length) throw Object.assign(new Error('Belum ada data performa untuk dianalisis.'), { status: 409 });
  const content = await learn({ brand: getBrand(), stats: { totals, by_format, by_pillar, posts: posts.slice(0, 40) } });
  db.run('INSERT INTO insights (content, created_at) VALUES (?, ?)', JSON.stringify(content), Date.now());
  log(actor, 'membuat rekomendasi campaign berikutnya');
}

export function startAnalytics() {
  const run = () => collectMetrics().catch(console.error);
  run();
  setInterval(run, 3 * 3_600_000);
}
