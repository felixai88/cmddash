/** Orchestrator: antrean tugas di SQLite, dikerjakan berurutan planner → designer → creator. */
import { config, AGENTS } from './config.js';
import { db, getBrand, getPost, getSetting } from './db.js';
import { log, changed } from './events.js';
import { localToUtc } from './time.js';
import { GateError, unapprove } from './approval.js';
import * as agents from './agents/index.js';
import { dropFiles, renderImages, renderVideo } from './media.js';

const NAMES = { planner: 'Planner', designer: 'Designer', creator: 'Creator' };
const getCampaign = (id) => {
  const c = db.get('SELECT * FROM campaigns WHERE id = ?', id);
  return { ...c, brief: JSON.parse(c.brief), strategy: c.strategy ? JSON.parse(c.strategy) : null };
};
const insertTask = (campaignId, postId, agent, status) =>
  db.run('INSERT INTO tasks (campaign_id, post_id, agent, status, updated_at) VALUES (?, ?, ?, ?, ?)', campaignId, postId, agent, status, Date.now());

export function createCampaign(name, brief, user) {
  const id = db.tx(() => {
    const r = db.run('INSERT INTO campaigns (name, brief, created_by, created_at) VALUES (?, ?, ?, ?)', name, JSON.stringify(brief), user.name, Date.now());
    insertTask(Number(r.lastInsertRowid), null, 'planner', 'queued');
    return Number(r.lastInsertRowid);
  });
  log(user.name, `membuat brief “${name}”`);
  kick();
  return id;
}

async function runCampaignPlan(task) {
  const campaign = getCampaign(task.campaign_id);
  const { brief } = campaign;
  const learning = db.get('SELECT content FROM insights ORDER BY id DESC LIMIT 1');
  const plan = await agents.planCampaign({ brand: getBrand(), campaign, learning: learning && JSON.parse(learning.content) });
  const first = localToUtc(`${brief.start}T00:00`);
  const last = localToUtc(`${brief.end}T23:59`);
  const posts = plan.posts.slice(0, brief.count).map(({ format, local_time, ...rest }) => {
    const at = localToUtc(local_time);
    return {
      plan: rest,
      format: brief.formats.includes(format) ? format : brief.formats[0],
      at: Number.isFinite(at) ? Math.min(last, Math.max(first, at)) : localToUtc(`${brief.start}T19:00`),
    };
  });
  if (!posts.length) throw new Error('Planner tidak menghasilkan konten.');
  db.tx(() => {
    db.run('UPDATE campaigns SET strategy = ? WHERE id = ?', JSON.stringify(plan.strategy), campaign.id);
    for (const p of posts) {
      const now = Date.now();
      const r = db.run(
        "INSERT INTO posts (campaign_id, format, platforms, scheduled_at, status, plan, created_at, updated_at) VALUES (?, ?, ?, ?, 'producing', ?, ?, ?)",
        campaign.id, p.format, JSON.stringify(brief.platforms), p.at, JSON.stringify(p.plan), now, now,
      );
      const id = Number(r.lastInsertRowid);
      insertTask(campaign.id, id, 'planner', 'review');
      insertTask(campaign.id, id, 'designer', 'queued');
      insertTask(campaign.id, id, 'creator', 'queued');
    }
    db.run("UPDATE tasks SET status = 'done', updated_at = ? WHERE id = ?", Date.now(), task.id);
  });
  log('Planner', `menyusun ${posts.length} konten untuk “${campaign.name}”`);
}

const save = (id, col, value) => db.run(`UPDATE posts SET ${col} = ?, updated_at = ? WHERE id = ?`, JSON.stringify(value), Date.now(), id);

const RUN = {
  async planner(ctx) {
    save(ctx.post.id, 'plan', await agents.replan(ctx));
  },
  async designer(ctx) {
    const { post, brand } = ctx;
    const design = await agents.design(ctx);
    const media = await renderImages({ post, design, brand });
    dropFiles(post.media);
    save(post.id, 'design', design);
    save(post.id, 'media', media);
  },
  async creator(ctx) {
    const { post, brand } = ctx;
    const copy = await agents.write(ctx);
    if (post.format === 'video') {
      const video = await renderVideo({ post, seconds: copy.scene_seconds, brand });
      dropFiles(post.media.filter((m) => m.kind === 'video'));
      save(post.id, 'media', [...post.media.filter((m) => m.kind === 'image'), video]);
    }
    save(post.id, 'copy', copy);
  },
};

async function runTask(task) {
  try {
    if (!task.post_id) await runCampaignPlan(task);
    else {
      const post = getPost(task.post_id);
      await RUN[task.agent]({ brand: getBrand(), campaign: getCampaign(task.campaign_id), post, note: task.note });
      db.run("UPDATE tasks SET status = 'review', error = NULL, updated_at = ? WHERE id = ?", Date.now(), task.id);
      const pending = db.get("SELECT 1 FROM tasks WHERE post_id = ? AND status NOT IN ('review','approved')", post.id);
      if (!pending) db.run("UPDATE posts SET status = 'review', updated_at = ? WHERE id = ? AND status = 'producing'", Date.now(), post.id);
      log(NAMES[task.agent], `menyelesaikan “${post.plan.title}”`, post.id);
    }
  } catch (e) {
    console.error(`[agent] tugas ${task.id} gagal:`, e);
    db.run("UPDATE tasks SET status = 'failed', error = ?, updated_at = ? WHERE id = ?", String(e.message).slice(0, 500), Date.now(), task.id);
    log(NAMES[task.agent], 'gagal mengerjakan tugas. Buka kontennya untuk mencoba lagi.', task.post_id);
  }
}

let running = 0;
const nextTask = () =>
  db.get(`SELECT * FROM tasks t WHERE status = 'queued' AND NOT EXISTS (
    SELECT 1 FROM tasks u WHERE u.post_id = t.post_id AND u.id < t.id AND u.status NOT IN ('review','approved')
  ) ORDER BY id LIMIT 1`);

export function kick() {
  while (running < config.concurrency && !getSetting('paused', false)) {
    const task = nextTask();
    if (!task) return;
    db.run("UPDATE tasks SET status = 'running', updated_at = ? WHERE id = ?", Date.now(), task.id);
    running++;
    changed();
    runTask(task).finally(() => {
      running--;
      kick();
    });
  }
}

/** Revisi: agent yang diminta mengulang, lalu semua agent setelahnya ikut menyesuaikan. */
export function requestRevision(postId, agent, note, user) {
  const post = getPost(postId);
  if (post?.status !== 'review') throw new GateError('Konten ini tidak sedang menunggu approval.');
  const from = AGENTS.indexOf(agent);
  db.tx(() => {
    AGENTS.slice(from).forEach((a, i) => {
      db.run(
        "UPDATE tasks SET status = 'queued', version = version + 1, note = ?, error = NULL, approved_by = NULL, approved_at = NULL, approved_hash = NULL, updated_at = ? WHERE post_id = ? AND agent = ?",
        i === 0 ? note : `Sesuaikan dengan perubahan ${NAMES[agent]}. Catatan reviewer: ${note}`, Date.now(), postId, a,
      );
    });
    db.run("UPDATE posts SET status = 'producing', updated_at = ? WHERE id = ?", Date.now(), postId);
  });
  log(user.name, `meminta revisi ke ${NAMES[agent]}: “${note}”`, postId);
  kick();
}

export function retryTask(id, user) {
  const r = db.run("UPDATE tasks SET status = 'queued', error = NULL, updated_at = ? WHERE id = ? AND status = 'failed'", Date.now(), id);
  if (!r.changes) throw new GateError('Tugas ini tidak sedang gagal.');
  log(user.name, 'menjalankan ulang tugas yang gagal');
  kick();
}

export function editCopy(postId, input, user) {
  const post = getPost(postId);
  if (post?.status !== 'review') throw new GateError('Caption hanya bisa diubah saat menunggu approval.');
  save(postId, 'copy', agents.cleanCopy({ ...input, scene_seconds: post.copy.scene_seconds }, post));
  unapprove(postId, ['creator']);
  log(user.name, `menyunting caption “${post.plan.title}”`, postId);
}

export function startOrchestrator() {
  db.run("UPDATE tasks SET status = 'queued' WHERE status = 'running'");
  kick();
}
