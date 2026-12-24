/**
 * Gerbang approval. Satu-satunya jalan menuju publish.
 *
 * Setiap tugas (planner, designer, creator) disetujui sendiri-sendiri, dan persetujuan
 * terikat pada sidik jari (hash) isi yang dilihat approver. Kalau isi berubah setelah
 * disetujui, sidik jarinya tidak cocok dan publish ditolak.
 */
import fs from 'node:fs';
import path from 'node:path';
import { mediaDir, AGENTS } from './config.js';
import { db, getPost, postTasks } from './db.js';
import { sha256 } from './security.js';
import { log } from './events.js';

export class GateError extends Error {
  constructor(message, status = 409) {
    super(message);
    this.status = status;
  }
}

const fileHash = (file) => {
  try {
    return sha256(fs.readFileSync(path.join(mediaDir, path.basename(file))));
  } catch {
    throw new GateError('File media tidak ditemukan. Minta Designer membuat ulang.');
  }
};

/** Sidik jari hasil kerja satu agent, dihitung dari isi sebenarnya termasuk byte file media. */
export function outputHash(post, agent) {
  const mediaBy = (kind) => post.media.filter((m) => m.kind === kind).map((m) => fileHash(m.file));
  const parts = {
    planner: () => [post.plan, post.format, post.platforms],
    designer: () => [post.design, mediaBy('image')],
    creator: () => [post.copy, mediaBy('video')],
  }[agent]();
  return sha256(JSON.stringify(parts));
}

const finalHash = (post, options) => sha256(JSON.stringify([AGENTS.map((a) => outputHash(post, a)), options]));

export function approveTask(postId, agent, user) {
  const post = getPost(postId);
  if (post?.status !== 'review') throw new GateError('Konten ini tidak sedang menunggu approval.');
  const task = postTasks(postId).find((t) => t.agent === agent);
  if (task?.status !== 'review') throw new GateError('Tugas ini belum siap disetujui.');
  db.run(
    "UPDATE tasks SET status = 'approved', approved_by = ?, approved_at = ?, approved_hash = ?, updated_at = ? WHERE id = ?",
    user.name, Date.now(), outputHash(post, agent), Date.now(), task.id,
  );
  log(user.name, `menyetujui hasil ${agent} untuk “${post.plan.title}”`, postId);
}

export function unapprove(postId, agents) {
  for (const agent of agents) {
    db.run(
      "UPDATE tasks SET status = 'review', approved_by = NULL, approved_at = NULL, approved_hash = NULL, updated_at = ? WHERE post_id = ? AND agent = ? AND status = 'approved'",
      Date.now(), postId, agent,
    );
  }
}

/** Kunci konten dan masukkan ke jadwal publish. Gagal bila ada satu saja tugas yang belum disetujui. */
export function finalize(postId, { scheduledAt, tiktok }, user) {
  const post = getPost(postId);
  if (post?.status !== 'review') throw new GateError('Konten ini tidak sedang menunggu approval.');
  assertTasksApproved(post);
  const options = { scheduledAt, tiktok: tiktok ?? null };
  const approval = { by: user.name, at: Date.now(), ...options, hash: finalHash(post, options) };
  db.run("UPDATE posts SET status = 'approved', approval = ?, scheduled_at = ?, updated_at = ? WHERE id = ?",
    JSON.stringify(approval), scheduledAt, Date.now(), postId);
  log(user.name, `mengunci “${post.plan.title}” untuk dipublikasikan`, postId);
}

export function withdraw(postId, user) {
  const r = db.run("UPDATE posts SET status = 'review', approval = NULL, updated_at = ? WHERE id = ? AND status = 'approved'", Date.now(), postId);
  if (!r.changes) throw new GateError('Hanya konten terjadwal yang bisa ditarik kembali.');
  unapprove(postId, AGENTS);
  log(user.name, 'menarik konten dari jadwal; approval diulang dari awal', postId);
}

function assertTasksApproved(post) {
  const tasks = postTasks(post.id);
  for (const agent of AGENTS) {
    const t = tasks.find((x) => x.agent === agent);
    if (t?.status !== 'approved') throw new GateError(`Tugas ${agent} belum disetujui.`);
    if (t.approved_hash !== outputHash(post, agent)) throw new GateError(`Hasil ${agent} berubah setelah disetujui. Perlu approval ulang.`);
  }
}

/** Dipanggil publisher tepat sebelum mengirim apa pun ke media sosial. */
export function assertPublishable(post) {
  const a = post.approval;
  if (!a) throw new GateError('Belum ada approval.');
  assertTasksApproved(post);
  if (a.hash !== finalHash(post, { scheduledAt: a.scheduledAt, tiktok: a.tiktok })) {
    throw new GateError('Konten berubah setelah dikunci. Perlu approval ulang.');
  }
  return a.hash;
}
