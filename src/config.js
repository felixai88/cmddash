import path from 'node:path';

const env = process.env;
const root = path.resolve(import.meta.dirname, '..');

export const config = {
  root,
  port: Number(env.PORT || 3000),
  baseUrl: (env.PUBLIC_BASE_URL || `http://localhost:${env.PORT || 3000}`).replace(/\/+$/, ''),
  dataDir: path.resolve(root, env.DATA_DIR || './data'),
  secret: env.APP_SECRET || '',
  live: env.PUBLISH_MODE === 'live',
  timezone: env.TIMEZONE || 'Asia/Jakarta',
  concurrency: Math.max(1, Number(env.AGENT_CONCURRENCY || 2)),
  openai: {
    key: env.OPENAI_API_KEY || '',
    textModel: env.OPENAI_TEXT_MODEL || 'gpt-6.1-terra',
    imageModel: env.OPENAI_IMAGE_MODEL || 'gpt-image-2.6-flare',
    imageQuality: env.OPENAI_IMAGE_QUALITY || 'medium',
  },
  instagram: { id: env.INSTAGRAM_APP_ID || '', secret: env.INSTAGRAM_APP_SECRET || '' },
  tiktok: { id: env.TIKTOK_CLIENT_KEY || '', secret: env.TIKTOK_CLIENT_SECRET || '' },
};

export const mediaDir = path.join(config.dataDir, 'media');
export const PLATFORMS = ['instagram', 'tiktok'];
export const FORMATS = ['image', 'carousel', 'video'];
export const AGENTS = ['planner', 'designer', 'creator'];
