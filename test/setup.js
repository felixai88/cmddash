import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mycmd-'));
Object.assign(process.env, {
  DATA_DIR: dir, APP_SECRET: 'x'.repeat(40), OPENAI_API_KEY: '', PUBLISH_MODE: 'live', PUBLIC_BASE_URL: 'https://contoh.test',
  INSTAGRAM_APP_ID: 'ig', INSTAGRAM_APP_SECRET: 's', TIKTOK_CLIENT_KEY: 'tt', TIKTOK_CLIENT_SECRET: 's',
});
process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));
