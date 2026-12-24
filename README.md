# MY CMD: Dashboard Marketing dengan AI Agent

Satu brief masuk, lalu tiga AI agent mengerjakannya: **Planner** (strategi dan kalender), **Designer** (visual), **Creator** (caption dan video). Tim menyetujui hasil setiap agent, baru konten terbit otomatis ke Instagram dan TikTok. Semuanya berjalan di satu aplikasi Node.js, tanpa n8n.

## Coba dulu (tanpa akun apa pun)

Perlu [Node.js](https://nodejs.org) 22.13 atau lebih baru.

```bash
npm install
```
```bash
npm run demo
```

Tunggu sekitar satu menit, buka http://localhost:3000, lalu masuk dengan `demo@mycmd.local` / `demo-mycmd-2026`. Semua isinya data fiktif dan tidak ada yang dikirim ke media sosial.

## Pakai sungguhan

1. Salin `.env.example` menjadi `.env`, isi `APP_SECRET`, lalu `npm start`.
2. Buka aplikasinya dan buat akun admin memakai kode setup yang muncul di terminal.
3. Isi profil di **Brand & tim**. Semua agent membacanya setiap kali bekerja.
4. Isi `OPENAI_API_KEY`, jalankan ulang, dan coba beberapa brief dalam mode simulasi.
5. Pasang di server dengan alamat HTTPS (lihat bawah) dan isi `PUBLIC_BASE_URL`.
6. Hubungkan akun di halaman **Koneksi**, ubah `PUBLISH_MODE=live`, lalu jalankan ulang.

### Server

Aplikasi harus menyala terus karena menjalankan agent dan jadwal publish. VPS, Railway, Render, atau Fly.io cocok; **Vercel dan hosting serverless tidak**. Folder `data/` (database dan media) harus disimpan di disk permanen dan ikut di-backup. Jalankan satu instance saja.

```bash
docker build -t my-cmd . && docker run -d --restart unless-stopped -p 3000:3000 --env-file .env -v mycmd-data:/app/data my-cmd
```

### Instagram

1. Ubah akun Instagram menjadi **Business** atau **Creator**.
2. Di [developers.facebook.com](https://developers.facebook.com) buat app dan tambahkan produk Instagram dengan **Instagram Login**.
3. Daftarkan redirect URI dari halaman Koneksi. Izin yang dipakai: `instagram_business_basic`, `instagram_business_content_publish`, `instagram_business_manage_insights`.
4. Tambahkan akun brand ke app tersebut. App Review diperlukan bila dipakai untuk akun di luar app.

### TikTok

1. Di [developers.tiktok.com](https://developers.tiktok.com) buat app dengan **Login Kit** dan **Content Posting API** (aktifkan Direct Post). Izin: `user.info.basic`, `video.publish`, `video.list`.
2. Daftarkan redirect URI dari halaman Koneksi.
3. Untuk postingan foto dan carousel, verifikasi domain di bagian **URL properties**. Bila diminta mengunggah berkas verifikasi, taruh di folder `data/verifikasi/`.
4. Ajukan **audit**. Sebelum lolos, TikTok hanya mengizinkan postingan “Hanya saya” dari akun yang diatur privat.

## Cara kerja approval

- Setiap tugas (Planner, Designer, Creator) disetujui sendiri-sendiri oleh **Approver** atau **Admin**. Tombol jadwal baru aktif setelah ketiganya disetujui.
- Persetujuan terikat pada isi yang dilihat approver, termasuk file medianya. Bila isinya berubah, publish ditolak sampai disetujui ulang.
- Pemeriksaan diulang di server tepat sebelum setiap pengiriman (`src/approval.js`), bukan hanya di tampilan.
- Bila koneksi putus saat mengirim, konten ditandai “Perlu dicek” dan tidak diulang otomatis, supaya tidak terbit ganda.

| Peran | Buat brief & minta revisi | Setujui & jadwalkan | Akun, brand, tim |
|---|---|---|---|
| Anggota | ya | – | – |
| Approver | ya | ya | – |
| Admin | ya | ya | ya |

## Yang perlu diketahui

- **Video** dirakit dari gambar AI yang digerakkan dengan teks dan transisi (1080×1920). API video Sora dari OpenAI ditutup pada 24 September 2026, jadi aplikasi tidak bergantung pada layanan itu.
- **Suara**: video tanpa narasi. Taruh musik berlisensi (`.mp3`) di `data/musik/` agar dipakai otomatis.
- Semua konten diberi label AI saat dikirim (`is_ai_generated` di Instagram, `is_aigc` untuk video TikTok). API foto TikTok tidak menyediakan label ini, jadi tambahkan manual di aplikasi TikTok.
- Nama model AI bisa diganti di `.env` tanpa mengubah kode.

## Struktur

```
src/orchestrator.js   antrean tugas agent dan revisi
src/agents/           instruksi Planner, Designer, Creator, dan analis
src/media.js          perakit gambar dan video
src/approval.js       gerbang approval
src/publisher.js      jadwal dan pengiriman
src/platforms/        Instagram dan TikTok
src/analytics.js      metrik dan rekomendasi
public/               tampilan
```

```bash
npm test
```
