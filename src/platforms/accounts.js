import { db } from '../db.js';
import { decrypt, encrypt } from '../security.js';

export class PlatformError extends Error {
  /** ambiguous = permintaan sudah terkirim tetapi hasilnya tidak diketahui; jangan diulang otomatis. */
  constructor(message, { ambiguous = false } = {}) {
    super(message);
    this.ambiguous = ambiguous;
  }
}

export async function call(url, init = {}, label = 'API', ambiguousOnDrop = false) {
  let res;
  let body;
  try {
    res = await fetch(url, { ...init, signal: AbortSignal.timeout(60_000) });
    body = await res.json().catch(() => ({}));
  } catch (e) {
    throw new PlatformError(`${label}: koneksi terputus (${e.message})`, { ambiguous: ambiguousOnDrop });
  }
  const err = body?.error;
  const code = typeof err === 'object' ? err?.code : err;
  if (!res.ok || (err && code !== 'ok')) {
    const text = (typeof err === 'object' ? err.message || err.code : body.error_description || err) || body.error_message || `HTTP ${res.status}`;
    throw new PlatformError(`${label}: ${text}${code && code !== text ? ` (${code})` : ''}`, { ambiguous: ambiguousOnDrop && res.status >= 500 });
  }
  return body;
}

export const form = (data) => ({ method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(data) });
export const json = (token, data) => ({
  method: 'POST',
  headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json; charset=UTF-8' },
  body: JSON.stringify(data ?? {}),
});

export function saveAccount(platform, { id, username, access, refresh, expiresIn }) {
  db.run('INSERT OR REPLACE INTO accounts VALUES (?, ?, ?, ?, ?, ?, ?)',
    platform, String(id), username, encrypt(access), refresh ? encrypt(refresh) : null, Date.now() + expiresIn * 1000, Date.now());
}

export function readAccount(platform) {
  const a = db.get('SELECT * FROM accounts WHERE platform = ?', platform);
  return a && { ...a, access: decrypt(a.access), refresh: a.refresh && decrypt(a.refresh) };
}

export function updateTokens(platform, { access, refresh, expiresIn }) {
  db.run('UPDATE accounts SET access = ?, refresh = COALESCE(?, refresh), expires_at = ? WHERE platform = ?',
    encrypt(access), refresh ? encrypt(refresh) : null, Date.now() + expiresIn * 1000, platform);
}

export const wait = (ms) => new Promise((r) => setTimeout(r, ms));
