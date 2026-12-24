/** Tiga agent + agent analitik. Tanpa OPENAI_API_KEY, semuanya memakai template di demo.js. */
import { aiReady, askJson, S } from './llm.js';
import * as demo from './demo.js';
import { FORMATS } from '../config.js';

const rules = (brand) => `Kamu bekerja di tim marketing untuk brand di bawah ini. Tulis dalam Bahasa Indonesia yang natural.
Brand: ${JSON.stringify(brand)}
Aturan: jangan mengarang klaim, harga, promo, testimoni, atau angka yang tidak ada di brief. Hindari hal di kolom "avoid". Kalau ada catatan revisi dari reviewer, catatan itu prioritas utama.`;

const planFields = {
  title: S.str, pillar: S.str, objective: S.str, hook: S.str, key_message: S.str, cta: S.str, rationale: S.str,
};

export async function planCampaign({ brand, campaign, learning }) {
  if (!aiReady()) return demo.planCampaign({ brand, campaign, learning });
  const b = campaign.brief;
  return askJson({
    name: 'content_plan',
    instructions: `${rules(brand)}
Peranmu: Content Planner. Susun strategi singkat dan kalender konten berisi tepat ${b.count} konten.
- local_time memakai format YYYY-MM-DDTHH:mm, antara ${b.start} dan ${b.end}, sebar merata, pilih jam yang cocok untuk audiens.
- format hanya dari daftar yang diminta. title maksimal 60 karakter.
- hook adalah kalimat pembuka yang menghentikan scroll. rationale menjelaskan alasan ide ini dalam satu kalimat.
- Terapkan pelajaran dari performa sebelumnya bila ada.`,
    input: { brief: { name: campaign.name, ...b }, pelajaran_sebelumnya: learning ?? 'belum ada' },
    schema: S.obj({
      strategy: S.obj({ big_idea: S.str, summary: S.str, pillars: S.list(S.str) }),
      posts: S.list(S.obj({ ...planFields, format: S.oneOf(FORMATS), local_time: S.str })),
    }),
  });
}

export async function replan({ brand, campaign, post, note }) {
  if (!aiReady()) return demo.replan({ post, note });
  return askJson({
    name: 'revised_plan',
    instructions: `${rules(brand)}\nPeranmu: Content Planner. Perbaiki satu rencana konten sesuai catatan reviewer. Format konten tetap ${post.format}.`,
    input: { brief: campaign.brief, strategi: campaign.strategy, rencana_saat_ini: post.plan, catatan_reviewer: note },
    schema: S.obj(planFields),
  });
}

export async function design({ brand, campaign, post, note }) {
  if (!aiReady()) return demo.design({ brand, post, note });
  const n = { image: 'tepat 1 slide', carousel: '3 sampai 6 slide', video: '4 sampai 6 scene' }[post.format];
  const out = await askJson({
    name: 'visual_design',
    instructions: `${rules(brand)}
Peranmu: Designer. Tentukan arah visual dan isi tiap slide (${n}).
- headline maksimal 48 karakter, sub maksimal 90 karakter (boleh kosong). Teks ini dicetak di atas gambar oleh sistem.
- image_prompt ditulis dalam Bahasa Inggris: subjek, suasana, cahaya, komposisi, dan sisakan ruang tenang di area teks. Gambar TIDAK boleh memuat tulisan, logo, atau orang terkenal.
- text_position adalah letak teks pada gambar.`,
    input: { strategi: campaign.strategy, rencana: post.plan, format: post.format, desain_sebelumnya: post.design, catatan_reviewer: note ?? null },
    schema: S.obj({
      concept: S.str,
      text_position: S.oneOf(['top', 'bottom']),
      slides: S.list(S.obj({ headline: S.str, sub: S.str, image_prompt: S.str })),
    }),
  });
  out.slides = out.slides.slice(0, post.format === 'image' ? 1 : 6);
  if (!out.slides.length || (post.format === 'carousel' && out.slides.length < 2)) throw new Error('Designer mengembalikan slide yang kurang.');
  return out;
}

export async function write({ brand, campaign, post, note }) {
  const out = aiReady()
    ? await askJson({
        name: 'content_copy',
        instructions: `${rules(brand)}
Peranmu: Content Creator. Tulis caption yang siap tayang.
- instagram.caption: baris pertama kuat, paragraf pendek, tutup dengan CTA. Tanpa hashtag di dalam caption.
- tiktok.title maksimal 80 karakter. tiktok.description 1-2 kalimat, gaya lebih santai.
- hashtags: 3 sampai 5 per platform, tanpa tanda #.
- alt_text menjelaskan gambar untuk pembaca layar.
- scene_seconds: durasi tiap scene (2-5 detik), jumlahnya sama dengan jumlah slide. Untuk selain video, isi array kosong.`,
        input: { strategi: campaign.strategy, rencana: post.plan, format: post.format, visual: post.design, copy_sebelumnya: post.copy, catatan_reviewer: note ?? null },
        schema: S.obj({
          instagram: S.obj({ caption: S.str, hashtags: S.list(S.str), alt_text: S.str }),
          tiktok: S.obj({ title: S.str, description: S.str, hashtags: S.list(S.str) }),
          scene_seconds: S.list(S.int),
        }),
      })
    : demo.write({ brand, post, note });
  return cleanCopy(out, post);
}

const tags = (list) => [...new Set((list ?? []).map((t) => String(t).replace(/[^\p{L}\p{N}_]/gu, '')).filter(Boolean))].slice(0, 5);
const cut = (s, n) => String(s ?? '').trim().slice(0, n);

/** Batas panjang dari dokumentasi Instagram dan TikTok, berlaku juga untuk suntingan manual. */
export function cleanCopy(copy, post) {
  const n = post.format === 'video' ? post.design?.slides.length ?? 0 : 0;
  return {
    instagram: { caption: cut(copy.instagram?.caption, 2000), hashtags: tags(copy.instagram?.hashtags), alt_text: cut(copy.instagram?.alt_text, 900) },
    tiktok: { title: cut(copy.tiktok?.title, 90), description: cut(copy.tiktok?.description, 1900), hashtags: tags(copy.tiktok?.hashtags) },
    scene_seconds: Array.from({ length: n }, (_, i) => Math.min(6, Math.max(2, Number(copy.scene_seconds?.[i]) || 3))),
  };
}

const withTags = (text, list) => [text, list.map((t) => `#${t}`).join(' ')].filter(Boolean).join('\n\n');
export const instagramCaption = (copy) => withTags(copy.instagram.caption, copy.instagram.hashtags);
export const tiktokText = (copy) => withTags(copy.tiktok.description || copy.tiktok.title, copy.tiktok.hashtags);

export async function learn({ brand, stats }) {
  if (!aiReady()) return demo.learn({ stats });
  return askJson({
    name: 'campaign_learning',
    instructions: `${rules(brand)}
Peranmu: analis performa. Baca data dan tarik pelajaran yang didukung angka.
- Setiap evidence harus menyebut angka dari data. Kalau datanya sedikit, katakan terus terang di summary.
- next_campaign adalah usulan brief campaign berikutnya; count antara 3 dan 12.`,
    input: stats,
    schema: S.obj({
      summary: S.str,
      learnings: S.list(S.obj({ title: S.str, evidence: S.str })),
      next_campaign: S.obj({ name: S.str, goal: S.str, audience: S.str, notes: S.str, count: S.int, formats: S.list(S.oneOf(FORMATS)) }),
    }),
  });
}
