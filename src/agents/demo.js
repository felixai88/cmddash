/** Pengganti AI ketika OPENAI_API_KEY kosong. Hasilnya template, cukup untuk mencoba alur kerja. */
const LABEL = { image: 'gambar', carousel: 'carousel', video: 'video' };

const ANGLES = [
  { pillar: 'Edukasi', title: (p) => `3 hal yang sering keliru soal ${p}`, hook: (p) => `Masih salah paham soal ${p}?`, time: '12:10',
    slides: (p) => [['3 hal yang sering keliru', `Seputar ${p}`], ['Terburu-buru memilih', 'Kenali kebutuhanmu dulu'], ['Hanya melihat harga', 'Cek kualitas dan prosesnya'], ['Tidak bertanya', 'Tim kami siap bantu di DM']] },
  { pillar: 'Di balik layar', title: (p) => `Di balik proses ${p}`, hook: () => 'Ini yang tidak terlihat dari luar', time: '19:05',
    slides: (p) => [['Di balik layar', `Begini ${p} disiapkan`], ['Dimulai dari bahan', 'Dipilih satu per satu'], ['Dikerjakan teliti', 'Tidak ada langkah dilewati'], ['Sampai ke tanganmu', 'Siap dinikmati']] },
  { pillar: 'Produk', title: (p) => `Kenalan dengan ${p}`, hook: (p) => `Cari ${p} yang pas buatmu?`, time: '17:30',
    slides: (p) => [[`Kenalan dengan ${p}`, 'Cocok untuk harimu'], ['Dibuat untuk dipakai', 'Bukan sekadar dipajang'], ['Mudah dipesan', 'Tinggal kirim DM'], ['Mau coba?', 'Ketuk profil kami']] },
  { pillar: 'Komunitas', title: () => 'Ceritakan versimu', hook: () => 'Kami ingin dengar ceritamu', time: '20:15',
    slides: () => [['Ceritakan versimu', 'Tulis di kolom komentar'], ['Kapan pertama kali?', 'Semua punya awal'], ['Apa yang paling berkesan?', 'Yang kecil juga boleh'], ['Kami baca semuanya', 'Sampai ketemu di komentar']] },
];

const day = 86_400_000;
const cap = (s) => s[0].toUpperCase() + s.slice(1);

export function planCampaign({ campaign, learning }) {
  const { product, count, start, end, formats, goal, audience } = campaign.brief;
  const from = Date.parse(`${start}T00:00:00Z`);
  const span = Math.max(0, Math.round((Date.parse(`${end}T00:00:00Z`) - from) / day));
  return {
    strategy: {
      big_idea: `${cap(product)}, dekat dengan keseharian`,
      summary: `Bangun kedekatan dengan ${audience || 'audiens'} lewat konten ringan, lalu arahkan ke tujuan: ${goal}.${learning ? ' Rencana ini memakai pelajaran dari campaign sebelumnya.' : ''}`,
      pillars: [...new Set(ANGLES.slice(0, count).map((a) => a.pillar))],
    },
    posts: Array.from({ length: count }, (_, i) => {
      const a = ANGLES[i % ANGLES.length];
      const d = new Date(from + Math.round((span * i) / Math.max(1, count - 1)) * day).toISOString().slice(0, 10);
      return {
        title: a.title(product).slice(0, 60), pillar: a.pillar, objective: goal, hook: a.hook(product),
        key_message: `${cap(product)} dibuat dengan perhatian pada detail.`, cta: 'Kirim DM untuk info lebih lanjut',
        rationale: `Pilar ${a.pillar.toLowerCase()} dalam format ${LABEL[formats[i % formats.length]]} membuka percakapan sebelum menawarkan produk.`,
        format: formats[i % formats.length], local_time: `${d}T${a.time}`,
      };
    }),
  };
}

export const replan = ({ post, note }) => ({ ...post.plan, rationale: `Disesuaikan dengan catatan: ${note}` });

export function design({ post }) {
  const angle = ANGLES.find((a) => a.pillar === post.plan.pillar) ?? ANGLES[2];
  const subject = /soal (.+)$|proses (.+)$|dengan (.+)$/.exec(post.plan.title)?.slice(1).find(Boolean) ?? 'produk kami';
  const all = angle.slides(subject);
  return {
    concept: `Bidang warna brand yang tegas dengan satu pesan per slide. Nada visual mengikuti pilar ${angle.pillar.toLowerCase()}.`,
    text_position: 'bottom',
    slides: (post.format === 'image' ? [[post.plan.hook, all[0][1]]] : all).map(([headline, sub]) => ({ headline, sub, image_prompt: '' })),
  };
}

export function write({ brand, post }) {
  const p = post.plan;
  const base = (brand.hashtags || brand.name).split(/[\s,#]+/).filter(Boolean);
  return {
    instagram: {
      caption: `${p.hook}\n\n${p.key_message} Simpan postingan ini supaya mudah dicari lagi, dan bagikan ke teman yang butuh.\n\n${p.cta}.`,
      hashtags: [...base, p.pillar],
      alt_text: `Desain ${LABEL[post.format]} dengan warna brand dan tulisan “${post.design.slides[0].headline}”.`,
    },
    tiktok: { title: p.title, description: `${p.hook} ${p.cta}.`, hashtags: [...base, 'fyp'] },
    scene_seconds: post.design.slides.map(() => 3),
  };
}

export function learn({ stats }) {
  const top = (list) => [...list].sort((a, b) => b.engagement_rate - a.engagement_rate)[0];
  const f = top(stats.by_format);
  const p = top(stats.by_pillar);
  const t = stats.posts[0];
  const pct = (n) => `${(n * 100).toFixed(1).replace('.', ',')}%`;
  const label = LABEL[f.key][0].toUpperCase() + LABEL[f.key].slice(1);
  return {
    summary: `Dari ${stats.posts.length} publikasi, format ${LABEL[f.key]} dan pilar ${p.key.toLowerCase()} mendapat interaksi terbaik.`,
    learnings: [
      { title: `${label} paling mengundang interaksi`, evidence: `Rata-rata engagement ${pct(f.engagement_rate)} dari ${f.posts} publikasi.` },
      { title: `Pilar ${p.key} layak ditambah`, evidence: `Engagement ${pct(p.engagement_rate)}, tertinggi di antara semua pilar.` },
      { title: 'Konten dengan jangkauan terluas', evidence: `“${t.title}” mencapai ${t.views.toLocaleString('id-ID')} tayangan.` },
    ],
    next_campaign: {
      name: `Lanjutan pilar ${p.key}`, goal: 'Menaikkan interaksi dan DM masuk', audience: '', count: 6, formats: [f.key],
      notes: `Perbanyak ${LABEL[f.key]} dengan pilar ${p.key}. Jadikan “${t.title}” sebagai acuan gaya.`,
    },
  };
}
