/**
 * Skema database (Google Sheets). Satu tabel ERD = satu tab di spreadsheet.
 * Baris pertama setiap tab adalah header kolom.
 *
 * Kolom standar (id, created_at, updated_at, created_by, deleted_at) otomatis
 * ditambahkan ke setiap tabel, sesuai catatan ERD.
 *
 * Tipe kolom dipakai untuk mengubah teks di sheet menjadi nilai JS:
 *   s = string, n = number, b = boolean, j = JSON, t = timestamp ISO (string)
 */
export type ColType = "s" | "n" | "b" | "j" | "t";

type Cols = Record<string, ColType>;

export const BASE_COLUMNS: Cols = {
  id: "s",
  created_at: "t",
  updated_at: "t",
  created_by: "s",
  deleted_at: "t",
};

/** Tabel tanpa kolom update/hapus (append-only). */
export const APPEND_ONLY = new Set(["audit_logs"]);

export const TABLES = {
  // ── A. Akun dan master data ────────────────────────────────────────────
  users: {
    nama_lengkap: "s", nama_panggilan: "s", no_wa: "s", email: "s",
    password_hash: "s", status: "s", last_login: "t",
    // Brief UI/UX 5C: tema pilihan pengguna (standar/pink/biru/mono), tersimpan di akun.
    tema: "s",
    // Brief ROAS bagian 4.7: item biaya yang dicentang di halaman ROAS (JSON), per pengguna.
    roas_pilihan: "s",
  },
  roles: { kode: "s", nama: "s" },
  user_roles: { user_id: "s", role_id: "s" },
  user_brand_access: { user_id: "s", brand_id: "s", boleh_dijadwalkan: "b" },
  worker_profiles: {
    user_id: "s", jenis: "s", status_kerja: "s", jenis_kelamin: "s",
    tanggal_lahir: "s", domisili: "s", bank: "s", no_rekening: "s",
    nama_rekening: "s", npwp: "s", foto_profil: "s", kontak_darurat: "s",
    device_id_terdaftar: "s", batas_jam_mingguan: "n",
  },
  // akun_marketplace: Spesifikasi bagian 5 — Shopee "User Id" / TikTok "ID Kreator" milik brand (pisahkan koma).
  brands: { nama: "s", kategori: "s", mode_kepatuhan: "s", logo_url: "s", aktif: "b", akun_marketplace: "s" },
  platforms: { nama: "s", kode: "s", aturan_khusus: "s", aktif: "b" },
  studios: { nama: "s", alamat: "s", lat: "n", lng: "n", radius_meter: "n", aktif: "b" },
  products: { brand_id: "s", sku: "s", nama: "s", harga_min: "n", harga_max: "n", aktif: "b" },
  signatories: {
    jenis_dokumen: "s", brand_id: "s", urutan: "n", peran_ttd: "s",
    user_id: "s", nama: "s", jabatan: "s", aktif: "b",
  },
  app_settings: { kunci: "s", nilai: "s", keterangan: "s" },
  integration_accounts: {
    brand_id: "s", platform_id: "s", shop_id: "s", access_token: "s",
    refresh_token: "s", izin_livestream: "s", status: "s", terakhir_sinkron_at: "t",
  },
  data_imports: {
    jenis: "s", file_url: "s", jumlah_baris: "n", baris_berhasil: "n",
    baris_gagal: "n", catatan_error: "j", diimpor_oleh: "s",
    // Spesifikasi U9: sidik isi file (sha256) agar file yang sama persis tidak diimpor dua kali.
    hash_isi: "s", brand_id: "s", platform_id: "s",
    // Spesifikasi U8: jenis file mentah, minggu (Senin), periode isi file, status diterima/ditolak, nama file.
    jenis_file: "s", minggu: "s", periode_dari: "s", periode_sampai: "s", status_file: "s", nama_file: "s",
  },
  // Spesifikasi D1: koordinator mengunci data satu brand untuk satu minggu (Senin) → data final.
  data_locks: { brand_id: "s", minggu: "s", dikunci_oleh: "s", dikunci_at: "t", dibuka_oleh: "s", dibuka_at: "t", alasan_buka: "s" },

  // ── B. Rekrutmen dan kontrak ───────────────────────────────────────────
  job_openings: { brand_id: "s", posisi: "s", jenis: "s", kuota: "n", status: "s", link_publik: "s" },
  candidates: {
    opening_id: "s", nama: "s", nik_hash: "s", no_wa: "s", email: "s", domisili: "s",
    sosmed: "s", pengalaman: "s", ketersediaan: "j", status: "s", sumber: "s",
    persetujuan_data_at: "t",
  },
  candidate_documents: { candidate_id: "s", jenis: "s", file_url: "s", terverifikasi: "b" },
  recruitment_stages: {
    candidate_id: "s", tahap: "s", jadwal: "t", penilai_id: "s", skor_total: "n",
    hasil: "s", catatan: "s", rekaman_url: "s",
  },
  stage_scores: { stage_id: "s", kriteria: "s", skor: "n" },
  contracts: {
    user_id: "s", jenis: "s", brand_ids: "j", tarif_awal: "n", mulai: "s", selesai: "s",
    file_pdf: "s", ditandatangani_at: "t", status: "s",
    // Spesifikasi HR2: ref pengingat yang sudah dikirim (dicatat sebelum kirim agar tidak dobel).
    pengingat_terkirim: "s",
  },

  // ── C. Onboarding dan knowledge ────────────────────────────────────────
  knowledge_articles: {
    kategori: "s", brand_id: "s", judul: "s", status: "s", wajib_baca: "b",
    pemilik_id: "s", tanggal_tinjau: "s", current_version_id: "s", tags: "s",
  },
  article_versions: {
    article_id: "s", nomor_versi: "n", isi: "s", catatan_perubahan: "s",
    diterbitkan_oleh: "s", diterbitkan_at: "t",
  },
  article_acknowledgements: { version_id: "s", user_id: "s", dibaca_at: "t" },
  onboarding_modules: { role: "s", brand_id: "s", article_id: "s", urutan: "n", wajib: "b" },
  onboarding_progress: { user_id: "s", module_id: "s", selesai_at: "t" },
  quiz_questions: { brand_id: "s", pertanyaan: "s", pilihan: "j", jawaban_benar: "s", aktif: "b" },
  quiz_attempts: { user_id: "s", brand_id: "s", skor: "n", lulus: "b", mulai_at: "t", selesai_at: "t" },
  certifications: { user_id: "s", brand_id: "s", diterbitkan_at: "t", berlaku_sampai: "s", status: "s" },

  // ── D. Jadwal ──────────────────────────────────────────────────────────
  slot_templates: {
    brand_id: "s", platform_id: "s", studio_id: "s", hari: "n", jam_mulai: "s",
    jam_selesai: "s", butuh_host: "n", butuh_op: "n", aktif: "b",
    // Revisi poin 10: skema sesi (reguler | payday | double_date | ramadan | lainnya; kosong = reguler)
    // dan hari ke-N event (kosong/0 = setiap hari event). Hari kosong = setiap hari.
    skema: "s", hari_event: "n",
  },
  campaigns: {
    nama: "s", jenis: "s", tgl_mulai: "s", tgl_selesai: "s",
    slot_tambahan: "j", transport_aktif: "b",
  },
  schedule_weeks: {
    brand_id: "s", tgl_mulai_minggu: "s", status: "s", catatan_revisi: "s",
    approved_by: "s", approved_at: "t", published_at: "t",
  },
  live_sessions: {
    week_id: "s", brand_id: "s", platform_id: "s", studio_id: "s", campaign_id: "s",
    tanggal: "s", mulai_at: "t", selesai_at: "t", butuh_host: "n", butuh_op: "n",
    status: "s", keputusan_slot_kosong: "s", alasan_kosong: "s", disetujui_brand_oleh: "s",
  },
  session_assignments: {
    session_id: "s", user_id: "s", peran: "s", status: "s",
    durasi_bayar_menit: "n", menit_terlambat: "n", terverifikasi: "b",
    // Revisi poin 10: porsi jam untuk sesi multi-host, mis. "Cella(2) + April(1)". Kosong = penuh.
    porsi_jam: "n",
  },
  availability: {
    user_id: "s", minggu: "s", tanggal: "s", jam_mulai: "s", jam_selesai: "s", preferensi: "s",
  },
  leave_requests: {
    user_id: "s", jenis: "s", assignment_id: "s", tgl_mulai: "s", tgl_selesai: "s",
    alasan: "s", bukti_url: "s", status: "s", approver_id: "s",
  },
  swap_requests: {
    from_assignment_id: "s", to_assignment_id: "s", to_user_id: "s", status: "s",
    disetujui_rekan_at: "t", approver_id: "s",
  },
  rule_violations: {
    assignment_id: "s", session_id: "s", user_id: "s", aturan: "s", pesan: "s",
    tingkat: "s", alasan_pengecualian: "s", disetujui_oleh: "s",
  },

  // ── E. Operasional live ────────────────────────────────────────────────
  attendance_logs: {
    assignment_id: "s", jenis: "s", foto_url: "s", foto_hash: "s", lat: "n", lng: "n",
    jarak_meter: "n", waktu_server: "t", device_id: "s", status: "s", menit_selisih: "n",
    kode_unik: "s", is_manual: "b", alasan_manual: "s", bukti_manual_url: "s",
    dicatat_oleh: "s", disetujui_oleh: "s", aktif: "b",
  },
  live_reports: {
    session_id: "s", diisi_oleh: "s", dikonfirmasi_oleh: "s", mulai_aktual: "t",
    selesai_aktual: "t", views: "n", penonton_unik: "n", peak_viewers: "n",
    avg_concurrent: "n", avg_watch_detik: "n", penonton_1menit: "n", tayangan_feed: "n",
    sumber_trafik: "j", likes: "n", komentar: "n", share: "n", follower_baru: "n",
    impresi_produk: "n", klik_produk: "n", produk_dipin: "n", produk_dijelaskan: "n",
    add_to_cart: "n", pesanan: "n", pembeli: "n", item_terjual: "n", gmv: "n",
    gmv_setelah_batal: "n", biaya_iklan: "n", voucher_diklaim: "n", voucher_dipakai: "n",
    jumlah_flash_sale: "n", menit_gangguan: "n", jumlah_peringatan: "n",
    ada_screenshot: "b", catatan: "s", catatan_verifikasi: "s", status: "s",
    diajukan_at: "t", verified_by: "s", verified_at: "t", anomali: "j", sumber: "s",
    terlambat: "b",
    // Revisi #7: { field: nilai_ocr } untuk isian yang nilai akhirnya sama dengan hasil baca foto dashboard (audit).
    ocr_fields: "j",
    // Spesifikasi O1/O2/D1: sementara (OCR/isian host) → selisih | terverifikasi (dicek file) → final (dikunci).
    status_data: "s",
    // Angka laporan sebelum ditimpa file bulk (untuk kroscek koordinator saat selisih).
    angka_sebelum_file: "j",
  },
  live_report_products: { report_id: "s", product_id: "s", peringkat: "n", qty: "n", gmv: "n" },
  live_events: { session_id: "s", jenis: "s", product_id: "s", waktu: "t", user_id: "s" },
  report_evidence: { report_id: "s", file_url: "s", diunggah_oleh: "s" },
  platform_incidents: {
    brand_id: "s", platform_id: "s", session_id: "s", user_id: "s", jenis: "s",
    keterangan: "s", bukti_url: "s", tanggal: "s",
  },
  prelive_checklists: {
    session_id: "s", diisi_oleh: "s", jenis: "s", item: "j", kendala: "s",
    equipment_id: "s", status: "s", selesai_at: "t",
  },
  studio_equipment: { studio_id: "s", jenis: "s", nama: "s", kode: "s", kondisi: "s", catatan: "s" },
  api_sync_logs: {
    integration_account_id: "s", live_id_platform: "s", session_id: "s",
    data_mentah: "j", status: "s", waktu: "t",
  },

  // ── F. Pembayaran ──────────────────────────────────────────────────────
  rate_cards: {
    peran: "s", status_kerja: "s", brand_id: "s", jenis_jam: "s", satuan: "s",
    nilai: "n", berlaku_mulai: "s", berlaku_sampai: "s",
    // Revisi #19: "" = semua tier; "1"/"2"/"3" = tier fee host freelance.
    tier: "s",
  },
  // Revisi #19: riwayat tier fee host freelance per akun (yang berlaku = berlaku_mulai terbaru ≤ tanggal sesi).
  worker_tiers: { user_id: "s", tier: "s", berlaku_mulai: "s", catatan: "s" },
  payment_periods: {
    jenis: "s", tgl_mulai: "s", tgl_selesai: "s", cutoff_at: "t", status: "s",
  },
  payment_requests: {
    period_id: "s", brand_id: "s", jenis: "s", nomor_dokumen: "s", revisi: "n",
    total: "n", status: "s", diajukan_oleh: "s", diajukan_at: "t", catatan_tolak: "s",
    // Revisi poin 5: jalur approval ("sistem" | "basah"; kosong = sistem) dan berkas form bertanda tangan basah.
    jalur_approval: "s", berkas_ttd: "s",
  },
  payment_items: {
    request_id: "s", period_id: "s", user_id: "s", assignment_id: "s", rate_id: "s",
    jenis_jam: "s", jam_atau_hari: "n", tarif: "n", nominal: "n", adjustment_id: "s",
    keterangan: "s", status_konfirmasi_host: "s", batal: "b",
    brand_id: "s", tanggal: "s",
  },
  payment_approvals: {
    request_id: "s", urutan: "n", signatory_id: "s", user_id: "s", nama_snapshot: "s",
    jabatan_snapshot: "s", peran_ttd: "s", keputusan: "s", catatan: "s", waktu: "t",
    // Revisi poin 5: "sistem" | "basah" (kosong = sistem).
    jalur: "s",
  },
  payment_proofs: { request_id: "s", user_id: "s", file_url: "s", tanggal_bayar: "s", diunggah_oleh: "s" },
  // Brief ROAS: gaji bulanan host karyawan (rahasia: hanya Finance/HR/yang diberi izin).
  worker_salaries: { user_id: "s", gaji_bulanan: "n", berlaku_mulai: "s", catatan: "s" },
  // Brief ROAS: biaya yang diisi manual. jenis = operasional | iklan | diskon | tambahan.
  // kode = komponen (listrik/internet/cuci_ac/perawatan) atau kode item tambahan.
  roas_costs: {
    jenis: "s", kode: "s", brand_id: "s", platform_id: "s", studio_id: "s",
    mulai: "s", selesai: "s", nominal: "n", keterangan: "s",
  },
  adjustments: {
    nomor: "s", user_id: "s", jenis: "s", assignment_id: "s", report_id: "s", request_id: "s",
    period_id: "s", nilai_jam: "n", nilai_rupiah: "n", alasan: "s", bukti_url: "s",
    status: "s", pengaju_id: "s", approver_id: "s", approved_at: "t", membatalkan_id: "s",
  },

  // ── G. Sistem dan analitik ─────────────────────────────────────────────
  notification_templates: { kode: "s", kanal: "s", judul: "s", isi: "s", id_template_wa: "s", aktif: "b" },
  notifications: {
    user_id: "s", template_kode: "s", kanal: "s", judul: "s", isi: "s", link: "s",
    payload: "j", status: "s", dikirim_at: "t", dibaca_at: "t",
  },
  generated_documents: {
    jenis: "s", nomor: "s", sumber_tabel: "s", sumber_id: "s", file_pdf: "s",
    kode_verifikasi: "s", dibuat_at: "t",
  },
  audit_logs: {
    aktor_id: "s", entitas: "s", entitas_id: "s", aksi: "s",
    data_sebelum: "j", data_sesudah: "j", waktu: "t", ip: "s",
  },
  kpi_targets: { brand_id: "s", platform_id: "s", slot: "s", metrik: "s", target: "n", periode: "s" },
  leaderboard_snapshots: {
    periode: "s", brand_id: "s", user_id: "s", peran: "s", skor: "n", peringkat: "n", komponen: "j",
  },
  qc_scorecards: { session_id: "s", user_id: "s", penilai_id: "s", skor: "j", catatan_coaching: "s" },
  person_performance_daily: {
    tanggal: "s", user_id: "s", peran: "s", brand_id: "s", platform_id: "s",
    jumlah_sesi: "n", menit_terjadwal: "n", menit_aktual: "n", views: "n", gmv: "n",
    pesanan: "n", tepat_waktu: "n", terlambat: "n", menit_terlambat: "n",
    pulang_awal: "n", tidak_hadir: "n", izin: "n", sakit: "n", libur: "n",
    tukar_shift: "n", ambil_slot_kosong: "n", laporan_tepat_waktu: "n",
    laporan_dikembalikan: "n", checklist_lengkap: "n", pemakaian_manual: "n",
  },
} as const satisfies Record<string, Cols>;

export type TableName = keyof typeof TABLES;

type TsOf<T extends ColType> = T extends "n"
  ? number | null
  : T extends "b"
    ? boolean
    : T extends "j"
      ? unknown
      : string;

type BaseRow = {
  id: string;
  created_at: string;
  updated_at: string;
  created_by: string;
  deleted_at: string;
};

export type Row<T extends TableName> = BaseRow & {
  -readonly [K in keyof (typeof TABLES)[T]]: TsOf<(typeof TABLES)[T][K] & ColType>;
};

export function columnsOf(table: TableName): Cols {
  return { ...BASE_COLUMNS, ...(TABLES[table] as Cols) };
}

export function headerOf(table: TableName): string[] {
  return Object.keys(columnsOf(table));
}
