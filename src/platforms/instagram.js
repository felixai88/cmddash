/** Instagram API with Instagram Login (akun Business/Creator). */
import { config } from '../config.js';
import { call, form, json, PlatformError, readAccount, saveAccount, updateTokens, wait } from './accounts.js';
import { instagramCaption } from '../agents/index.js';

const GRAPH = 'https://graph.instagram.com';
const API = `${GRAPH}/v27.0`;
const SCOPES = ['instagram_business_basic', 'instagram_business_content_publish', 'instagram_business_manage_insights'];
const redirect = () => `${config.baseUrl}/oauth/instagram/callback`;

export const authUrl = (state) =>
  `https://www.instagram.com/oauth/authorize?${new URLSearchParams({
    client_id: config.instagram.id, redirect_uri: redirect(), response_type: 'code', scope: SCOPES.join(','), state,
  })}`;

export async function connect(code) {
  const raw = await call('https://api.instagram.com/oauth/access_token', form({
    client_id: config.instagram.id, client_secret: config.instagram.secret, grant_type: 'authorization_code', redirect_uri: redirect(), code,
  }), 'Instagram login');
  const short = raw.data?.[0] ?? raw;
  const long = await call(`${GRAPH}/access_token?${new URLSearchParams({
    grant_type: 'ig_exchange_token', client_secret: config.instagram.secret, access_token: short.access_token,
  })}`, {}, 'Instagram token');
  const me = await call(`${API}/me?${new URLSearchParams({ fields: 'user_id,username', access_token: long.access_token })}`, {}, 'Instagram profil');
  saveAccount('instagram', { id: me.user_id, username: me.username, access: long.access_token, expiresIn: long.expires_in });
}

/** Token berlaku 60 hari dan diperpanjang saat sisa umurnya kurang dari 20 hari. */
async function session() {
  const a = readAccount('instagram');
  if (!a) throw new PlatformError('Akun Instagram belum terhubung.');
  if (a.expires_at < Date.now()) throw new PlatformError('Login Instagram kedaluwarsa. Hubungkan ulang akunnya.');
  if (a.expires_at - Date.now() < 20 * 86_400_000) {
    const r = await call(`${GRAPH}/refresh_access_token?${new URLSearchParams({ grant_type: 'ig_refresh_token', access_token: a.access })}`, {}, 'Instagram token');
    updateTokens('instagram', { access: r.access_token, expiresIn: r.expires_in });
    a.access = r.access_token;
  }
  return a;
}
export const keepAlive = session;

const get = (a, path, params) => call(`${API}/${path}?${new URLSearchParams(params)}`, { headers: { authorization: `Bearer ${a.access}` } }, 'Instagram');

async function ready(a, id) {
  for (let i = 0; i < 60; i++) {
    const s = await get(a, id, { fields: 'status_code,status' });
    if (s.status_code === 'FINISHED') return;
    if (s.status_code === 'ERROR' || s.status_code === 'EXPIRED') throw new PlatformError(`Instagram menolak media: ${s.status ?? s.status_code}`);
    await wait(i < 5 ? 3000 : 10_000);
  }
  throw new PlatformError('Instagram terlalu lama memproses media. Coba publish ulang.');
}

export async function publish(post) {
  const a = await session();
  const url = (m) => `${config.baseUrl}/media/${m.file}`;
  const images = post.media.filter((m) => m.kind === 'image');
  const create = async (data) => (await call(`${API}/${a.account_id}/media`, json(a.access, data), 'Instagram')).id;
  const common = { caption: instagramCaption(post.copy), is_ai_generated: true };

  let container;
  if (post.format === 'video') {
    const video = post.media.find((m) => m.kind === 'video');
    container = await create({ media_type: 'REELS', video_url: url(video), share_to_feed: true, ...common });
  } else if (post.format === 'carousel') {
    const children = [];
    for (const m of images) {
      const id = await create({ image_url: url(m), is_carousel_item: true });
      await ready(a, id);
      children.push(id);
    }
    container = await create({ media_type: 'CAROUSEL', children, ...common });
  } else {
    container = await create({ image_url: url(images[0]), alt_text: post.copy.instagram.alt_text, ...common });
  }
  await ready(a, container);
  const { id } = await call(`${API}/${a.account_id}/media_publish`, json(a.access, { creation_id: container }), 'Instagram publish', true);
  const link = await get(a, id, { fields: 'permalink' }).catch(() => ({}));
  return { remoteId: id, url: link.permalink };
}

export async function metrics(pub) {
  const a = await session();
  const r = await get(a, `${pub.remote_id}/insights`, { metric: 'views,reach,likes,comments,shares,saved' });
  const v = Object.fromEntries(r.data.map((m) => [m.name, m.values?.[0]?.value ?? m.total_value?.value ?? 0]));
  return { views: v.views ?? 0, reach: v.reach ?? null, likes: v.likes ?? 0, comments: v.comments ?? 0, shares: v.shares ?? 0, saves: v.saved ?? null };
}
