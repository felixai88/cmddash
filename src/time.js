import { config } from './config.js';

/** Selisih zona waktu terhadap UTC (ms) pada satu saat tertentu. */
function offsetAt(ms, tz) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric',
      hour: 'numeric', minute: 'numeric', second: 'numeric',
    }).formatToParts(ms).map((x) => [x.type, x.value]),
  );
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(ms / 1000) * 1000;
}

/** "2026-12-24T19:00" di zona waktu tim -> epoch ms. NaN bila formatnya salah. */
export function localToUtc(text, tz = config.timezone) {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(text || '');
  if (!m) return NaN;
  const guess = Date.UTC(m[1], m[2] - 1, m[3], m[4], m[5]);
  const first = guess - offsetAt(guess, tz);
  return guess - offsetAt(first, tz);
}

/** epoch ms -> "2026-12-24T19:00" di zona waktu tim. */
export const utcToLocal = (ms, tz = config.timezone) => new Date(ms + offsetAt(ms, tz)).toISOString().slice(0, 16);
export const localDay = (ms, tz = config.timezone) => utcToLocal(ms, tz).slice(0, 10);
