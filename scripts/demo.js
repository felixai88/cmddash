/** Workspace contoh: semua data fiktif, tanpa AI berbayar dan tanpa mengirim apa pun ke media sosial. */
import fs from 'node:fs';
import path from 'node:path';

const dir = path.resolve(import.meta.dirname, '../data-demo');
fs.rmSync(dir, { recursive: true, force: true });
const port = process.env.PORT || '3000';
Object.assign(process.env, {
  DATA_DIR: dir, APP_SECRET: 'demo'.repeat(10), PUBLISH_MODE: 'simulate', OPENAI_API_KEY: '', PORT: port, PUBLIC_BASE_URL: `http://localhost:${port}`,
});

const { db, setSetting } = await import('../src/db.js');
const { hashPassword } = await import('../src/security.js');
const { localDay } = await import('../src/time.js');
const gate = await import('../src/approval.js');
const orch = await import('../src/orchestrator.js');
const { publishPost } = await import('../src/publisher.js');
const { simulated, saveMetric } = await import('../src/analytics.js');
const { AGENTS } = await import('../src/config.js');

const DAY = 86_400_000;
const user = { name: 'Admin Demo' };
db.run("INSERT INTO users (name, email, pass, role, created_at) VALUES (?, 'demo@mycmd.local', ?, 'admin', ?)", user.name, await hashPassword('demo-mycmd-2026'), Date.now());
setSetting('brand', {
  name: 'Kopi Senja', about: 'Kedai kopi fiktif untuk contoh.', tone: 'Hangat, santai, tidak menggurui', audience: 'Pekerja kota 22–35 tahun',
  avoid: 'Klaim kesehatan', hashtags: 'kopisenja ngopidulu', colors: ['#2B2140', '#D9572B', '#F6C26B'],
});

const idle = async () => {
  while (db.get("SELECT 1 FROM tasks WHERE status IN ('queued','running')")) await new Promise((r) => setTimeout(r, 200));
};
const brief = (from, to, count, extra) => ({
  goal: 'Menambah pesanan lewat DM', audience: 'Pekerja kota 22–35 tahun', notes: '', platforms: ['instagram', 'tiktok'],
  formats: ['image', 'carousel', 'video'], start: localDay(Date.now() + from * DAY), end: localDay(Date.now() + to * DAY), count, ...extra,
});
const tiktok = { privacy: 'PUBLIC_TO_EVERYONE', comment: true, duet: false, stitch: false, yourBrand: true, brandedContent: false };
const lock = (id, at) => {
  for (const a of AGENTS) gate.approveTask(id, a, user);
  gate.finalize(id, { scheduledAt: at, tiktok }, user);
};

console.log('Menyiapkan data contoh (sekitar satu menit)…');
const past = orch.createCampaign('Peluncuran Es Kopi Aren', brief(-24, -3, 7, { product: 'es kopi aren' }), user);
await idle();
for (const p of db.all('SELECT id, format, scheduled_at FROM posts WHERE campaign_id = ?', past)) {
  lock(p.id, p.scheduled_at);
  await publishPost(p.id);
  db.run('UPDATE publications SET published_at = ? WHERE post_id = ?', p.scheduled_at, p.id);
  for (const pub of db.all('SELECT * FROM publications WHERE post_id = ?', p.id)) {
    for (let t = p.scheduled_at + DAY / 2; t < Date.now(); t += DAY) saveMetric(pub.id, t, simulated(pub, p.format, t));
  }
}
const next = orch.createCampaign('Ngopi Akhir Tahun', brief(1, 12, 6, { product: 'biji kopi rumahan', formats: ['video', 'carousel', 'image'] }), user);
await idle();
const rows = db.all('SELECT id, scheduled_at FROM posts WHERE campaign_id = ? ORDER BY id', next);
lock(rows[1].id, rows[1].scheduled_at);
lock(rows[2].id, rows[2].scheduled_at);
gate.approveTask(rows[0].id, 'planner', user);

await import('../src/server.js');
console.log('Masuk dengan  demo@mycmd.local  /  demo-mycmd-2026');
