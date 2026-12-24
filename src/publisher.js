import { config } from './config.js';
import { db, getPost } from './db.js';
import { assertPublishable, GateError } from './approval.js';
import { log } from './events.js';
import * as instagram from './platforms/instagram.js';
import * as tiktok from './platforms/tiktok.js';

export const PLATFORM = { instagram, tiktok };
const LABEL = { instagram: 'Instagram', tiktok: 'TikTok' };

async function send(post, platform) {
  // Diperiksa ulang untuk setiap platform, tepat sebelum pengiriman.
  const hash = assertPublishable(getPost(post.id));
  const prev = db.get('SELECT * FROM publications WHERE post_id = ? AND platform = ?', post.id, platform);
  if (prev && prev.status !== 'failed') return;
  db.run('DELETE FROM publications WHERE post_id = ? AND platform = ?', post.id, platform);
  const id = Number(db.run(
    "INSERT INTO publications (post_id, platform, status, simulated, approval_hash, started_at) VALUES (?, ?, 'publishing', ?, ?, ?)",
    post.id, platform, config.live ? 0 : 1, hash, Date.now(),
  ).lastInsertRowid);
  try {
    const out = config.live
      ? await PLATFORM[platform].publish(post, (pid) => db.run('UPDATE publications SET publish_id = ? WHERE id = ?', pid, id))
      : { remoteId: `simulasi-${id}` };
    db.run("UPDATE publications SET status = 'published', remote_id = ?, url = ?, published_at = ? WHERE id = ?",
      out.remoteId ?? null, out.url ?? null, Date.now(), id);
    log('Publisher', `${config.live ? 'menerbitkan' : 'menyimulasikan publish'} “${post.plan.title}” ke ${LABEL[platform]}`, post.id);
  } catch (e) {
    console.error(`[publish] ${platform} post ${post.id}:`, e.message);
    db.run('UPDATE publications SET status = ?, error = ? WHERE id = ?', e.ambiguous ? 'unknown' : 'failed', String(e.message).slice(0, 500), id);
    log('Publisher', `gagal menerbitkan “${post.plan.title}” ke ${LABEL[platform]}`, post.id);
  }
}

function settle(postId) {
  const post = getPost(postId);
  const pubs = db.all('SELECT status FROM publications WHERE post_id = ?', postId);
  const ok = pubs.filter((p) => p.status === 'published').length;
  const status = ok === post.platforms.length ? 'published' : ok ? 'partial' : 'failed';
  db.run('UPDATE posts SET status = ?, updated_at = ? WHERE id = ?', status, Date.now(), postId);
}

export async function publishPost(id) {
  const claimed = db.run("UPDATE posts SET status = 'publishing', updated_at = ? WHERE id = ? AND status = 'approved'", Date.now(), id);
  if (!claimed.changes) return;
  const post = getPost(id);
  try {
    for (const p of post.platforms) await send(post, p);
    settle(id);
  } catch (e) {
    if (!(e instanceof GateError)) throw e;
    if (db.get('SELECT 1 FROM publications WHERE post_id = ?', id)) settle(id);
    else db.run("UPDATE posts SET status = 'failed', updated_at = ? WHERE id = ?", Date.now(), id);
    log('Gerbang approval', `memblokir publish: ${e.message}`, id);
  }
}

/** Coba lagi platform yang gagal. Status "unknown" harus dikonfirmasi manusia dulu agar tidak terbit ganda. */
export function retryPublish(id, platform, action, user) {
  const pub = db.get('SELECT * FROM publications WHERE post_id = ? AND platform = ?', id, platform);
  const post = getPost(id);
  if (!pub || !['failed', 'unknown'].includes(pub.status) || !['partial', 'failed'].includes(post.status)) throw new GateError('Tidak ada publish yang perlu diulang.');
  if (action === 'mark') {
    db.run("UPDATE publications SET status = 'published', error = NULL, published_at = ? WHERE id = ?", Date.now(), pub.id);
    settle(id);
    log(user.name, `menandai konten sudah terbit di ${LABEL[platform]}`, id);
    return;
  }
  assertPublishable(post);
  db.run("UPDATE publications SET status = 'failed' WHERE id = ?", pub.id);
  db.run("UPDATE posts SET status = 'approved' WHERE id = ?", id);
  log(user.name, `mencoba ulang publish ke ${LABEL[platform]}`, id);
  void publishPost(id).catch(console.error);
}

let busy = false;
export async function publishDue() {
  if (busy) return;
  busy = true;
  try {
    for (const { id } of db.all("SELECT id FROM posts WHERE status = 'approved' AND scheduled_at <= ? ORDER BY scheduled_at", Date.now())) await publishPost(id);
  } finally {
    busy = false;
  }
}

export function startPublisher() {
  // Server mati di tengah publish: hasilnya tidak diketahui, jadi minta manusia mengecek.
  const stuck = db.all("SELECT id FROM posts WHERE status = 'publishing'");
  db.run("UPDATE publications SET status = 'unknown', error = 'Server berhenti saat publish. Cek akun sebelum mencoba lagi.' WHERE status = 'publishing'");
  for (const { id } of stuck) {
    if (db.get('SELECT 1 FROM publications WHERE post_id = ?', id)) settle(id);
    else db.run("UPDATE posts SET status = 'approved' WHERE id = ?", id);
  }
  setInterval(() => publishDue().catch(console.error), 15_000);
  setInterval(() => {
    for (const p of config.live ? db.all('SELECT platform FROM accounts') : []) PLATFORM[p.platform].keepAlive().catch((e) => console.error('[token]', e.message));
  }, 12 * 3_600_000);
  publishDue().catch(console.error);
}
