import './setup.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createCanvas } from '@napi-rs/canvas';

/** Server OpenAI tiruan: memeriksa bentuk permintaan dan membalas sesuai skema. */
const seen = [];
const answers = {
  content_plan: { strategy: { big_idea: 'i', summary: 's', pillars: ['p'] }, posts: [
    { title: 'Judul', pillar: 'p', objective: 'o', hook: 'h', key_message: 'k', cta: 'c', rationale: 'r', format: 'video', local_time: '2027-05-01T09:00' }] },
  visual_design: { concept: 'c', text_position: 'top', slides: [1, 2].map((n) => ({ headline: `Slide ${n}`, sub: '', image_prompt: 'coffee' })) },
  content_copy: { instagram: { caption: 'x'.repeat(3000), hashtags: ['#a', 'b', 'c', 'd', 'e', 'f'], alt_text: 'alt' }, tiktok: { title: 't', description: 'd', hashtags: ['x'] }, scene_seconds: [] },
};
const jpeg = createCanvas(64, 80).toBuffer('image/jpeg').toString('base64');
let refuse = false;
const server = http.createServer((req, res) => {
  let raw = '';
  req.on('data', (d) => (raw += d)).on('end', () => {
    const body = JSON.parse(raw);
    seen.push({ url: req.url, body });
    res.setHeader('content-type', 'application/json');
    if (req.url.endsWith('/images/generations')) return res.end(JSON.stringify({ created: 1, data: [{ b64_json: jpeg }] }));
    const content = refuse ? { type: 'refusal', refusal: 'tidak bisa' } : { type: 'output_text', annotations: [], text: JSON.stringify(answers[body.text.format.name]) };
    res.end(JSON.stringify({ id: 'r', object: 'response', status: 'completed', output: [{ type: 'message', role: 'assistant', content: [content] }] }));
  });
});
await new Promise((r) => server.listen(0, r));
Object.assign(process.env, { OPENAI_API_KEY: 'uji', OPENAI_BASE_URL: `http://127.0.0.1:${server.address().port}/v1` });
test.after(() => server.close());

const { db, getPost, postTasks } = await import('../src/db.js');
const orch = await import('../src/orchestrator.js');
const idle = async () => {
  while (db.get("SELECT 1 FROM tasks WHERE status IN ('queued','running')")) await new Promise((r) => setTimeout(r, 30));
};
const brief = { goal: 'g', product: 'kopi', audience: '', notes: '', platforms: ['instagram'], formats: ['carousel'], count: 1, start: '2026-12-25', end: '2026-12-26' };

test('ketiga agent memakai AI, dan jawaban AI dibatasi oleh brief', async () => {
  orch.createCampaign('AI', brief, { name: 'u' });
  await idle();
  const p = getPost(1);
  assert.equal(p.status, 'review', JSON.stringify(postTasks(1)));
  assert.equal(p.format, 'carousel', 'format di luar brief diganti');
  assert.ok(p.scheduled_at <= Date.UTC(2026, 11, 26, 17), 'jadwal di luar periode ditarik masuk');
  assert.equal(p.media.length, 2);
  assert.equal(p.copy.instagram.caption.length, 2000);
  assert.deepEqual(p.copy.instagram.hashtags, ['a', 'b', 'c', 'd', 'e']);
  const text = seen.find((x) => x.url.endsWith('/responses')).body;
  assert.equal(text.model, 'gpt-6.1-terra');
  assert.equal(text.text.format.strict, true);
  const img = seen.find((x) => x.url.endsWith('/images/generations')).body;
  assert.equal(img.model, 'gpt-image-2.6-flare');
  assert.equal(img.output_format, 'jpeg');
  assert.match(img.size, /^\d+x\d+$/);
  for (const n of img.size.split('x')) assert.equal(n % 16, 0);
});

test('penolakan AI membuat tugas gagal dan bisa diulang', async () => {
  refuse = true;
  const id = orch.createCampaign('Tolak', brief, { name: 'u' });
  await idle();
  const t = db.get('SELECT * FROM tasks WHERE campaign_id = ?', id);
  assert.equal(t.status, 'failed');
  assert.match(t.error, /menolak/);
  refuse = false;
  orch.retryTask(t.id, { name: 'u' });
  await idle();
  assert.equal(db.get('SELECT status FROM tasks WHERE id = ?', t.id).status, 'done');
});
