/**
 * Definisi kartu KPI dashboard (Dokumen Revisi poin 11.1). Modul murni, aman
 * dipakai di server dan klien. Nama metrik Shopee dan TikTok diseragamkan:
 * "Penjualan" (Shopee) = GMV, "Penonton" = Views, dan seterusnya.
 */
export type KpiFormat = "rupiah" | "angka" | "persen" | "jam" | "detik";

export type KpiDef = { key: string; label: string; format: KpiFormat; def: string };

export const KPI_DEFS: KpiDef[] = [
  { key: "impresi_live", label: "Live Impression", format: "angka", def: "Berapa kali live tampil di feed/beranda (Tayangan live di feed)." },
  { key: "viewers", label: "Viewers", format: "angka", def: "Penonton unik: jumlah akun berbeda yang menonton." },
  { key: "views", label: "Views", format: "angka", def: "Total tayangan live (Shopee: Penonton; TikTok: LIVE views)." },
  { key: "likes", label: "Likes", format: "angka", def: "Jumlah suka selama live." },
  { key: "komentar", label: "Comments", format: "angka", def: "Jumlah komentar selama live." },
  { key: "share", label: "Shares", format: "angka", def: "Jumlah live dibagikan." },
  { key: "engagement", label: "Live Engagement", format: "angka", def: "Likes + Comments + Shares." },
  { key: "er", label: "ER%", format: "persen", def: "Live Engagement ÷ Views." },
  { key: "follower", label: "New Followers", format: "angka", def: "Follower baru yang didapat selama live." },
  { key: "avd", label: "AVD", format: "detik", def: "Rata-rata durasi tonton per penonton (rata-rata antarsesi yang mengisi)." },
  { key: "jam", label: "Duration", format: "jam", def: "Total jam live (jam aktual dari laporan; bila kosong, jam jadwal)." },
  { key: "ttr", label: "TTR%", format: "persen", def: "Tap-through rate: Views ÷ Live Impression." },
  { key: "impresi", label: "Product Impression", format: "angka", def: "Berapa kali produk ditampilkan ke penonton." },
  { key: "klik", label: "Product Click", format: "angka", def: "Jumlah klik produk." },
  { key: "gmv", label: "GMV", format: "rupiah", def: "Nilai penjualan dari live (Shopee: Penjualan; TikTok: GMV/attributed GMV)." },
  { key: "gmv_jam", label: "GMV per Hour", format: "rupiah", def: "GMV ÷ Duration." },
  { key: "gpm", label: "GPM", format: "rupiah", def: "GMV per 1.000 Views." },
  { key: "aov", label: "ATV", format: "rupiah", def: "Average transaction value: GMV ÷ Transaction." },
  { key: "pesanan", label: "Transaction", format: "angka", def: "Jumlah pesanan." },
  { key: "pembeli", label: "Buyers", format: "angka", def: "Jumlah pembeli unik." },
  { key: "items", label: "Unit Sold", format: "angka", def: "Jumlah unit produk terjual." },
  { key: "ctr", label: "CTR Product%", format: "persen", def: "Product Click ÷ Product Impression." },
  { key: "co_rate", label: "CO Rate%", format: "persen", def: "Checkout rate: Transaction ÷ Product Click." },
];

/** Empat angka utama (Brief UI/UX D4). */
export const KPI_UTAMA = ["gmv", "gmv_jam", "jam", "konversi"] as const;

export const KPI_KONVERSI: KpiDef = { key: "konversi", label: "Konversi", format: "persen", def: "Pembeli ÷ Views (sama dengan dashboard lama)." };

/** Metrik yang bisa dipilih untuk grafik breakdown per hari. */
export const BREAKDOWN_METRIK = ["gmv", "gmv_jam", "views", "pesanan", "pembeli", "items", "engagement", "er", "ctr", "co_rate", "aov", "jam"] as const;

export const kpiDef = (key: string) => KPI_DEFS.find((k) => k.key === key) ?? (key === "konversi" ? KPI_KONVERSI : undefined);

/** Jenis live (filter "Live Type"): hari biasa atau jenis kampanye. */
export const JENIS_LIVE: [string, string][] = [
  ["reguler", "Tanpa payday & twindate"],
  ["event", "Payday & twindate saja"],
  ["biasa", "Hari biasa (tanpa kampanye)"],
  ["kampanye", "Semua kampanye"],
  ["payday", "Payday"],
  ["double_date", "Twindate / double date"],
  ["ramadan", "Ramadan"],
  ["lainnya", "Event lainnya"],
];
