# Host Live: Sistem Host Live Terintegrasi

Web app (PWA, nyaman di HP) untuk mengelola host dan OP live: jadwal, absensi foto, tracker live, dashboard, dan pembayaran. Semuanya bertumpu pada satu sumber, yaitu **sesi live**. Dasarnya adalah dokumen BRD/PRD/ERD *Sistem Host Live Terintegrasi*.

- **Database:** Google Sheets. Satu spreadsheet, satu tab per tabel ERD.
- **File** (foto absen, screenshot, PDF): Google Drive, di folder Shared Drive.
- **Aplikasi:** Next.js 15 (App Router, TypeScript, Tailwind). Bisa dideploy ke Vercel.

## Modul

| Modul | Isi | Lokasi |
|---|---|---|
| M0 Data master | Brand, platform, studio, akun & peran, profil, produk, template slot, rate card, kampanye, penandatangan, template notifikasi, pengaturan, impor Excel | `/master` |
| M3 Jadwal | Draf mingguan dari template, penugasan dengan cek aturan, keputusan slot kosong, approval brand, terbit, ketersediaan, izin/libur/tukar shift | `/jadwal`, `/saya/jadwal`, `/ketersediaan`, `/pengajuan` |
| M4 Absensi | Foto kamera depan + watermark + GPS + waktu server, geofence, telat/pulang awal, absen manual, Session Proof PDF | `/sesi`, `/absensi` |
| M5 Tracker | Checklist pra-live, input metrik ±12 field, validasi logika, deteksi anomali, alur isi → konfirmasi → verifikasi | `/sesi/[id]/laporan`, `/tracker` |
| M6 Dashboard | Ringkasan, heatmap jam, corong, produk, per orang, slot kosong, leaderboard berbasis indeks | `/dashboard`, `/leaderboard` |
| M8 Pembayaran | Mesin tarif, periode, perhitungan dari sesi terverifikasi, approval berurutan, PDF Form Pengajuan / Memo / Slip / Rekap lembur | `/pembayaran`, `/saya/fee` |
| M9 Catatan manual | Penyesuaian dengan batas persetujuan, catatan balik, berita acara | `/penyesuaian` |
| M10 Notifikasi | Notifikasi di aplikasi + WhatsApp/email lewat webhook penyedia | `/notifikasi` |

### Tabel jadwal keseluruhan & skema sesi (revisi poin 10)

- `/jadwal` menampilkan tabel mingguan seperti sheet tim: blok per platform, baris = jam sesi (HOST/OP), kolom = tanggal. Header dan kolom sesi tetap terlihat saat digeser, hari ini disorot, tanggal kampanye diberi badge (PAYDAY, TWINDATE, RAMADAN), sel kosong bergaris putus-putus "Kosong/TBA", dan orang yang bentrok di jam yang sama diberi tanda merah. Filter peran dan cari nama, ringkasan cakupan, ekspor Excel (`/api/schedule/grid?week=<id>`) dan PDF (`&format=pdf`), serta cetak langsung dari browser. Setelah jadwal terbit, penugasan baru ditandai "baru" di tabel. Detail slot (klik sel) menampilkan status laporan sesi dan status approval fee tiap orang. Kartu per hari tetap ada di bawahnya.
- **Skema sesi per brand** diatur di *Data Master → Template slot*, tanpa ubah kode: kolom *Skema* (kosong = reguler, atau Payday / Twindate / Ramadan / lainnya) dan *Hari ke- (event)* (1 = hari pertama kampanye, kosong = setiap hari event). Pada tanggal yang masuk *Kalender kampanye*, draf memakai template berskema sama dengan jenis kampanye; brand yang belum punya template event tetap memakai template reguler + slot tambahan kampanye.
- Draf yang sudah ada bisa disusun ulang per tanggal ("Skema sesi per tanggal" di `/jadwal`): slot sesuai skema ditambah, slot lain yang belum ada orangnya dibatalkan, slot yang sudah berisi orang tidak disentuh.
- Sesi multi-host: porsi jam per host diisi di detail slot (mis. Cella 2 jam + April 1 jam) dan tampil di tabel. Porsi ini catatan jadwal; perhitungan fee tetap dari absensi.
- Kolom baru (ditambah di akhir tab): `slot_templates.skema`, `slot_templates.hari_event`, `session_assignments.porsi_jam`. Jalankan setup lagi, atau biarkan driver melebarkan tab otomatis.

### Master data & tier fee (revisi poin 16–19)
- Kategori brand hanya **Womenswear** dan **Menswear**; mode kepatuhan alkes dihapus. Data lama dipindahkan otomatis saat *Data Master → Perbarui struktur* (atau `/setup`): kategori selain menswear → womenswear (Boonaboo), mode kepatuhan dikosongkan.
- **Tier fee host freelance**: riwayat tier per akun di halaman akun (*Data Master → Akun*), dengan tanggal berlaku. Nilai per jam tiap tier ada di *Rate card* (kolom *Tier*; bawaan Tier 1 Rp75.000, Tier 2 Rp60.000, Tier 3 Rp50.000 lewat *Muat data awal*). Fee sesi memakai tier yang berlaku pada tanggal sesi; akun tanpa tier memakai tarif "Semua tier".
- Halaman akun punya unggah **foto profil**. Template impor akun bertambah kolom `foto_profil` (tautan), `kontrak_jenis`, `kontrak_mulai`, `kontrak_selesai`, `tier_fee`, `tier_berlaku`.
- Kolom/tab baru: `rate_cards.tier` (di akhir tab) dan tab `worker_tiers`.

### Fondasi UI/UX (Brief UI/UX v2: tema, navigasi per peran, status sesi)
- **Tema pilihan pengguna**: Standar (ungu), Pink pastel, Biru pastel, Monokrom. HP: *Profil → Tampilan*; laptop: tautan *Tampilan* di bawah sidebar. Warna ditulis sebagai variabel CSS per `data-theme` di `src/app/globals.css` (token `bg-primary`, `text-on-primary`, `text-link`, `bg-soft`, …); jangan menulis kode warna di komponen. Pilihan disimpan di akun (`users.tema`) dan cookie perangkat (`hl_tema`) supaya warna benar sejak halaman pertama. Warna status tidak ikut tema; PDF/Excel/cetak tidak terpengaruh.
- **Navigasi per peran** (`src/lib/nav.ts`): bar bawah HP maksimal 5 menu sesuai peran utama (Host: Hari Saya · Jadwal · Pengajuan · Fee · Profil; OP: … Laporan …; Koordinator: Beranda · Jadwal · Verifikasi · Approval · Lainnya; dst.). "Lainnya" membuka menu lengkap dari bawah. 768–1023 px memakai sidebar ikon, ≥ 1024 px sidebar penuh.
- **Beranda pengelola**: "Perlu tindakan" diurutkan menurut tenggat (item bernilai nol tidak tampil, tiap item satu tombol) dan "Studio sekarang"; diperbarui otomatis tiap menit. Daftarnya dari `src/lib/domain/queue.ts`, juga dipakai *Pusat approval* (`/approval`).
- **Status sesi** (`src/lib/domain/session-status.ts`): Terjadwal → Absen dibuka → Belum hadir (10 menit sebelum mulai s.d. absen masuk) → Hadir → Live → Selesai → Menunggu laporan → Menunggu verifikasi → Terverifikasi. *Live* hanya menyala setelah host absen masuk.
- Kolom baru: `users.tema` (di akhir tab).

### Layar HP Host/OP (Brief UI/UX M1–M6, revisi poin 13–15)
- **Hari Saya** (`/` untuk Host/OP): strip minggu, kartu sesi berikutnya (jam, brand, platform, studio, pasangan) dengan satu tombol utama sesuai tahap, lalu urutan sesi hari ini dan besok. Aturan absen dihitung sekali di `src/lib/domain/my-sessions.ts` dan dipakai juga oleh *Sesi & Absen* dan layar live.
- **Layar live** (`/sesi/live/[assignment]`): latar gelap, cincin sisa waktu memakai jam server, tombol absen pulang (peringatan bila lebih awal dari `toleransi_pulang_awal_menit`), kendala, checklist, laporan.
- **Checklist** dengan progres "x dari y selesai"; kendala langsung dikirim ke Koordinator (seperti sebelumnya).
- **Laporan tiga langkah**: angka utama → bukti dan produk → periksa dan kirim (ringkasan, AOV otomatis, field wajib yang kosong). Isian juga disimpan di perangkat setiap berubah dan bisa dilanjutkan setelah aplikasi tertutup.
- **Pengajuan**: kartu jenis dengan batas waktunya dan status terakhir (Diajukan → Rekan setuju → Koordinator).
- **Jadwal personal (poin 13)**: *Jadwal Saya* menampilkan tabel mingguan seperti tabel Koordinator; sel milik pengguna bertanda "Saya", pasangan tugas tetap bernama, sel orang lain ditulis "Terisi" (nama disamarkan di server). Di HP tetap ada daftar per hari dengan nama pasangan.
- **Detail orang (poin 14)** `/orang/[id]`: foto, nama, peran, status kerja, brand, status akun, masa kontrak (penanda ≤ 30 hari), tier untuk pengelola. Rekening, kontak darurat, dan tanggal lahir hanya Super Admin/HR. Host/OP hanya bisa membuka rekan yang bertugas bersamanya. Nama di detail slot jadwal, Hari Saya, dan Jadwal Saya bisa diklik.
- **Lembur & transport Payday (poin 15)** `/pengajuan/payday`: Host in-house dan OP memilih sesi Payday/Twindate atau midnight sale yang sudah dijalani (45 hari terakhir). Disimpan sebagai catatan manual jenis `lembur_payday` / `transport_payday`, jadi alur setuju/tolak, log audit, dan masuk hitungan fee mengikuti catatan manual. Lembur = jam di luar jadwal (jam additional dalam jadwal sudah otomatis), wajib bukti, dihargai tarif lembur additional → lembur reguler → reguler. Transport tidak bisa diajukan bila tanggalnya sudah dapat transport otomatis kampanye, dan tetap maksimal satu per orang per hari.

### Alat Koordinator (Brief UI/UX F6–F9, revisi poin 20)
- **Kalender jadwal** (`/jadwal`, laptop/tablet): panel host di kiri dengan jam terpakai/batas minggu ini dan status kosong/sibuk/izin (bertulisan, bukan hanya warna). Tarik nama ke slot yang masih butuh host, atau centang beberapa slot lalu tugaskan satu host sekaligus; setiap slot dicek aturan seperti biasa dan yang bentrok ditolak dengan alasan. Di HP tetap: ketuk slot lalu pilih host.
- **Edit jadwal setelah terbit (poin 20)** di detail slot: ubah jam mulai–selesai dan ganti Host/OP, wajib alasan. Bentrok ditolak; jeda/batas jam dan dampak fee/lembur (durasi, jam additional in-house) ditampilkan dan harus dikonfirmasi sebelum disimpan. Tercatat di log audit (`ubah jam: …`, `diganti: …`) dan diberitahukan ke orang lama, orang baru, dan pasangan. Orang yang sudah absen tidak bisa diganti. Performa dan leaderboard mengikuti penugasan hasil edit.
- **Pusat approval** (`/approval`): kartu jadwal, izin/libur, tukar shift, catatan manual (termasuk klaim Payday), dan pembayaran; Setujui/Tolak di kartu memakai fungsi domain yang sama (status, notifikasi, audit). Tolak wajib alasan, dan alasannya dikirim ke pengaju. Pembayaran selalu membuka rincian dokumen dulu.
- **Verifikasi absensi**: setujui massal melewati baris bermasalah (terlambat, luar lokasi, pulang awal, tutup otomatis, manual yang belum disetujui, atau HP berbeda); baris itu disetujui satu per satu.
- **Notifikasi** permintaan izin dan tukar shift untuk penyetuju membuka Pusat approval langsung.

M1 Rekrutmen, M2 Onboarding, dan M7 Knowledge base (fase 2–3) sudah punya tabel di skema, tetapi belum punya layar.

## Menjalankan lokal (tanpa Google)

Tanpa `GOOGLE_SHEET_ID`, aplikasi memakai database lokal di folder `.data/` (file JSON) dengan struktur yang sama.

```bash
npm install
```

```bash
npm run seed:demo
```

```bash
npm run dev
```

Buka http://localhost:3000 dan login dengan akun demo, misalnya `admin@demo.local` / `demo1234`. Daftar akun lain dicetak oleh `seed:demo`. Untuk mulai dari kosong tanpa data demo, lewati `seed:demo`; halaman `/setup` akan meminta pembuatan akun Super Admin pertama.

## Setup Google Sheets (produksi)

1. **Google Cloud project.** Buka console.cloud.google.com, buat project, lalu aktifkan **Google Sheets API** dan **Google Drive API**.
2. **Service account.** Buka *IAM & Admin → Service Accounts → Create*. Setelah itu buka *Keys → Add key → JSON* dan simpan file JSON-nya.
3. **Spreadsheet.** Buat Google Sheet kosong, lalu *Share* ke email service account sebagai **Editor**. ID spreadsheet ada di URL: `docs.google.com/spreadsheets/d/<ID>/edit`.
4. **Folder file.** Buat folder di **Shared Drive**, karena service account tidak punya kuota penyimpanan sendiri. Tambahkan email service account sebagai *Content manager*. ID folder ada di URL folder.
5. **Isi env.** Salin `.env.example` menjadi `.env.local` (lokal) atau isi di *Vercel → Settings → Environment Variables*:
   - `GOOGLE_SHEET_ID`, `GOOGLE_SERVICE_ACCOUNT_EMAIL`, `GOOGLE_PRIVATE_KEY` (nilai `private_key` dari file JSON; baris baru ditulis `\n`), `GOOGLE_DRIVE_FOLDER_ID`
   - `AUTH_SECRET` (string acak panjang), `ENCRYPTION_KEY` (kunci enkripsi rekening/NPWP; jangan diganti setelah ada data), `SETUP_TOKEN`, `CRON_SECRET`, dan `APP_URL` (alamat aplikasi, dipakai di QR verifikasi PDF)
   - Opsional: `ANTHROPIC_API_KEY` untuk baca otomatis foto dashboard live di form laporan sesi. Jika kosong, form tetap diisi manual.
6. **Buat struktur tabel.** Ada dua cara:
   - Buka `/setup` di aplikasi. Halaman ini membuat semua tab dan header, lalu akun Super Admin pertama.
   - Atau jalankan perintah berikut dari terminal:

     ```bash
     npm run setup:sheets
     ```

7. **Input data master** dari menu Data Master, mengikuti checklist deployment di halaman tersebut.
8. **Cron.** Endpoint `GET /api/cron?token=<CRON_SECRET>` mengirim pengingat dan menutup otomatis check-out yang terlupa. Endpoint ini perlu dipanggil setiap 10 menit.
   - Vercel Hobby hanya mengizinkan cron harian, jadi `vercel.json` hanya menjalankannya sekali sehari pukul 03.00 WIB sebagai cadangan.
   - Untuk tiap 10 menit, buat job gratis di cron-job.org dengan URL `https://<alamat-app>/api/cron?token=<CRON_SECRET>` dan jadwal setiap 10 menit. Di Vercel Pro, cukup ubah jadwal di `vercel.json` menjadi `*/10 * * * *`.


### Dashboard, impor Seller Center, leaderboard (revisi poin 11–12, Brief UI/UX F10–F11)
- **Dashboard**: empat angka utama (GMV, GMV per jam, jam live, konversi) dengan pembanding dalam kata ("Naik 12% dari periode lalu"), lalu lima tab yang memuat semua blok lama: Ringkasan (23 KPI poin 11.1 dengan definisi di tooltip, breakdown per hari dengan metrik pilihan, corong, tren), Jam dan slot (heatmap total GMV, penonton, GMV/jam; peringkat dan efisiensi slot; slot kosong), Host dan OP (host leaderboard: sesi, GMV, GMV/sesi, CO rate, CTR, ATV; tabel kedisiplinan), Kampanye dan iklan, Biaya (tidak tampil untuk host/OP). Filter utama periode, brand, platform; host, hari, slot jam, dan jenis live (hari biasa, Payday, Twindate, ...) di "Filter lain". Filter langsung berlaku dan tersimpan di URL. Rumus angka lama tidak berubah.
- **Data belum lengkap**: sesi selesai tanpa laporan terverifikasi ditampilkan sebagai "belum lengkap" dengan tautan ke Verifikasi/Impor, bukan angka nol.
- **Impor Seller Center** (`/dashboard/impor`, Super Admin/Koordinator/Manager): unggah export TikTok/Shopee (.xlsx/.csv), pratinjau hasil pencocokan per sesi (platform + brand + jam mulai, toleransi `impor_toleransi_menit`): valid, selisih, baru, tidak cocok, ganda. Saat diterapkan, angka file menjadi acuan final (tercatat di log audit), dan sesi tanpa laporan mendapat laporan terverifikasi dari file. Nama kolom tambahan diatur di Pengaturan → Impor Seller Center (`pemetaan_impor_seller_center`) tanpa ubah kode.
- **Leaderboard**: kartu di HP, tabel di laptop. Bobot skor tampil di halaman dan diatur di Pengaturan; komponen host opsional `kehadiran_jadwal` dan `laporan_lengkap` (bawaan 0, skor lama tidak berubah). Kolom kinerja (GMV, GMV/jam, GMV/sesi, CTR, CO rate, ATV) dan kedisiplinan (jam hadir dari absensi, kehadiran vs jadwal, terlambat, tidak hadir). Syarat lencana dijelaskan. Bila belum ada laporan terverifikasi, halaman menjelaskan sebabnya. Satu sumber data dengan dashboard (`personStats`).
### Aturan mengubah struktur sheet

- Header baris 1 dikelola aplikasi. **Jangan mengganti nama, mengubah urutan, atau menghapus kolom.** Kolom baru hanya boleh ditambah di akhir lewat `src/lib/db/schema.ts`, lalu jalankan setup lagi.
- Data boleh dibaca dan difilter langsung di sheet. **Jangan mengedit data langsung di sheet**, karena perubahan itu tidak tercatat di log audit dan tidak melewati validasi.

## Batasan Google Sheets sebagai database

Sheets tidak punya constraint, transaksi, atau kunci baris. Aturan integritas ERD (tidak bayar dobel, jadwal tidak bertabrakan, satu laporan per sesi, data terkunci setelah verifikasi) dijaga di kode aplikasi:

- Semua penulisan ke satu tabel diantrikan, dan data terbaru selalu dibaca ulang sebelum menulis (`src/lib/db/index.ts`).
- Antrian ini berlaku **per instance server**. Untuk keamanan maksimal, jalankan satu instance, misalnya `next start` di satu VM atau Vercel dengan konkurensi rendah. Pengecekan ulang di setiap aksi tetap mencegah sebagian besar konflik.
- Kuota Sheets API sekitar 60 baca dan 60 tulis per menit untuk satu service account. Supaya tidak kena batas:
  - semua tabel dibaca sekaligus dalam **satu** permintaan, lalu disimpan di memori server selama 60 detik (`DB_CACHE_TTL_MS`). Data yang lebih lama ditampilkan dulu sambil diperbarui di belakang;
  - setiap simpan mengirim baris data dan audit log dalam **satu** permintaan; impor Excel dan pengingat cron ditulis per tabel, bukan per baris;
  - kalau Google tetap menolak (error 429), aplikasi mencoba ulang dengan jeda. Halaman biasa memakai data terakhir; aksi simpan menampilkan pesan "database sedang sibuk" dan tidak ada yang tersimpan setengah. Pengguna tidak lagi dilempar ke halaman login/setup karena kuota.
  - Perubahan yang dibuat langsung di spreadsheet (bukan lewat aplikasi) baru terlihat di aplikasi paling lambat sekitar 1–2 menit.
- Kapasitasnya 10 juta sel per spreadsheet. Dengan ±1.000 sesi/bulan, kapasitas ini cukup untuk beberapa tahun. Arsipkan `audit_logs` dan `notifications` secara berkala jika mendekati batas.

Kalau volume atau jumlah pengguna sudah besar, ganti driver di `src/lib/db/driver.ts` ke PostgreSQL. Seluruh aplikasi mengakses data lewat `src/lib/db/index.ts`, jadi modul lain tidak perlu diubah.

## Struktur kode

```
src/lib/db/          skema tabel (ERD), driver Sheets/lokal, akses data + audit otomatis
src/lib/auth.ts      login (WA/email + password), sesi cookie, cek akses di server
src/lib/rbac.ts      matriks hak akses PRD per peran dan brand
src/lib/settings.ts  semua angka bisnis sebagai pengaturan (toleransi, radius, bobot, …)
src/lib/domain/      logika per modul (jadwal, absensi, tracker, analitik, pembayaran, penyesuaian)
src/lib/pdf.ts       PDF dengan kop, nomor dokumen, QR verifikasi, blok tanda tangan
src/lib/notify.ts    notifikasi aplikasi + WA/email
src/app/(app)/       halaman per modul
```

### Penyesuaian HP (poin 21)
- Komponen bersama: tombol kecil, baris pilihan brand/platform/tab (`chip`, `chipRow`), dan "Filter lain"/rincian punya area sentuh ±40–44 px di HP dan tetap ringkas di laptop. Baris pilihan dan tombol header bisa digeser satu baris di HP sehingga tidak mendorong konten ke bawah.
- Filter Tracker, Absensi, Dashboard (termasuk pilihan metrik grafik), dan Leaderboard langsung berlaku saat diubah, tanpa tombol Terapkan.
- Jadwal di HP: bawaan "Per hari" dengan strip minggu (angka merah = slot yang belum ada host), hanya kartu hari terpilih yang tampil; "Tabel minggu" menampilkan tabel penuh. Laptop tidak berubah.
- Lencana panjang bisa membungkus sehingga halaman tidak melebar dari layar HP.

### Aturan foto laporan (poin 11.3) dan tab verifikasi absensi (F8)
- Satu laporan menyimpan sampai 5 foto: ringkasan, daftar produk, dan scroll lanjutan. Bila screenshot wajib, minimal 2 foto (ringkasan + daftar produk).
- Baca otomatis menolak foto buram, terpotong, miring, berpantulan, tertutup pop-up, atau foto layar saat live, dengan pesan unggah ulang. Bila foto ringkasan tidak ada, pembacaan ditolak; bila daftar produk tidak ada, muncul peringatan. Hasil baca tetap draf yang harus dicek sebelum dikirim.
- Batas waktu isi laporan tetap memakai Pengaturan `tracker_batas_menit` (ditandai terlambat) dan `tracker_batas_jam_koordinator` (lewat 24 jam perlu persetujuan Koordinator).
- Absensi: tab Perlu cek / Belum disetujui / Semua / Sudah disetujui dengan jumlah; bawaan Perlu cek bila ada.
- Tabel di HP (lebar < 640 px) tampil sebagai kartu: kolom pertama jadi judul, kolom lain berlabel di kiri nilainya. Labelnya diambil dari judul kolom oleh `components/table-cards.tsx`; tabel yang harus tetap digeser memakai `<Table scroll>`.
- Jadwal Saya di HP menampilkan daftar sesi dan slot kosong lebih dulu; tabel minggu di bawahnya. Filter Akun, Catatan manual, Audit, dan Data Master langsung berlaku saat diubah.

### Spesifikasi Aplikasi (30 Des 2026), kelompok 1: aturan cepat
- **Bobot leaderboard (L2)**: GMV/jam 40, GPM 20, konversi 15, ketepatan 10, kehadiran vs jadwal 5, QC 10, laporan lengkap 0. Total wajib 100. Nilai bawaan lama di Sheets dianggap belum diatur dan diganti bobot baru; bobot yang sudah diubah manual tidak disentuh.
- **Tier fee freelance (T1–T8)**: Tier 1 Rp50.000, Tier 2 Rp60.000, Tier 3 Rp75.000; tanpa tier Rp75.000 dengan tanda "belum ada tier". Tier dan tarif host freelance selalu aktif hari Senin (kosong = Senin berikutnya). Mengubah nilai tarif yang sedang berjalan menutup tarif lama dan membuat tarif baru, jadi riwayat tetap ada. Koordinator boleh mengatur tier. Nama tier dan syarat saran naik tier di Pengaturan → Tier fee. Freelance dibayar sesuai jadwal; live lebih singkat dari 10 menit diberi catatan khusus di rincian bayar.
- **Lembur karyawan (B1–B4)**: Host Live hanya memperkirakan lembur (per menit, di atas batas mingguan brand utama; seluruh jam di hari libur nasional) dan mengirim pengingat untuk mengisi Talenta. Daftar host yang perlu mengisi Talenta ada di Pembayaran. Batas, libur nasional, dan tarif estimasi di Pengaturan → Lembur & transport karyawan.
- **Transport & makan Payday/Twindate (B5–B6)**: khusus karyawan, Rp50.000 + Rp25.000, satu pengajuan per tanggal. Transport otomatis kampanye dimatikan (bisa dinyalakan lagi di Pengaturan).
- **Foto profil (P1)**: Host/OP mengunggah foto sendiri di Profil; Admin/HR bisa mengganti atau menghapus. **Tanggal kontrak (P2)** hanya dirender untuk orang itu sendiri, Koordinator, Manager, dan Admin/HR.
- **Checklist (C1)**: daftar kesiapan sebelum live dihapus. Halaman checklist kini berisi laporan kendala dan serah terima; skor checklist OP memakai serah terima.

### Spesifikasi Aplikasi, kelompok 3: leaderboard dan kehadiran
- **Label Payday/Twindate (L3, L5)**: otomatis per sesi dari Kalender kampanye, tanggal Payday di Pengaturan (bawaan 25 dan 26 tiap bulan), dan Twindate tanggal kembar (12.12). Sesi lewat tengah malam tetap ikut tanggal mulai, tapi diberi label bila sebagian jamnya jatuh di hari event. Label tampil di daftar sesi dashboard dan tracker.
- **Filter "tanpa payday & twindate" (L4)**: di leaderboard (menghitung ulang peringkat) dan filter "Jenis live" dashboard. Tampilan awal tetap semua sesi; leaderboard yang dibekukan selalu memakai semua sesi.
- **Skor host (L7–L9)**: GPM = GMV / penonton × 1.000, konversi = pesanan / penonton (berlaku juga di dashboard). GMV/jam, GPM, dan konversi dibandingkan dulu dengan rata-rata platformnya, lalu digabung tertimbang jam live per platform. Poin = bobot × (nilai host / rata-rata platform) / 2, maksimal sebesar bobot. Ketepatan, kehadiran, laporan lengkap = bobot × persentase. QC belum ada datanya, jadi skor dinormalkan ke 100.
- **Kehadiran (K1–K3)**: kehadiran = sesi hadir / sesi terjadwal, izin disetujui dan tukar jadwal resmi tidak dihitung. Ketepatan hanya dari sesi yang dihadiri.

### Spesifikasi Aplikasi, kelompok 4: menu Finance & HR, alur bayaran

- **Menu (F1):** grup sidebar **Finance** (Rekap & Pengajuan Bayar, Transport & Makan, Penyesuaian, Slip & Unduhan) dan **HR** (`/hr/host`, `/hr/kontrak`, `/hr/tier`, `/hr/kehadiran`, `/hr/riwayat`). Menu HR terbuka untuk HR, Koordinator live, Manager, Super Admin; Finance tidak.
- **Alur status (FN2–FN4):** Draf → Diajukan → (Dikembalikan) → Disetujui → Dibayar, dipetakan dari status rinci yang sudah ada (`src/lib/domain/payment-tahap.ts`). Finance bisa **mengembalikan** pengajuan dengan catatan wajib (`returnRequest`): pengajuan jadi `ditolak`, periode kembali `direview`, pengaju diberi notifikasi `pembayaran_dikembalikan`.
- **Pengaju tidak bisa menyetujui pengajuannya sendiri** (Super Admin juga tidak), termasuk bila ia tercatat sebagai penandatangan, dan lewat jalur tanda tangan basah. Akun yang hanya HR tidak bisa menyetujui pembayaran.
- **FN6:** penyesuaian yang disetujui tetapi tanggalnya jatuh di periode yang sudah diajukan/dibayar masuk ke periode terbuka berikutnya (yang paling awal, jenis sama).
- **FN7:** host melihat slipnya sendiri hanya setelah pembayarannya berstatus Dibayar; pengelola tetap bisa melihat lebih dulu. Halaman Slip & Unduhan berisi slip per orang dan Excel per pengajuan.
- **HR2:** kontrak bisa diberi file (PDF/foto); cron harian mengirim pengingat 30 dan 7 hari sebelum kontrak habis (sekali per batas).
- **HR4/HR5:** rekap hadir/terlambat/izin/tanpa izin (izin menunggu dihitung terpisah) dan riwayat perubahan tarif, tier, kontrak, bayaran dari log audit (hanya-baca).

### Spesifikasi kelompok 2 (bagian tanpa file asli): status data, kunci, multi-host

- **Status data per sesi (`src/lib/domain/data-status.ts`, `live_reports.status_data`):** Sementara (isian host/OCR) → Terverifikasi (cocok dengan file bulk, selisih ≤1%) atau Selisih (>1%, angka file tetap dipakai, angka lama disimpan di `angka_sebelum_file`) → Final (minggu dikunci). Isian yang sebelumnya kosong hanya dilengkapi, bukan selisih.
- **`/dashboard/data` (Status Data & Kunci):** per brand per minggu: jumlah per status, daftar cek (selisih, hanya di laporan/OCR, tanpa laporan, baris file tanpa sesi), tombol "Sudah dicek" / "Tetapkan tanpa file", serta kunci/buka kunci minggu (tabel `data_locks`, buka kunci wajib alasan). Kunci ditolak selama masih ada yang perlu dicek. Hanya Koordinator dan Super Admin yang mengunci.
- **Impor:** baris di minggu yang dikunci tidak diterapkan; file video ditolak ("Ini data video, bukan data LIVE"); file dengan isi sama persis (`data_imports.hash_isi`, sha256) dilewati walau namanya berbeda; "-" tetap kosong; unggah ulang memperbarui sesi yang sama.
- **Bayar dari data final (F2):** pengaturan `bayar_wajib_final` (bawaan `tidak`). Bila `ya`, sesi yang minggunya belum dikunci tidak ikut dibayar.
- **Multi-host (H3):** penjualan, penonton, dan jam di leaderboard/dashboard per orang serta GMV per host di ROAS dibagi sesuai porsi jam di jadwal, lalu jam absen, lalu rata; leaderboard menandai "n sesi estimasi".
- **Status kerja (H5):** profil host/OP wajib karyawan (inhouse) atau freelance; `/hr/host` menandai akun yang kosong atau tidak sesuai peran.
- Menunggu file asli: deteksi otomatis 5 jenis file (Live List, Overview, Product List, Live Analysis, Core Stats), pemetaan kolom GMV final (L6), dan pasangan kolom kroscek OCR (O3).

### Spesifikasi kelompok 5: halaman ROAS live (Brief Fitur ROAS Live)

- **`/roas`:** ROAS live (GMV ÷ biaya dicentang), rasio biaya, total GMV, total biaya, dan daftar item dengan centang. Centang menghitung ulang di peramban tanpa memuat ulang (`src/lib/domain/roas-calc.ts`) dan tersimpan per pengguna (`users.roas_pilihan`). Di samping ROAS selalu tertulis item yang ikut dihitung. Item tanpa data menampilkan "Belum ada data"; tanpa centang ROAS "-".
- **Item:** gaji host karyawan, fee freelance (jam jadwal × tarif/tier), lembur karyawan (estimasi dari absen, batas mingguan dari semua sesi lalu dibagi ke sesi, libur nasional dihitung penuh sekali), transport & makan (pengajuan disetujui; Rp0 bila tidak ada), operasional studio (per bulan × hari periode ÷ hari bulan), iklan live (biaya iklan dari laporan + input manual), dan item tambahan yang dibuat Koordinator/Admin. Diskon & voucher tampil sebagai info, tidak masuk ROAS.
- **Filter:** periode, brand, platform, studio, tanpa Payday & Twindate.
- **Biaya manual (`/roas/biaya`):** tabel `roas_costs` (operasional/iklan/diskon/tambahan), item tambahan di pengaturan `roas_item_tambahan`, tarif lembur `tarif_lembur_estimasi`.
- **Gaji (`/hr/gaji`):** tabel `worker_salaries` dengan tanggal berlaku. Nominal gaji per orang dan ROAS per host hanya dikirim server ke Finance, HR, Super Admin, dan pengguna di pengaturan `gaji_boleh_lihat`; yang lain hanya menerima total gaji gabungan. Log audit gaji juga disembunyikan dari yang tidak berhak.
- GMV memakai laporan sesi terverifikasi; pemetaan kolom final (Shopee "Pesanan Siap Dikirim", TikTok "GMV LIVE") mengikuti impor Seller Center di kelompok 2.
