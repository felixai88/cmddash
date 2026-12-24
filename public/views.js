import { html, icon, dateTime, clock, dayKey, localInput, dateText, ago, num, compact, pct, statusTag, AGENT, PLATFORM, FORMAT, STATUS, ROLE } from './lib.js';

const thumb = (p) => {
  const m = p.media.find((x) => x.kind === 'image');
  return m ? html`<img class="thumb" src="/media/${m.file}" alt="" loading="lazy">` : html`<span class="thumb">${icon(p.format === 'video' ? 'videof' : p.format)}</span>`;
};
const meta = (p) => `${FORMAT[p.format]} · ${p.platforms.map((x) => PLATFORM[x]).join(' & ')} · ${dateTime(p.scheduled_at)}`;
const postLink = (p) => (p.status === 'review' ? `#/approval/${p.id}` : `#/konten/${p.id}`);
const item = (p) => html`<a class="item" href="${postLink(p)}">${thumb(p)}<div><h3>${p.plan.title}</h3><p>${meta(p)}</p></div>${statusTag(p.status)}</a>`;
const canApprove = (s) => s.user.role !== 'member';
const arrow = html`<div class="arrow">${icon('down', 's')}</div>`;

// ── Ringkasan ───────────────────────────────────────────
export function home(s) {
  const by = (st) => s.tasks.filter((t) => t.status === st);
  const running = by('running');
  const waiting = s.posts.filter((p) => p.status === 'review');
  const agent = (id, role) => {
    const now = running.filter((t) => t.agent === id);
    const queued = by('queued').filter((t) => t.agent === id).length;
    const failed = by('failed').find((t) => t.agent === id);
    return html`<section class="node plain agent ${id}">
      <div class="top">${icon(id, 'lead')}<h2>${AGENT[id]}</h2>${now.length ? icon('loader', 's spin') : ''}</div>
      <p class="mute small">${role}</p>
      <p class="now">${failed
        ? html`<a href="${failed.post_id ? `#/konten/${failed.post_id}` : '#/campaign'}">Ada tugas gagal, buka untuk mengulang</a>`
        : now.length ? `Mengerjakan “${now[0].title ?? now[0].campaign}”` : queued ? 'Menunggu giliran' : 'Siap menerima tugas'}</p>
      <p class="mute small num">${queued} antre · ${s.done[id] ?? 0} selesai</p>
    </section>`;
  };
  const channel = (a) => {
    const next = s.posts.find((p) => p.status === 'approved' && p.platforms.includes(a.platform));
    const sent = s.posts.filter((p) => p.publications.some((x) => x.platform === a.platform && x.status === 'published')).length;
    return html`<section class="node plain agent">
      <div class="top">${icon(a.platform)}<h2>${PLATFORM[a.platform]}</h2></div>
      <p class="mute small">${!s.mode.live ? 'Mode simulasi' : a.connected ? `@${a.username}` : html`<a href="#/koneksi">Belum terhubung</a>`}</p>
      <p class="now">${next ? html`Berikutnya ${dateTime(next.scheduled_at)}: <a href="#/konten/${next.id}">${next.plan.title}</a>` : 'Belum ada konten terjadwal'}</p>
      <p class="mute small num">${sent} konten terbit</p>
    </section>`;
  };
  const a = s.analytics;
  return html`
  <div class="head"><div><h1>Ringkasan</h1><p>Posisi semua konten ${s.brand.name}, dari brief sampai hasil.</p></div>
    <a class="btn main" href="#/campaign/baru">${icon('plus', 's')}Buat brief</a></div>
  <div class="home">
    <div class="flow">
      <section class="node blue"><div class="row">${icon('cpu')}<div><h2>AI Orchestrator</h2>
        <p class="mute small">${s.paused ? 'Dijeda. Tugas baru tidak akan dikerjakan.' : running.length || by('queued').length ? `${running.length} tugas berjalan, ${by('queued').length} antre` : 'Semua tugas selesai'} · ${s.mode.ai ? s.mode.textModel : 'template contoh, tanpa AI'}</p></div>
        ${s.user.role === 'admin' ? html`<button class="btn sm" data-act="pause" data-paused="${s.paused ? '' : '1'}">${icon(s.paused ? 'play' : 'pause', 's')}${s.paused ? 'Jalankan' : 'Jeda'}</button>` : ''}</div></section>
      <div class="trio">${agent('planner', 'Strategi & kalender')}${agent('designer', 'Visual & desain')}${agent('creator', 'Video & copywriting')}</div>
      ${arrow}
      <section class="node cream"><div class="row"><span class="big">${waiting.length}</span><div><h2>Gerbang approval</h2>
        <p class="mute small">${waiting.length ? 'konten menunggu keputusan tim. Tidak ada yang terbit sebelum disetujui.' : 'Tidak ada yang menunggu. Konten baru akan muncul di sini.'}</p></div>
        ${waiting.length ? html`<a class="btn main" href="#/approval">Tinjau</a>` : icon('approval')}</div></section>
      ${arrow}
      <div class="duo">${s.accounts.map(channel)}</div>
      ${arrow}
      <section class="node mint"><div class="row">${icon('chart')}<div><h2>Analitik & pembelajaran AI</h2>
        <p class="mute small">${a?.posts.length ? `${num(a.totals.views)} tayangan dan engagement ${pct(a.totals.engagement_rate)} dalam 30 hari terakhir` : 'Data muncul setelah konten pertama terbit'}</p></div>
        <a class="btn sm" href="#/analitik">Lihat hasil</a></div></section>
    </div>
    <aside class="card"><h2>Aktivitas</h2>${s.activity.length
      ? html`<ul class="log">${s.activity.slice(0, 7).map((x) => html`<li><b>${x.actor}</b> ${x.message}<time>${ago(x.at)}</time></li>`)}</ul>`
      : html`<p class="mute small">Belum ada aktivitas.</p>`}</aside>
  </div>`;
}

// ── Campaign ────────────────────────────────────────────
export function campaigns(s) {
  return html`<div class="head"><div><h1>Campaign</h1><p>Tulis satu brief, lalu Planner membaginya menjadi kalender konten.</p></div>
    <a class="btn main" href="#/campaign/baru">${icon('plus', 's')}Buat brief</a></div>
  <div class="stack">${s.campaigns.length ? s.campaigns.map((c) => {
    const posts = s.posts.filter((p) => p.campaign_id === c.id);
    return html`<section class="card"><div class="row between"><h2>${c.name}</h2>
      <span class="mute small">${dateText(c.brief.start)} – ${dateText(c.brief.end)}</span></div>
      ${c.plan_status === 'failed' ? html`<div class="banner bad" style="margin:12px 0 0">${icon('alert')}<div>Planner gagal: ${c.plan_error} <button class="btn sm" data-act="retry-task" data-id="${c.plan_task}">Coba lagi</button></div></div>`
        : c.strategy ? html`<p class="mute" style="margin:4px 0 12px;max-width:75ch">${c.strategy.summary}</p>`
        : html`<p class="mute row" style="margin-top:8px">${icon('loader', 's spin')}Planner sedang menyusun strategi dan kalender.</p>`}
      <div class="list">${posts.map(item)}</div></section>`;
  }) : html`<div class="card empty"><h2>Belum ada campaign</h2><p>Mulai dari satu brief singkat. Sisanya dikerjakan tiga agent.</p><a class="btn main" href="#/campaign/baru">Buat brief pertama</a></div>`}</div>`;
}

const plus = (iso, n) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
export function newCampaign(s) {
  const n = s.prefill ?? {};
  const box = (name, list, on) => list.map(([v, l]) => html`<label class="check"><input type="checkbox" name="${name}" value="${v}" ${on.includes(v) ? 'checked' : ''}>${l}</label>`);
  return html`<div class="head"><div><h1>Brief baru</h1><p>Semakin jelas briefnya, semakin sedikit revisi. Agent tidak akan mengarang promo atau harga yang tidak kamu tulis.</p></div></div>
  <form class="card stack" data-form="campaign" style="max-width:760px">
    <div class="field"><label for="f-name">Nama campaign</label><input id="f-name" name="name" required maxlength="100" value="${n.name}"></div>
    <div class="field"><label for="f-product">Produk atau topik</label><input id="f-product" name="product" required maxlength="200" value="${n.product}"></div>
    <div class="field"><label for="f-goal">Tujuan</label><input id="f-goal" name="goal" required maxlength="500" value="${n.goal}"><small>Contoh: menambah pesanan lewat DM</small></div>
    <div class="field"><label for="f-aud">Target audiens</label><input id="f-aud" name="audience" maxlength="500" value="${n.audience || s.brand.audience}"></div>
    <div class="field"><label for="f-notes">Catatan untuk agent</label><textarea id="f-notes" name="notes" maxlength="3000">${n.notes}</textarea><small>Promo, harga, tanggal penting, atau hal yang wajib disebut</small></div>
    <div class="grid2">
      <fieldset><legend>Platform</legend>${box('platforms', Object.entries(PLATFORM), ['instagram', 'tiktok'])}</fieldset>
      <fieldset><legend>Format</legend>${box('formats', Object.entries(FORMAT), n.formats ?? ['image', 'carousel', 'video'])}</fieldset>
    </div>
    <div class="grid2">
      <div class="field"><label for="f-start">Mulai</label><input id="f-start" type="date" name="start" required min="${s.today}" value="${plus(s.today, 1)}"></div>
      <div class="field"><label for="f-end">Selesai</label><input id="f-end" type="date" name="end" required min="${s.today}" value="${plus(s.today, 14)}"></div>
    </div>
    <div class="field" style="max-width:180px"><label for="f-count">Jumlah konten</label><input id="f-count" type="number" name="count" min="1" max="20" required value="${n.count ?? 6}"></div>
    <div class="row"><button class="btn main">Kirim ke Planner</button><a class="btn" href="#/campaign">Batal</a></div>
  </form>`;
}

// ── Approval & detail konten ────────────────────────────
export function approval(s, id) {
  const list = s.posts.filter((p) => p.status === 'review');
  if (!list.length) return html`<div class="head"><h1>Approval</h1></div><div class="card empty"><h2>Tidak ada yang menunggu</h2><p>Konten muncul di sini begitu ketiga agent selesai mengerjakannya.</p><a class="btn" href="#/kalender">Lihat kalender</a></div>`;
  const p = list.find((x) => x.id === id) ?? list[0];
  return html`<div class="head"><div><h1>Approval</h1><p>Setujui hasil tiap agent satu per satu. Setelah ketiganya disetujui, konten bisa dijadwalkan.</p></div></div>
  <div class="review"><nav class="card queue" aria-label="Antrean approval">${list.map((x) => html`<a href="#/approval/${x.id}" ${x.id === p.id ? html`aria-current="true"` : ''}>${thumb(x)}<div><b>${x.plan.title}</b><span class="mute small">${x.tasks.filter((t) => t.status === 'approved').length} dari 3 disetujui</span></div></a>`)}</nav>
  ${detail(s, p)}</div>`;
}

export function content(s, id) {
  const p = s.posts.find((x) => x.id === id);
  if (!p) return html`<div class="card empty"><h2>Konten tidak ditemukan</h2><a class="btn" href="#/campaign">Kembali ke campaign</a></div>`;
  return html`<div class="head"><div><h1>${p.plan.title}</h1><p>${p.campaign}</p></div>${statusTag(p.status)}</div>${detail(s, p)}`;
}

const TASK_STATE = { queued: ['Menunggu giliran', ''], running: ['Sedang dikerjakan', 'blue'], review: ['Perlu keputusan', 'cream'], approved: ['Disetujui', 'mint'], failed: ['Gagal', 'red'] };
const PRIVACY = { PUBLIC_TO_EVERYONE: 'Semua orang', MUTUAL_FOLLOW_FRIENDS: 'Teman (saling mengikuti)', FOLLOWER_OF_CREATOR: 'Pengikut', SELF_ONLY: 'Hanya saya' };

function detail(s, p) {
  const video = p.media.find((m) => m.kind === 'video');
  const images = p.media.filter((m) => m.kind === 'image');
  const pick = Math.min(s.slide[p.id] ?? 0, Math.max(0, images.length - 1));
  const review = p.status === 'review';
  const editing = s.editing === p.id && review;

  const block = (agent, body) => {
    const t = p.tasks.find((x) => x.agent === agent);
    const [label, tone] = TASK_STATE[t.status];
    return html`<section class="card task ${agent}"><header>${icon(agent)}<h2>${AGENT[agent]}</h2><span class="tag ${tone}">${t.status === 'approved' ? icon('check', 's') : ''}${label}</span>
      ${t.version > 1 ? html`<span class="small mute">versi ${t.version}</span>` : ''}
      <div class="acts">${review && !editing ? html`
        <button class="btn sm" data-act="revise" data-id="${p.id}" data-agent="${agent}">${icon('redo', 's')}Minta revisi</button>
        ${!canApprove(s) ? '' : t.status === 'approved'
          ? html`<button class="btn sm" data-act="unapprove" data-id="${p.id}" data-agent="${agent}">Batalkan</button>`
          : html`<button class="btn sm main" data-act="approve" data-id="${p.id}" data-agent="${agent}">${icon('check', 's')}Setujui</button>`}` : ''}
        ${t.status === 'failed' ? html`<button class="btn sm main" data-act="retry-task" data-id="${t.id}">Coba lagi</button>` : ''}</div></header>
      <div class="body">${t.error ? html`<p class="banner bad" style="margin:0">${icon('alert')}${t.error}</p>` : ''}
        ${t.note && t.status !== 'failed' ? html`<p class="note"><b>Catatan revisi:</b> ${t.note}</p>` : ''}${body}
        ${t.approved_by ? html`<p class="small mute">Disetujui oleh ${t.approved_by}, ${dateTime(t.approved_at)}</p>` : ''}</div></section>`;
  };
  const wait = html`<p class="mute">Hasil akan muncul di sini setelah selesai dikerjakan.</p>`;
  const c = p.copy;
  const tagLine = (l) => html`<p class="tags">${l.map((t) => `#${t}`).join(' ')}</p>`;
  const hasIg = p.platforms.includes('instagram');
  const hasTt = p.platforms.includes('tiktok');

  return html`<div class="detail">
    <div class="stage ${p.format === 'video' ? 'tall' : ''}">
      ${video ? html`<video src="/media/${video.file}" controls playsinline preload="metadata" poster="/media/${images[0]?.file}"></video><p class="small mute">${video.seconds} detik · 1080 × 1920</p>`
        : images.length ? html`<img class="hero" src="/media/${images[pick].file}" alt="${c?.instagram.alt_text ?? ''}">` : html`<div class="hero"></div>`}
      ${!video && images.length > 1 ? html`<div class="strip">${images.map((m, i) => html`<button data-act="slide" data-id="${p.id}" data-i="${i}" aria-pressed="${String(i === pick)}" aria-label="Slide ${i + 1}"><img src="/media/${m.file}" alt=""></button>`)}</div>` : ''}
    </div>
    <div class="stack">
      ${block('planner', html`<h3>${p.plan.title}</h3><dl class="facts">
        <dt>Hook</dt><dd>${p.plan.hook}</dd><dt>Pesan utama</dt><dd>${p.plan.key_message}</dd><dt>CTA</dt><dd>${p.plan.cta}</dd><dt>Pilar</dt><dd>${p.plan.pillar}</dd>
        <dt>Alasan</dt><dd>${p.plan.rationale}</dd><dt>Format</dt><dd>${FORMAT[p.format]}</dd><dt>Usulan jadwal</dt><dd>${dateTime(p.scheduled_at)}</dd></dl>`)}
      ${block('designer', p.design ? html`<p>${p.design.concept}</p><dl class="facts">${p.design.slides.map((x, i) => html`<dt>${p.format === 'video' ? 'Scene' : 'Slide'} ${i + 1}</dt><dd><b>${x.headline}</b>${x.sub ? html`<br>${x.sub}` : ''}</dd>`)}</dl>` : wait)}
      ${block('creator', !c ? wait : editing ? copyForm(p) : html`
        ${hasIg ? html`<div class="copy"><h3>${icon('instagram', 's')}Instagram</h3><p class="pre">${c.instagram.caption}</p>${tagLine(c.instagram.hashtags)}</div>` : ''}
        ${hasTt ? html`<div class="copy"><h3>${icon('tiktok', 's')}TikTok</h3>${p.format === 'video' ? '' : html`<p><b>${c.tiktok.title}</b></p>`}<p class="pre">${c.tiktok.description}</p>${tagLine(c.tiktok.hashtags)}</div>` : ''}
        ${review ? html`<div><button class="btn sm" data-act="edit" data-id="${p.id}">${icon('pencil', 's')}Sunting caption</button></div>` : ''}`)}
      ${publishBox(s, p)}
    </div></div>`;
}

function copyForm(p) {
  const c = p.copy;
  const f = (id, label, value, rows) => html`<div class="field"><label for="${id}">${label}</label>${rows ? html`<textarea id="${id}" name="${id}" rows="${rows}">${value}</textarea>` : html`<input id="${id}" name="${id}" value="${value}">`}</div>`;
  return html`<form class="stack" data-form="copy" data-id="${p.id}">
    ${f('ig_caption', 'Caption Instagram', c.instagram.caption, 7)}${f('ig_tags', 'Hashtag Instagram (maks. 5)', c.instagram.hashtags.join(' '))}${f('ig_alt', 'Teks alternatif gambar', c.instagram.alt_text, 2)}
    ${f('tt_title', 'Judul TikTok', c.tiktok.title)}${f('tt_desc', 'Deskripsi TikTok', c.tiktok.description, 3)}${f('tt_tags', 'Hashtag TikTok (maks. 5)', c.tiktok.hashtags.join(' '))}
    <div class="row"><button class="btn main sm">Simpan caption</button><button type="button" class="btn sm" data-act="edit-cancel">Batal</button></div></form>`;
}

function publishBox(s, p) {
  if (p.status === 'producing') return '';
  const frame = (title, body) => html`<section class="card task gate"><header>${icon('approval')}<h2>${title}</h2></header><div class="body">${body}</div></section>`;
  if (p.status === 'rejected') return frame('Ditolak', html`<p>Konten ini tidak akan diterbitkan.</p>`);

  if (p.status !== 'review') {
    const pubs = p.publications.map((x) => html`<div class="row between"><span class="row">${icon(x.platform, 's')}<b>${PLATFORM[x.platform]}</b>
        <span class="tag ${{ published: 'mint', publishing: 'blue' }[x.status] ?? 'red'}">${{ published: x.simulated ? 'Terbit (simulasi)' : 'Terbit', publishing: 'Sedang dikirim', failed: 'Gagal', unknown: 'Perlu dicek' }[x.status]}</span></span>
        <span class="row">${x.url ? html`<a href="${x.url}" target="_blank" rel="noopener">Buka postingan</a>` : ''}
        ${canApprove(s) && ['failed', 'unknown'].includes(x.status) ? html`${x.status === 'unknown' ? html`<button class="btn sm" data-act="mark" data-id="${p.id}" data-platform="${x.platform}">Sudah terbit</button>` : ''}
          <button class="btn sm" data-act="republish" data-id="${p.id}" data-platform="${x.platform}" data-unknown="${x.status === 'unknown' ? '1' : ''}">Coba lagi</button>` : ''}</span></div>
        ${x.error ? html`<p class="small" style="color:var(--red-ink)">${x.error}</p>` : ''}`);
    return frame(p.status === 'approved' ? 'Terkunci dan terjadwal' : 'Publikasi', html`
      <dl class="facts"><dt>Jadwal</dt><dd>${dateTime(p.scheduled_at)}</dd>${p.approval ? html`<dt>Dikunci oleh</dt><dd>${p.approval.by}, ${dateTime(p.approval.at)}</dd>` : ''}
      ${p.approval?.tiktok ? html`<dt>TikTok</dt><dd>Dilihat oleh: ${PRIVACY[p.approval.tiktok.privacy]}</dd>` : ''}</dl>${pubs}
      ${p.status === 'approved' && canApprove(s) ? html`<div><button class="btn sm" data-act="withdraw" data-id="${p.id}">${icon('redo', 's')}Tarik untuk diubah</button></div>` : ''}`);
  }

  if (!canApprove(s)) return frame('Menunggu approver', html`<p class="mute">Hanya admin dan approver yang bisa menyetujui dan menjadwalkan konten.</p>`);
  const ok = p.tasks.filter((t) => t.status === 'approved').length;
  const d = s.drafts[p.id] ?? {};
  const when = d.local ?? localInput(p.scheduled_at);
  const tt = p.platforms.includes('tiktok');
  const cr = s.creator;
  const chk = (name, label, off) => html`<label class="check"><input type="checkbox" name="${name}" ${d[name] ? 'checked' : ''} ${off ? 'disabled' : ''}>${label}${off ? ' (dimatikan di akun)' : ''}</label>`;
  return frame('Jadwalkan publish', html`<form class="stack" data-form="finalize" data-id="${p.id}" data-draft="${p.id}">
    ${tt ? cr?.error ? html`<p class="banner bad" style="margin:0">${icon('alert')}TikTok: ${cr.error}</p>` : !cr ? html`<p class="mute">Memuat pilihan akun TikTok…</p>` : html`
      <div class="grid2"><div class="field"><label for="privacy">Siapa yang bisa melihat di TikTok</label>
        <select id="privacy" name="privacy" required><option value="">Pilih dulu</option>${cr.privacy_level_options.map((o) => html`<option value="${o}" ${d.privacy === o ? 'selected' : ''}>${PRIVACY[o] ?? o}</option>`)}</select><small>Tayang di @${cr.creator_username}</small></div>
        <fieldset><legend>Izinkan penonton</legend>${chk('comment', 'Komentar', cr.comment_disabled)}${p.format === 'video' ? html`${chk('duet', 'Duet', cr.duet_disabled)}${chk('stitch', 'Stitch', cr.stitch_disabled)}` : ''}</fieldset></div>
      <fieldset><legend>Konten promosi di TikTok</legend>${chk('yourBrand', 'Mempromosikan brand sendiri (label “Promotional content”)')}${chk('brandedContent', 'Kerja sama berbayar dengan pihak lain (label “Paid partnership”)')}</fieldset>
      <label class="check"><input type="checkbox" name="consent" ${d.consent ? 'checked' : ''}><span>Dengan memublikasikan, saya menyetujui ${d.brandedContent ? html`<a href="https://www.tiktok.com/legal/page/global/bc-policy/en" target="_blank" rel="noopener">Branded Content Policy</a> dan ` : ''}<a href="https://www.tiktok.com/legal/page/global/music-usage-confirmation/en" target="_blank" rel="noopener">Music Usage Confirmation</a> TikTok.</span></label>` : ''}
    <div class="field" style="max-width:260px"><label for="local">Waktu publish</label><input id="local" type="datetime-local" name="local" value="${when}"></div>
    <p class="small mute">${ok < 3 ? `${ok} dari 3 tugas disetujui. Tombol aktif setelah semuanya disetujui.` : 'Semua tugas disetujui. Setelah dikunci, perubahan apa pun butuh approval ulang.'}${s.mode.live ? '' : ' Mode simulasi: tidak ada yang dikirim ke media sosial.'}</p>
    <div class="row"><button class="btn main" name="how" value="schedule" ${ok < 3 ? 'disabled' : ''}>${icon('lock', 's')}Kunci & jadwalkan</button>
      <button class="btn" name="how" value="now" ${ok < 3 ? 'disabled' : ''}>Publikasikan sekarang</button>
      <button type="button" class="btn danger" data-act="reject" data-id="${p.id}" style="margin-left:auto">Tolak konten</button></div></form>`);
}

// ── Kalender ────────────────────────────────────────────
export function calendar(s) {
  const month = s.month ?? s.today.slice(0, 7);
  const first = Date.parse(`${month}-01T00:00:00Z`);
  const lead = (new Date(first).getUTCDay() + 6) % 7;
  const [y, m] = month.split('-').map(Number);
  const cells = Math.ceil((lead + new Date(Date.UTC(y, m, 0)).getUTCDate()) / 7) * 7;
  const shift = (n) => new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7);
  const byDay = {};
  for (const p of s.posts) if (p.status !== 'rejected') (byDay[dayKey(p.scheduled_at)] ??= []).push(p);
  return html`<div class="head"><div><h1>${dateText(`${month}-01`, { month: 'long', year: 'numeric' })}</h1><p>Jam mengikuti zona waktu ${s.timezone}.</p></div>
    <div class="row"><button class="btn" data-act="month" data-m="${shift(-1)}" aria-label="Bulan sebelumnya">${icon('left', 's')}</button><button class="btn" data-act="month" data-m="${s.today.slice(0, 7)}">Bulan ini</button><button class="btn" data-act="month" data-m="${shift(1)}" aria-label="Bulan berikutnya">${icon('right', 's')}</button></div></div>
  <div class="cal">${['Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab', 'Min'].map((d) => html`<div class="dow">${d}</div>`)}
    ${Array.from({ length: cells }, (_, i) => {
      const day = new Date(first + (i - lead) * 864e5).toISOString().slice(0, 10);
      const list = byDay[day] ?? [];
      return html`<div class="day ${day.startsWith(month) ? '' : 'out'} ${day === s.today ? 'today' : ''} ${list.length ? '' : 'none'}"><span>${Number(day.slice(8))}</span>
        ${list.map((p) => html`<a class="ev ${STATUS[p.status][1]}" href="${postLink(p)}" title="${STATUS[p.status][0]}"><b>${clock(p.scheduled_at)}</b> <span>${p.plan.title}</span></a>`)}</div>`;
    })}</div>
  <div class="row" style="margin-top:14px">${['producing', 'review', 'approved', 'published', 'failed'].map(statusTag)}</div>`;
}

// ── Analitik ────────────────────────────────────────────
const nice = (v) => {
  const mag = 10 ** Math.floor(Math.log10(Math.max(v, 1)));
  return [1, 2, 4, 8, 10].map((k) => k * mag).find((x) => x >= v);
};
/** Di layar sempit viewBox ikut mengecil supaya teks sumbu tetap terbaca. */
export const CHART = { get w() { return innerWidth < 760 ? 360 : 960; }, h: 260, l: 48, r: 12, t: 10, b: 28 };
function lineChart(rows, series) {
  const { w, h, l, r, t, b } = CHART;
  const max = nice(Math.max(20, ...rows.flatMap((d) => series.map((k) => d[k]))));
  const x = (i) => l + ((w - l - r) * i) / Math.max(1, rows.length - 1);
  const y = (v) => h - b - ((h - t - b) * v) / max;
  const step = Math.max(1, Math.ceil(rows.length / (w < 500 ? 4 : 7)));
  return html`<div class="plot" data-plot><svg viewBox="0 0 ${w} ${h}" role="img" aria-label="Tayangan harian per platform. Angka lengkap ada di tabel di bawah.">
    ${[0, 0.25, 0.5, 0.75, 1].map((f) => html`<line x1="${l}" x2="${w - r}" y1="${y(max * f)}" y2="${y(max * f)}" stroke="#e2e5ea"/><text x="${l - 8}" y="${y(max * f) + 4}" text-anchor="end">${compact(max * f)}</text>`)}
    ${rows.map((d, i) => (i % step === 0 ? html`<text x="${x(i)}" y="${h - 6}" text-anchor="${i ? 'middle' : 'start'}">${dateText(d.day)}</text>` : ''))}
    <line data-cross y1="${t}" y2="${h - b}" stroke="#8b94a1" visibility="hidden"/>
    ${series.map((k) => html`<polyline fill="none" stroke="var(--s-${k})" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" points="${rows.map((d, i) => `${x(i).toFixed(1)},${y(d[k]).toFixed(1)}`).join(' ')}"/>`)}
  </svg><div class="tip" hidden></div></div>`;
}
export function analytics(s) {
  const a = s.analytics;
  const f = s.filter;
  const seg = (key, opts) => html`<div class="seg">${opts.map(([v, label]) => html`<button data-act="filter" data-key="${key}" data-value="${v}" aria-pressed="${String(String(f[key]) === String(v))}">${label}</button>`)}</div>`;
  const head = html`<div class="head"><div><h1>Analitik</h1><p>${a?.updated_at ? `Pembaruan terakhir: ${ago(a.updated_at)}` : 'Data diambil otomatis setiap 3 jam.'}</p></div>
    <div class="row">${seg('platform', [['', 'Semua'], ['instagram', 'Instagram'], ['tiktok', 'TikTok']])}${seg('days', [[7, '7 hari'], [30, '30 hari'], [90, '90 hari']])}<button class="btn" data-act="refresh-metrics">${icon('refresh', 's')}Ambil data</button></div></div>`;
  if (!a) return html`${head}<p class="mute">Memuat…</p>`;
  if (!a.posts.length) return html`${head}<div class="card empty"><h2>Belum ada konten terbit di periode ini</h2><p>Angka performa muncul setelah konten disetujui dan terbit.</p></div>`;
  const series = f.platform ? [f.platform] : ['instagram', 'tiktok'];
  const bars = (rows, name) => {
    const top = Math.max(...rows.map((r) => r.engagement_rate));
    return html`<ul class="bars">${rows.map((r) => html`<li title="${r.posts} publikasi, ${num(r.views)} tayangan"><span>${name(r.key)}</span><div><div class="bar" style="width:${(r.engagement_rate / (top || 1)) * 100}%"></div></div><b class="num">${pct(r.engagement_rate)}</b></li>`)}</ul>`;
  };
  const kpi = (label, v) => html`<div><p class="mute small">${label}</p><p class="big">${v}</p></div>`;
  return html`${head}
  ${a.posts.some((p) => p.simulated) ? html`<div class="banner">${icon('alert')}<span>Sebagian atau semua angka di halaman ini adalah <b>data simulasi</b>, bukan performa sebenarnya.</span></div>` : ''}
  <div class="stack">
    <section class="card kpis">${kpi('Tayangan', num(a.totals.views))}${kpi('Engagement', pct(a.totals.engagement_rate))}${kpi('Dibagikan', num(a.totals.shares))}${kpi('Publikasi', num(a.totals.posts))}</section>
    <section class="card"><div class="row between"><h2>Tayangan baru per hari</h2>${series.length > 1 ? html`<div class="legend">${series.map((k) => html`<span><i style="background:var(--s-${k})"></i>${PLATFORM[k]}</span>`)}</div>` : ''}</div>${lineChart(a.daily, series)}</section>
    <div class="grid2"><section class="card"><h2>Engagement per format</h2>${bars(a.by_format, (k) => FORMAT[k])}</section><section class="card"><h2>Engagement per pilar</h2>${bars(a.by_pillar, (k) => k)}</section></div>
    <section class="node mint"><div class="row between" style="margin-bottom:12px"><h2>Pelajaran untuk campaign berikutnya</h2><button class="btn sm" data-act="insight">${icon('bulb', 's')}${a.insight ? 'Analisis ulang' : 'Analisis sekarang'}</button></div>
      ${a.insight ? html`<div class="learn"><div><p style="margin-bottom:12px">${a.insight.summary}</p><ul>${a.insight.learnings.map((l) => html`<li><h3>${l.title}</h3><p>${l.evidence}</p></li>`)}</ul></div>
        <div class="stack"><div><p class="mute small">Usulan berikutnya</p><h3>${a.insight.next_campaign.name}</h3><p>${a.insight.next_campaign.notes}</p></div><div><button class="btn main" data-act="use-insight">Jadikan brief</button></div><p class="mute small">Planner otomatis memakai pelajaran ini di brief berikutnya. Analisis terakhir: ${ago(a.insight.at)}</p></div></div>`
        : html`<p class="mute">AI membaca performa semua konten, lalu menyusun usulan brief berikutnya.</p>`}</section>
    <section class="card"><h2 style="margin-bottom:8px">Semua publikasi</h2><div class="scroll"><table><thead><tr><th>Konten</th><th>Platform</th><th>Terbit</th><th class="r">Tayangan</th><th class="r">Suka</th><th class="r">Komentar</th><th class="r">Dibagikan</th><th class="r">Disimpan</th><th class="r">Engagement</th></tr></thead>
      <tbody>${a.posts.map((p) => html`<tr><td><a href="#/konten/${p.id}">${p.title}</a><div class="mute small">${FORMAT[p.format]}</div></td><td>${PLATFORM[p.platform]}</td><td style="white-space:nowrap">${dateTime(p.published_at)}</td><td class="r">${num(p.views)}</td><td class="r">${num(p.likes)}</td><td class="r">${num(p.comments)}</td><td class="r">${num(p.shares)}</td><td class="r">${num(p.saves)}</td><td class="r">${pct(p.engagement_rate)}</td></tr>`)}</tbody></table></div></section>
  </div>`;
}

// ── Koneksi ─────────────────────────────────────────────
export function connections(s, q) {
  const admin = s.user.role === 'admin';
  const need = { instagram: ['INSTAGRAM_APP_ID', 'INSTAGRAM_APP_SECRET'], tiktok: ['TIKTOK_CLIENT_KEY', 'TIKTOK_CLIENT_SECRET'] };
  const info = {
    instagram: 'Akun harus bertipe Business atau Creator. Selama app Meta belum lolos App Review, hanya akun yang terdaftar di app itu yang bisa dipakai.',
    tiktok: 'Sebelum app lolos audit TikTok, konten hanya bisa terbit sebagai “Hanya saya” dan akun harus diatur privat.',
  };
  return html`<div class="head"><div><h1>Koneksi</h1><p>Hubungkan akun resmi brand lewat login Instagram dan TikTok. Kata sandi tidak pernah disimpan di sini.</p></div></div>
  ${q.get('gagal') ? html`<div class="banner bad">${icon('alert')}${q.get('gagal')}</div>` : q.get('berhasil') ? html`<div class="banner good">${icon('check')}Akun berhasil terhubung.</div>` : ''}
  <div class="stack"><div class="grid2">${s.accounts.map((a) => html`<section class="card stack"><div class="row between"><span class="row">${icon(a.platform)}<h2>${PLATFORM[a.platform]}</h2></span>
      <span class="tag ${a.connected ? 'mint' : ''}">${a.connected ? 'Terhubung' : 'Belum terhubung'}</span></div>
      ${a.connected ? html`<p>@${a.username}<br><span class="mute small">Terhubung sejak ${dateTime(a.connected_at)}</span></p>` : ''}
      <p class="mute small">${info[a.platform]}</p>
      <div class="field"><b class="small">Redirect URI untuk didaftarkan di app</b><code class="note" style="overflow-wrap:anywhere">${a.callback}</code></div>
      ${!a.configured ? html`<p class="small">Isi <code>${need[a.platform][0]}</code> dan <code>${need[a.platform][1]}</code> di file <code>.env</code>, lalu jalankan ulang server.</p>` : ''}
      ${admin ? html`<div class="row">${a.configured ? html`<a class="btn ${a.connected ? '' : 'main'}" href="/oauth/${a.platform}/start">${a.connected ? 'Hubungkan ulang' : `Hubungkan ${PLATFORM[a.platform]}`}</a>` : ''}${a.connected ? html`<button class="btn danger" data-act="disconnect" data-platform="${a.platform}">Putuskan</button>` : ''}</div>` : ''}</section>`)}</div>
    <section class="card"><h2 style="margin-bottom:12px">Status sistem</h2><dl class="facts" style="grid-template-columns:minmax(120px,180px) minmax(0,1fr)">
      <dt>Mode publish</dt><dd>${s.mode.live ? html`<b>Live</b>: konten yang disetujui benar-benar terbit` : html`<b>Simulasi</b>: tidak ada yang dikirim. Ubah <code>PUBLISH_MODE=live</code> saat siap.`}</dd>
      <dt>AI</dt><dd>${s.mode.ai ? `${s.mode.textModel} (teks), ${s.mode.imageModel} (gambar)` : html`Template contoh. Isi <code>OPENAI_API_KEY</code> untuk memakai AI.`}</dd>
      <dt>Alamat publik</dt><dd>${s.mode.publicUrl ? 'HTTPS aktif' : html`Belum HTTPS. Instagram dan TikTok perlu <code>PUBLIC_BASE_URL</code> yang bisa dibuka dari internet.`}</dd></dl></section></div>`;
}

// ── Brand & tim ─────────────────────────────────────────
export function brand(s) {
  const b = s.brand;
  const admin = s.user.role === 'admin';
  const f = (name, label, area) => html`<div class="field"><label for="b-${name}">${label}</label>${area ? html`<textarea id="b-${name}" name="${name}">${b[name]}</textarea>` : html`<input id="b-${name}" name="${name}" value="${b[name]}">`}</div>`;
  return html`<div class="head"><div><h1>Brand & tim</h1><p>Profil brand dibaca semua agent setiap kali bekerja.</p></div></div>
  <div class="stack" style="max-width:860px"><form class="card stack" data-form="brand"><fieldset class="stack" ${admin ? '' : 'disabled'}>
    ${f('name', 'Nama brand')}${f('about', 'Tentang brand', 1)}<div class="grid2">${f('tone', 'Gaya bahasa')}${f('audience', 'Audiens utama')}</div>${f('avoid', 'Yang harus dihindari', 1)}${f('hashtags', 'Hashtag tetap')}
    <div class="row" style="gap:20px">${['Gelap', 'Utama', 'Aksen'].map((l, i) => html`<div class="field"><label for="c${i}">${l}</label><input type="color" id="c${i}" name="c${i}" value="${b.colors[i]}"></div>`)}</div>
    ${admin ? html`<div><button class="btn main">Simpan brand</button></div>` : ''}</fieldset></form>
  ${admin ? html`<section class="card stack"><h2>Anggota tim</h2><div class="scroll"><table><thead><tr><th>Nama</th><th>Email</th><th>Peran</th><th></th></tr></thead><tbody>${(s.users ?? []).map((u) => html`<tr><td>${u.name}</td><td>${u.email}</td><td>${ROLE[u.role]}</td><td class="r">${u.id === s.user.id ? '' : html`<button class="btn sm danger" data-act="del-user" data-id="${u.id}" data-name="${u.name}">Hapus</button>`}</td></tr>`)}</tbody></table></div>
    <form class="stack" data-form="user"><h3>Tambah anggota</h3><div class="grid2"><div class="field"><label for="u-name">Nama</label><input id="u-name" name="name" required></div><div class="field"><label for="u-email">Email</label><input id="u-email" name="email" type="email" required></div>
      <div class="field"><label for="u-pass">Kata sandi awal</label><input id="u-pass" name="password" type="password" minlength="10" autocomplete="new-password" required><small>Minimal 10 karakter</small></div>
      <div class="field"><label for="u-role">Peran</label><select id="u-role" name="role"><option value="member">Anggota: buat brief & minta revisi</option><option value="approver">Approver: menyetujui & menjadwalkan</option><option value="admin">Admin: semua akses</option></select></div></div><div><button class="btn">Tambah anggota</button></div></form></section>` : ''}</div>`;
}

export const login = (setup) => html`<div class="gate-page"><form class="card" data-form="${setup ? 'setup' : 'login'}"><div><h1>MY CMD</h1><p class="mute">${setup ? 'Buat akun admin pertama. Kode setup ada di terminal server.' : 'Masuk ke dashboard marketing'}</p></div>
  ${setup ? html`<div class="field"><label for="l-code">Kode setup</label><input id="l-code" name="code" required autocomplete="off"></div><div class="field"><label for="l-name">Nama</label><input id="l-name" name="name" required autocomplete="name"></div>` : ''}
  <div class="field"><label for="l-email">Email</label><input id="l-email" name="email" type="email" required autocomplete="username"></div>
  <div class="field"><label for="l-pass">Kata sandi</label><input id="l-pass" name="password" type="password" required ${setup ? html`minlength="10" autocomplete="new-password"` : html`autocomplete="current-password"`}></div>
  <button class="btn main">${setup ? 'Buat akun admin' : 'Masuk'}</button></form></div>`;
