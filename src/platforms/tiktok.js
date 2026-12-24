/** TikTok Login Kit + Content Posting API (Direct Post) + Display API untuk metrik. */
import fs from 'node:fs';
import path from 'node:path';
import { config, mediaDir } from '../config.js';
import { db } from '../db.js';
import { call, form, json, PlatformError, readAccount, saveAccount, updateTokens, wait } from './accounts.js';
import { tiktokText } from '../agents/index.js';

const API = 'https://open.tiktokapis.com/v2';
const SCOPES = ['user.info.basic', 'video.publish', 'video.list'];
const MB = 1024 * 1024;
const redirect = () => `${config.baseUrl}/oauth/tiktok/callback`;

export const authUrl = (state) =>
  `https://www.tiktok.com/v2/auth/authorize/?${new URLSearchParams({
    client_key: config.tiktok.id, scope: SCOPES.join(','), response_type: 'code', redirect_uri: redirect(), state,
  })}`;

const token = (data) => call(`${API}/oauth/token/`, form({ client_key: config.tiktok.id, client_secret: config.tiktok.secret, ...data }), 'TikTok login');

export async function connect(code) {
  const t = await token({ code, grant_type: 'authorization_code', redirect_uri: redirect() });
  const { data } = await call(`${API}/post/publish/creator_info/query/`, json(t.access_token), 'TikTok profil');
  saveAccount('tiktok', { id: t.open_id, username: data.creator_username, access: t.access_token, refresh: t.refresh_token, expiresIn: t.expires_in });
}

let refreshing;
async function session() {
  const a = readAccount('tiktok');
  if (!a) throw new PlatformError('Akun TikTok belum terhubung.');
  if (a.expires_at - Date.now() > 5 * 60_000) return a;
  // Refresh token TikTok berputar: dua refresh bersamaan akan saling membatalkan.
  refreshing ??= token({ grant_type: 'refresh_token', refresh_token: a.refresh })
    .then((t) => updateTokens('tiktok', { access: t.access_token, refresh: t.refresh_token, expiresIn: t.expires_in }))
    .finally(() => (refreshing = null));
  await refreshing;
  return readAccount('tiktok');
}
export const keepAlive = session;

const post = async (endpoint, body, ambiguous) => call(`${API}${endpoint}`, json((await session()).access, body), 'TikTok', ambiguous);

export async function creatorInfo() {
  if (!config.live) {
    return { creator_username: 'akun_simulasi', privacy_level_options: ['PUBLIC_TO_EVERYONE', 'MUTUAL_FOLLOW_FRIENDS', 'SELF_ONLY'], comment_disabled: false, duet_disabled: false, stitch_disabled: false, max_video_post_duration_sec: 600 };
  }
  return (await post('/post/publish/creator_info/query/')).data;
}

/** Pembagian chunk sesuai Media Transfer Guide: 5–64 MB per chunk, sisa byte digabung ke chunk terakhir. */
export function chunkPlan(size) {
  const chunk = size <= 64 * MB ? size : 32 * MB;
  const count = Math.max(1, Math.floor(size / chunk));
  return {
    chunk, count,
    ranges: Array.from({ length: count }, (_, i) => [i * chunk, i === count - 1 ? size - 1 : (i + 1) * chunk - 1]),
  };
}

export async function publish(item, onStarted) {
  const o = item.approval.tiktok;
  const info = await creatorInfo();
  if (!info.privacy_level_options.includes(o.privacy)) throw new PlatformError('Pilihan privasi TikTok sudah tidak tersedia untuk akun ini. Tarik konten dan setujui ulang.');
  const common = {
    privacy_level: o.privacy,
    disable_comment: info.comment_disabled || !o.comment,
    brand_content_toggle: o.brandedContent,
    brand_organic_toggle: o.yourBrand,
  };

  let publishId;
  if (item.format === 'video') {
    const video = item.media.find((m) => m.kind === 'video');
    if (video.seconds > info.max_video_post_duration_sec) throw new PlatformError(`Video terlalu panjang untuk akun ini (maks. ${info.max_video_post_duration_sec} detik).`);
    const buf = fs.readFileSync(path.join(mediaDir, video.file));
    const plan = chunkPlan(buf.length);
    const { data } = await post('/post/publish/video/init/', {
      post_info: {
        ...common, title: tiktokText(item.copy), is_aigc: true,
        disable_duet: info.duet_disabled || !o.duet, disable_stitch: info.stitch_disabled || !o.stitch,
      },
      source_info: { source: 'FILE_UPLOAD', video_size: buf.length, chunk_size: plan.chunk, total_chunk_count: plan.count },
    });
    publishId = data.publish_id;
    onStarted(publishId);
    for (const [from, to] of plan.ranges) {
      const res = await fetch(data.upload_url, {
        method: 'PUT', body: buf.subarray(from, to + 1), signal: AbortSignal.timeout(300_000),
        headers: { 'content-type': 'video/mp4', 'content-range': `bytes ${from}-${to}/${buf.length}` },
      }).catch((e) => {
        throw new PlatformError(`Unggah ke TikTok terputus: ${e.message}`, { ambiguous: true });
      });
      if (!res.ok) throw new PlatformError(`TikTok menolak unggahan (HTTP ${res.status}).`);
    }
  } else {
    const { data } = await post('/post/publish/content/init/', {
      media_type: 'PHOTO', post_mode: 'DIRECT_POST',
      post_info: { ...common, title: item.copy.tiktok.title, description: tiktokText(item.copy), auto_add_music: true },
      source_info: {
        source: 'PULL_FROM_URL', photo_cover_index: 0,
        photo_images: item.media.filter((m) => m.kind === 'image').map((m) => `${config.baseUrl}/media/${m.file}`),
      },
    }, true);
    publishId = data.publish_id;
    onStarted(publishId);
  }

  for (let i = 0; i < 60; i++) {
    await wait(i < 5 ? 3000 : 10_000);
    const s = await status(publishId).catch(() => null);
    if (s?.status === 'PUBLISH_COMPLETE') return { remoteId: s.postId };
    if (s?.status === 'FAILED') throw new PlatformError(`TikTok gagal memproses: ${s.reason}`);
  }
  throw new PlatformError('TikTok masih memproses konten ini. Cek akun TikTok sebelum mencoba lagi.', { ambiguous: true });
}

async function status(publishId) {
  const res = await call(`${API}/post/publish/status/fetch/`, json((await session()).access, { publish_id: publishId }), 'TikTok status');
  return { status: res.data.status, reason: res.data.fail_reason, postId: res.data.publicaly_available_post_id?.[0]?.toString() };
}

export async function metrics(pub) {
  let id = pub.remote_id;
  if (!id) {
    // ID publik baru tersedia setelah moderasi TikTok selesai; konten privat tidak pernah mendapatkannya.
    id = (await status(pub.publish_id)).postId;
    if (!id) return null;
    db.run('UPDATE publications SET remote_id = ? WHERE id = ?', id, pub.id);
  }
  const { data } = await post('/video/query/?fields=id,share_url,view_count,like_count,comment_count,share_count', { filters: { video_ids: [id] } });
  const v = data.videos?.[0];
  if (!v) return null;
  if (!pub.url && v.share_url) db.run('UPDATE publications SET url = ? WHERE id = ?', v.share_url, pub.id);
  return { views: v.view_count ?? 0, reach: null, likes: v.like_count ?? 0, comments: v.comment_count ?? 0, shares: v.share_count ?? 0, saves: null };
}
