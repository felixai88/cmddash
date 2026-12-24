import { dir } from './setup.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const { db, getPost, postTasks } = await import('../src/db.js');
const gate = await import('../src/approval.js');
const orch = await import('../src/orchestrator.js');
const { publishPost, publishDue, retryPublish } = await import('../src/publisher.js');
const { saveAccount } = await import('../src/platforms/accounts.js');
const { chunkPlan } = await import('../src/platforms/tiktok.js');
const { localToUtc, utcToLocal } = await import('../src/time.js');

const user = { name: 'Penguji' };
const tiktok = { privacy: 'SELF_ONLY', comment: true, duet: false, stitch: false, yourBrand: true, brandedContent: false };
const idle = async () => {
  while (db.get("SELECT 1 FROM tasks WHERE status IN ('queued','running')")) await new Promise((r) => setTimeout(r, 50));
};
async function makePost(format, platforms = ['instagram', 'tiktok']) {
  const c = orch.createCampaign('Tes', { goal: 'g', product: 'kopi', audience: '', notes: '', platforms, formats: [format], count: 1, start: '2026-12-25', end: '2026-12-26' }, user);
  await idle();
  const { id } = db.get('SELECT id FROM posts WHERE campaign_id = ?', c);
  assert.equal(getPost(id).status, 'review', JSON.stringify(postTasks(id)));
  return id;
}
const approveAll = (id) => ['planner', 'designer', 'creator'].forEach((a) => gate.approveTask(id, a, user));
const lock = (id, scheduledAt = Date.now() - 1) => (approveAll(id), gate.finalize(id, { scheduledAt, tiktok }, user));

/** Tiruan server Instagram & TikTok; mencatat semua panggilan. */
let calls = [];
let override = null;
globalThis.fetch = async (url, init = {}) => {
  url = String(url);
  const body = typeof init.body === 'string' ? JSON.parse(init.body) : init.body;
  calls.push({ url, method: init.method ?? 'GET', body, headers: init.headers });
  const custom = override?.(url);
  if (custom) return custom;
  const ok = (x, status = 200) => new Response(JSON.stringify(x), { status });
  if (url.includes('creator_info')) return ok({ data: { privacy_level_options: ['PUBLIC_TO_EVERYONE', 'SELF_ONLY'], max_video_post_duration_sec: 300, stitch_disabled: true }, error: { code: 'ok' } });
  if (url.includes('/init/')) return ok({ data: { publish_id: 'pub1', upload_url: 'https://upload.test/x' }, error: { code: 'ok' } });
  if (url.startsWith('https://upload.test')) return new Response(null, { status: 201 });
  if (url.includes('status/fetch')) return ok({ data: { status: 'PUBLISH_COMPLETE', publicaly_available_post_id: [] }, error: { code: 'ok' } });
  if (url.includes('media_publish')) return ok({ id: 'ig-post' });
  if (url.includes('status_code')) return ok({ status_code: 'FINISHED' });
  if (url.includes('permalink')) return ok({ permalink: 'https://instagram.com/p/x' });
  if (url.endsWith('/media')) return ok({ id: `c${calls.length}` });
  throw new Error(`panggilan tak terduga: ${url}`);
};
saveAccount('instagram', { id: '1', username: 'ig', access: 'a', expiresIn: 60 * 86400 });
saveAccount('tiktok', { id: '2', username: 'tt', access: 'b', refresh: 'r', expiresIn: 86400 });
const reset = () => ((calls = []), (override = null));

test('tanpa approval lengkap, tidak ada yang terkirim', async () => {
  reset();
  const id = await makePost('image');
  assert.throws(() => gate.finalize(id, { scheduledAt: Date.now(), tiktok }, user), /belum disetujui/);
  gate.approveTask(id, 'planner', user);
  gate.approveTask(id, 'designer', user);
  assert.throws(() => gate.finalize(id, { scheduledAt: Date.now(), tiktok }, user), /creator belum disetujui/);
  await publishPost(id);
  await publishDue();
  assert.equal(calls.length, 0);

  // Status dipaksa langsung di database pun tetap diblokir.
  db.run("UPDATE posts SET status = 'approved', scheduled_at = 0 WHERE id = ?", id);
  await publishDue();
  assert.equal(calls.length, 0);
  assert.equal(getPost(id).status, 'failed');
});

test('konten yang berubah setelah disetujui diblokir', async () => {
  for (const tamper of [
    (id) => db.run("UPDATE posts SET copy = json_set(copy, '$.instagram.caption', 'lain') WHERE id = ?", id),
    (id) => db.run("UPDATE posts SET approval = json_set(approval, '$.tiktok.privacy', 'PUBLIC_TO_EVERYONE') WHERE id = ?", id),
    (id) => fs.appendFileSync(path.join(dir, 'media', getPost(id).media[0].file), 'x'),
  ]) {
    reset();
    const id = await makePost('image');
    lock(id);
    tamper(id);
    await publishPost(id);
    assert.equal(calls.length, 0);
    assert.equal(getPost(id).status, 'failed');
  }
});

test('menyunting caption membatalkan approval Creator saja', async () => {
  const id = await makePost('image');
  approveAll(id);
  orch.editCopy(id, { ...getPost(id).copy, instagram: { caption: 'baru', hashtags: ['#a b'], alt_text: '' } }, user);
  assert.deepEqual(postTasks(id).map((t) => t.status), ['approved', 'approved', 'review']);
  assert.deepEqual(getPost(id).copy.instagram.hashtags, ['ab']);
});

test('revisi Designer mengulang Designer dan Creator, Planner tetap disetujui', async () => {
  const id = await makePost('image');
  approveAll(id);
  const before = getPost(id).media[0].file;
  orch.requestRevision(id, 'designer', 'lebih cerah', user);
  assert.equal(getPost(id).status, 'producing');
  await idle();
  const tasks = postTasks(id);
  assert.deepEqual(tasks.map((t) => [t.status, t.version]), [['approved', 1], ['review', 2], ['review', 2]]);
  assert.notEqual(getPost(id).media[0].file, before);
  assert.equal(fs.existsSync(path.join(dir, 'media', before)), false);
});

test('gambar terbit ke Instagram dan TikTok dengan label AI dan pilihan approver', async () => {
  reset();
  const id = await makePost('image');
  lock(id);
  await publishPost(id);
  assert.equal(getPost(id).status, 'published');
  const ig = calls.find((c) => c.url.endsWith('/1/media')).body;
  assert.match(ig.image_url, /^https:\/\/contoh\.test\/media\/[\w-]+\.jpg$/);
  assert.equal(ig.is_ai_generated, true);
  const tt = calls.find((c) => c.url.includes('content/init')).body;
  assert.equal(tt.post_info.privacy_level, 'SELF_ONLY');
  assert.equal(tt.post_info.brand_organic_toggle, true);
  assert.equal(tt.post_mode, 'DIRECT_POST');
  const n = calls.length;
  await publishPost(id);
  assert.equal(calls.length, n, 'tidak boleh terbit dua kali');
});

test('video dirakit, diunggah ke TikTok, dan terbit sebagai Reels', { timeout: 180_000 }, async () => {
  reset();
  const id = await makePost('video');
  const video = getPost(id).media.find((m) => m.kind === 'video');
  assert.equal(video.seconds, 12);
  lock(id);
  await publishPost(id);
  assert.equal(getPost(id).status, 'published');
  assert.equal(calls.find((c) => c.url.endsWith('/1/media')).body.media_type, 'REELS');
  const init = calls.find((c) => c.url.includes('video/init')).body;
  assert.equal(init.post_info.is_aigc, true);
  assert.equal(init.post_info.disable_stitch, true);
  const put = calls.find((c) => c.method === 'PUT');
  assert.equal(put.body.length, init.source_info.video_size);
  assert.equal(put.headers['content-range'], `bytes 0-${put.body.length - 1}/${put.body.length}`);
});

test('gagal di satu platform tidak mengulang yang sudah terbit', async () => {
  reset();
  const id = await makePost('image');
  lock(id);
  override = (u) => u.includes('content/init') && new Response(JSON.stringify({ error: { code: 'url_ownership_unverified', message: 'verify' } }), { status: 403 });
  await publishPost(id);
  assert.equal(getPost(id).status, 'partial');
  reset();
  retryPublish(id, 'tiktok', 'retry', user);
  while (getPost(id).status !== 'published') await new Promise((r) => setTimeout(r, 50));
  assert.equal(calls.some((c) => c.url.includes('instagram')), false);
});

test('koneksi putus saat publish ditandai “unknown”, bukan diulang otomatis', async () => {
  reset();
  const id = await makePost('image', ['instagram']);
  lock(id);
  override = (u) => {
    if (u.includes('media_publish')) throw new Error('socket hang up');
  };
  await publishPost(id);
  assert.equal(db.get('SELECT status FROM publications WHERE post_id = ?', id).status, 'unknown');
  const n = calls.length;
  await publishDue();
  assert.equal(calls.length, n);
});

test('pembagian chunk TikTok', () => {
  const MB = 1024 * 1024;
  assert.deepEqual(chunkPlan(4 * MB), { chunk: 4 * MB, count: 1, ranges: [[0, 4 * MB - 1]] });
  const p = chunkPlan(100 * MB + 7);
  assert.equal(p.count, 3);
  assert.deepEqual(p.ranges.at(-1), [64 * MB, 100 * MB + 6]);
});

test('jam lokal dan UTC bolak-balik', () => {
  assert.equal(localToUtc('2026-12-24T19:00', 'Asia/Jakarta'), Date.UTC(2026, 11, 24, 12));
  assert.equal(utcToLocal(Date.UTC(2026, 11, 24, 12), 'Asia/Jakarta'), '2026-12-24T19:00');
  assert.ok(Number.isNaN(localToUtc('besok')));
});
