import OpenAI from 'openai';
import { config } from '../config.js';

export const aiReady = () => Boolean(config.openai.key);
let client;
const openai = () => (client ??= new OpenAI({ apiKey: config.openai.key, maxRetries: 3, timeout: 180_000 }));

const str = { type: 'string' };
export const S = {
  str,
  int: { type: 'integer' },
  oneOf: (values) => ({ type: 'string', enum: values }),
  list: (items) => ({ type: 'array', items }),
  obj: (properties) => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false }),
};

/** Panggil model dan terima JSON yang pasti sesuai skema. */
export async function askJson({ name, instructions, input, schema }) {
  const res = await openai().responses.create({
    model: config.openai.textModel,
    instructions,
    input: typeof input === 'string' ? input : JSON.stringify(input, null, 1),
    text: { format: { type: 'json_schema', name, strict: true, schema } },
    store: false,
  });
  const refusal = res.output.flatMap((o) => o.content ?? []).find((c) => c.type === 'refusal');
  if (refusal) throw new Error(`AI menolak permintaan: ${refusal.refusal}`);
  if (res.status !== 'completed') throw new Error(`Jawaban AI terpotong (${res.incomplete_details?.reason ?? res.status})`);
  return JSON.parse(res.output_text);
}

export async function drawImage(prompt, portrait) {
  const res = await openai().images.generate({
    model: config.openai.imageModel,
    prompt,
    size: portrait ? '1008x1792' : '1024x1280',
    quality: config.openai.imageQuality,
    output_format: 'jpeg',
    n: 1,
  });
  return Buffer.from(res.data[0].b64_json, 'base64');
}
