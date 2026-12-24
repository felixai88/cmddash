/** Merakit gambar (canvas) dan video (ffmpeg). Teks dicetak oleh sistem supaya ejaan selalu benar. */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createCanvas, GlobalFonts, loadImage } from '@napi-rs/canvas';
import ffmpegPath from 'ffmpeg-static';
import { config, mediaDir } from './config.js';
import { db } from './db.js';
import { randomToken, sha256 } from './security.js';
import { aiReady, drawImage } from './agents/llm.js';

for (const w of [500, 800]) GlobalFonts.registerFromPath(path.join(config.root, `public/fonts/pjs-${w}.woff2`), `PJS${w}`);

export const sizeOf = (format) => (format === 'video' ? [1080, 1920] : [1080, 1350]);

function saveFile(buf, ext, postId, info) {
  const file = `${randomToken(18)}.${ext}`;
  fs.writeFileSync(path.join(mediaDir, file), buf);
  db.run('INSERT INTO media_files VALUES (?, ?, ?)', file, postId, sha256(buf));
  return { file, ...info };
}

export function dropFiles(items) {
  for (const m of items) {
    for (const f of [m.file, m.base].filter(Boolean)) {
      fs.rmSync(path.join(mediaDir, path.basename(f)), { force: true });
      db.run('DELETE FROM media_files WHERE file = ?', f);
    }
  }
}

function lines(ctx, text, max) {
  const out = [];
  let cur = '';
  for (const word of text.split(/\s+/)) {
    const next = cur ? `${cur} ${word}` : word;
    if (cur && ctx.measureText(next).width > max) {
      out.push(cur);
      cur = word;
    } else cur = next;
  }
  return cur ? [...out, cur] : out;
}

/** Latar tanpa AI: komposisi bidang dari warna brand. */
function drawDemo(ctx, w, h, [ink, main, accent], i) {
  ctx.fillStyle = main;
  ctx.fillRect(0, 0, w, h);
  const cx = w * [0.72, 0.3, 0.6, 0.38][i % 4];
  const cy = h * [0.34, 0.3, 0.26, 0.36][i % 4];
  const r = w * 0.5;
  const disc = (x, y, rad, color, a = 1) => {
    ctx.globalAlpha = a;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(x, y, rad, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;
  };
  disc(cx, cy, r, ink, 0.22);
  disc(cx, cy, r * 0.72, accent);
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, r * 0.72, 0, Math.PI * 2);
  ctx.clip();
  ctx.fillStyle = ink;
  ctx.translate(cx, cy);
  ctx.rotate([0.5, -0.6, 1.2, 0.1][i % 4]);
  ctx.fillRect(-r, r * 0.08, r * 2, r);
  ctx.restore();
  disc(cx - r * 0.95, cy + r * 0.55, r * 0.16, '#ffffff', 0.92);
}

function drawText(ctx, w, h, { slide, brand, position, index, total, safe }) {
  const pad = 84;
  const top = position === 'top';
  const grad = ctx.createLinearGradient(0, top ? h * 0.62 : h * 0.38, 0, top ? 0 : h);
  const ink = brand.colors[0];
  grad.addColorStop(0, `${ink}00`);
  grad.addColorStop(0.55, `${ink}d9`);
  grad.addColorStop(1, `${ink}f5`);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  let size = 104;
  let head;
  do {
    size -= 6;
    ctx.font = `${size}px PJS800`;
    head = lines(ctx, slide.headline, w - pad * 2);
  } while (size > 54 && (head.length > 3 || head.some((l) => ctx.measureText(l).width > w - pad * 2)));
  ctx.font = '40px PJS500';
  const sub = slide.sub ? lines(ctx, slide.sub, w - pad * 2) : [];
  const blockH = head.length * size * 1.08 + (sub.length ? 28 + sub.length * 54 : 0);
  let y = top ? safe.top + 110 : h - safe.bottom - blockH;

  ctx.textBaseline = 'top';
  ctx.fillStyle = '#ffffff';
  ctx.font = `${size}px PJS800`;
  for (const l of head) {
    ctx.fillText(l, pad, y);
    y += size * 1.08;
  }
  y += 28;
  ctx.font = '40px PJS500';
  ctx.globalAlpha = 0.88;
  for (const l of sub) {
    ctx.fillText(l, pad, y);
    y += 54;
  }
  ctx.globalAlpha = 1;
  ctx.font = '32px PJS800';
  const tagY = safe.top;
  const name = brand.name.slice(0, 32);
  const tw = ctx.measureText(name).width;
  ctx.fillStyle = `${ink}e6`;
  ctx.beginPath();
  ctx.roundRect(pad - 24, tagY - 16, tw + 48, 68, 34);
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.fillText(name, pad, tagY);
  if (total > 1) {
    const n = `${index + 1}/${total}`;
    ctx.font = '32px PJS500';
    ctx.fillText(n, w - pad - ctx.measureText(n).width, tagY);
  }
}

const cover = (ctx, img, w, h) => {
  const s = Math.max(w / img.width, h / img.height);
  ctx.drawImage(img, (w - img.width * s) / 2, (h - img.height * s) / 2, img.width * s, img.height * s);
};

/** Hasilkan gambar jadi. Untuk video, latar polos ikut disimpan (base) agar bisa digerakkan. */
export async function renderImages({ post, design, brand }) {
  const [w, h] = sizeOf(post.format);
  const video = post.format === 'video';
  const safe = video ? { top: 210, bottom: 430 } : { top: 84, bottom: 96 };
  const out = [];
  try {
    for (const [i, slide] of design.slides.entries()) {
      const canvas = createCanvas(w, h);
      const ctx = canvas.getContext('2d');
      if (aiReady()) cover(ctx, await loadImage(await drawImage(`${slide.image_prompt}\nNo text, letters, logos or watermarks.`, video)), w, h);
      else drawDemo(ctx, w, h, brand.colors, i + post.id);
      const base = video ? saveFile(canvas.toBuffer('image/jpeg', 92), 'jpg', post.id).file : undefined;
      drawText(ctx, w, h, { slide, brand, position: design.text_position, index: i, total: video ? 1 : design.slides.length, safe });
      out.push({ ...saveFile(canvas.toBuffer('image/jpeg', 90), 'jpg', post.id, { kind: 'image', w, h }), ...(base && { base }) });
    }
  } catch (e) {
    dropFiles(out);
    throw e;
  }
  return out;
}

function ffmpeg(args) {
  const bin = ffmpegPath && fs.existsSync(ffmpegPath) ? ffmpegPath : 'ffmpeg';
  return new Promise((ok, no) => {
    const p = spawn(bin, ['-hide_banner', '-loglevel', 'error', '-y', ...args], { stdio: ['ignore', 'ignore', 'pipe'] });
    let err = '';
    p.stderr.on('data', (d) => (err = (err + d).slice(-2000)));
    p.on('error', (e) => no(new Error(`ffmpeg tidak bisa dijalankan: ${e.message}`)));
    p.on('close', (code) => (code ? no(new Error(`ffmpeg gagal: ${err}`)) : ok()));
  });
}

function pickMusic() {
  const dir = path.join(config.dataDir, 'musik');
  const all = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => /\.(mp3|m4a|wav)$/i.test(f)) : [];
  return all.length ? path.join(dir, all[Math.floor(Math.random() * all.length)]) : null;
}

/** Video vertikal 1080x1920, 30 fps, H.264: tiap scene bergerak pelan, teks masuk, lalu transisi. */
export async function renderVideo({ post, seconds, brand }) {
  const FPS = 30;
  const FADE = 0.4;
  const scenes = post.media.filter((m) => m.kind === 'image');
  const [w, h] = sizeOf('video');
  const tmp = fs.mkdtempSync(path.join(config.dataDir, 'video-'));
  try {
    const inputs = [];
    const filters = [];
    for (const [i, s] of scenes.entries()) {
      const canvas = createCanvas(w, h);
      drawText(canvas.getContext('2d'), w, h, {
        slide: post.design.slides[i], brand, position: post.design.text_position, index: i, total: 1, safe: { top: 210, bottom: 430 },
      });
      const overlay = path.join(tmp, `t${i}.png`);
      fs.writeFileSync(overlay, canvas.toBuffer('image/png'));
      const len = seconds[i] + (i < scenes.length - 1 ? FADE : 0);
      const frames = Math.round(len * FPS);
      inputs.push('-i', path.join(mediaDir, s.base), '-loop', '1', '-framerate', String(FPS), '-t', String(len), '-i', overlay);
      const z = i % 2 ? `1.14-0.14*on/${frames}` : `1+0.14*on/${frames}`;
      filters.push(
        `[${i * 2}:v]scale=2160:3840,zoompan=z='${z}':x='(iw-iw/zoom)/2':y='(ih-ih/zoom)/2':d=${frames}:s=${w}x${h}:fps=${FPS}[b${i}]`,
        `[${i * 2 + 1}:v]format=rgba,fade=t=in:st=${i ? FADE : 0}:d=0.45:alpha=1[t${i}]`,
        `[b${i}][t${i}]overlay=shortest=1,setsar=1,format=yuv420p[v${i}]`,
      );
    }
    let last = 'v0';
    let at = 0;
    for (let i = 1; i < scenes.length; i++) {
      at += seconds[i - 1];
      filters.push(`[${last}][v${i}]xfade=transition=${i % 2 ? 'smoothup' : 'fade'}:duration=${FADE}:offset=${at.toFixed(2)}[x${i}]`);
      last = `x${i}`;
    }
    const total = seconds.reduce((a, b) => a + b, 0);
    const music = pickMusic();
    const audio = music ? ['-stream_loop', '-1', '-i', music] : ['-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=stereo'];
    const out = path.join(tmp, 'out.mp4');
    await ffmpeg([
      ...inputs, ...audio, '-filter_complex', filters.join(';'), '-map', `[${last}]`, '-map', `${scenes.length * 2}:a`,
      '-t', String(total), '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '21', '-pix_fmt', 'yuv420p', '-r', String(FPS),
      '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart', out,
    ]);
    return saveFile(fs.readFileSync(out), 'mp4', post.id, { kind: 'video', w, h, seconds: total });
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}
