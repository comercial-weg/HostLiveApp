/**
 * Skema sesi per tanggal (Dokumen Revisi poin 10.2–10.3).
 * Modul murni tanpa akses database, aman dipakai di server maupun klien.
 *
 * Setiap brand punya template slot sendiri (Data Master → Template slot):
 *  - skema "reguler" (atau kosong): dipakai pada hari biasa, dicocokkan per hari (Senin–Minggu).
 *  - skema event (payday, double_date/twindate, ramadan, lainnya): dipakai pada tanggal yang
 *    masuk kalender kampanye berjenis sama. `hari_event` memilih hari ke-N event
 *    (1 = hari pertama), kosong/0 = setiap hari event. Brand yang belum punya template
 *    untuk event tersebut tetap memakai template reguler (+ slot tambahan kampanye).
 */

export const SKEMA: Record<string, { label: string; badge: string; tone: string }> = {
  reguler: { label: "Reguler", badge: "", tone: "" },
  payday: { label: "Payday", badge: "PAYDAY", tone: "bg-rose-600 text-white" },
  double_date: { label: "Twindate / double date", badge: "TWINDATE", tone: "bg-fuchsia-600 text-white" },
  ramadan: { label: "Ramadan", badge: "RAMADAN", tone: "bg-emerald-600 text-white" },
  lainnya: { label: "Event lainnya", badge: "EVENT", tone: "bg-violet-600 text-white" },
};

export const SKEMA_OPTS: [string, string][] = Object.entries(SKEMA).map(([k, v]) => [k, v.label]);

export const skemaOf = (t: { skema?: string | null }) => (t.skema || "reguler").trim() || "reguler";

type TemplateMin = {
  brand_id: string;
  hari: number | null | string;
  aktif: boolean;
  skema?: string | null;
  hari_event?: number | null;
};

type CampaignMin = { id: string; nama: string; jenis: string; tgl_mulai: string; tgl_selesai: string };

/** Hari dalam minggu (0 = Minggu) dari "YYYY-MM-DD". */
export function weekdayOf(date: string) {
  return new Date(date + "T00:00:00Z").getUTCDay();
}

const dayDiff = (a: string, b: string) =>
  Math.round((new Date(b + "T00:00:00Z").getTime() - new Date(a + "T00:00:00Z").getTime()) / 86_400_000);

/** Kampanye yang memuat tanggal tersebut, beserta hari ke-berapa dalam kampanye. */
export function eventOf<C extends CampaignMin>(date: string, campaigns: C[]): { camp: C; hariKe: number } | null {
  const camp = campaigns.find((c) => c.tgl_mulai <= date && date <= (c.tgl_selesai || c.tgl_mulai));
  return camp ? { camp, hariKe: dayDiff(camp.tgl_mulai, date) + 1 } : null;
}

const hariCocok = (t: TemplateMin, weekday: number) =>
  t.hari === null || t.hari === undefined || t.hari === "" || Number(t.hari) === weekday;

/**
 * Template yang berlaku untuk satu brand pada satu tanggal.
 * `pakaiEvent` true bila template event yang dipakai (slot tambahan kampanye
 * tidak ditambahkan lagi, karena skema event sudah lengkap).
 */
export function templatesForDate<T extends TemplateMin, C extends CampaignMin>(
  templates: T[],
  campaigns: C[],
  brandId: string,
  date: string,
) {
  const weekday = weekdayOf(date);
  const mine = templates.filter((t) => t.brand_id === brandId && t.aktif);
  const ev = eventOf(date, campaigns);
  if (ev) {
    const evTpl = mine.filter((t) => skemaOf(t) === ev.camp.jenis);
    if (evTpl.length) {
      const exact = evTpl.filter((t) => Number(t.hari_event ?? 0) === ev.hariKe);
      const pool = exact.length ? exact : evTpl.filter((t) => !Number(t.hari_event ?? 0));
      const chosen = pool.filter((t) => hariCocok(t, weekday));
      if (chosen.length) return { templates: chosen, ev, skema: ev.camp.jenis, pakaiEvent: true };
    }
  }
  return {
    templates: mine.filter((t) => skemaOf(t) === "reguler" && hariCocok(t, weekday)),
    ev,
    skema: "reguler",
    pakaiEvent: false,
  };
}
