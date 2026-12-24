/**
 * Tabel jadwal keseluruhan (Dokumen Revisi poin 10): satu minggu satu brand,
 * blok per platform, baris = jam sesi (HOST/OP), kolom = tanggal, seperti sheet tim.
 * Murni dari data yang sudah dimuat; dipakai halaman /jadwal dan ekspor Excel.
 */
import type { Row } from "../db/schema";
import type { Lookups } from "./common";
import { overlaps } from "./common";
import { slotKelas, type SlotKelas } from "./slot";
import { SKEMA, eventOf, weekdayOf } from "./skema";
import { addDays, fmtDate, fmtTime, namaHari, wibParts } from "../time";

export type GridPerson = {
  assignmentId: string;
  userId: string;
  nama: string;
  porsi: number | null;
  /** Label sesi lain yang bertabrakan (orang yang sama, jam yang sama), atau "". */
  bentrok: string;
  cocok: boolean;
  /** Ditugaskan setelah jadwal terbit (perubahan yang perlu diperhatikan host/OP). */
  baru: boolean;
};

export type GridSlot = {
  session: Row<"live_sessions">;
  kelas: SlotKelas;
  hosts: GridPerson[];
  ops: GridPerson[];
  butuhHost: number;
  butuhOp: number;
  cocok: boolean;
};

export type GridRow = {
  key: string;
  mulai: string;
  selesai: string;
  lintasMalam: boolean;
  adaOp: boolean;
  /** Jam ini hanya ada di tanggal event (mis. sesi rapat Payday): ditaruh di kelompok terpisah. */
  khususEvent: boolean;
  cells: Record<string, GridSlot[]>;
};

export type GridBlock = { platformId: string; nama: string; rows: GridRow[] };

export type GridDay = {
  date: string;
  hari: string;
  label: string;
  today: boolean;
  weekend: boolean;
  event: { badge: string; tone: string; nama: string; hariKe: number; jenis: string } | null;
};

export type Grid = {
  days: GridDay[];
  blocks: GridBlock[];
  slots: GridSlot[];
  ringkas: Record<SlotKelas, number> & { total: number; terisi: number; bentrok: number; cocok: number; baru: number };
};

const isActive = (a: Row<"session_assignments">) => a.status !== "batal" && a.status !== "diganti";

export function buildGrid(opts: {
  L: Lookups;
  monday: string;
  today: string;
  /** Sesi minggu ini untuk brand terpilih (boleh sudah difilter platform). */
  sessions: Row<"live_sessions">[];
  /** Semua sesi (semua brand) untuk deteksi bentrok. */
  allSessions: Row<"live_sessions">[];
  assignments: Row<"session_assignments">[];
  campaigns: Row<"campaigns">[];
  cari?: string;
  /** Waktu terbit minggu ini; penugasan sesudahnya ditandai "baru". */
  publishedAt?: string;
}): Grid {
  const { L, monday, today, campaigns } = opts;
  const cari = (opts.cari ?? "").trim().toLowerCase();
  const days: GridDay[] = Array.from({ length: 7 }, (_, i) => {
    const date = addDays(monday, i);
    const wd = weekdayOf(date);
    const ev = eventOf(date, campaigns);
    const sk = ev ? SKEMA[ev.camp.jenis] ?? SKEMA.lainnya : null;
    return {
      date,
      hari: namaHari(wd),
      label: fmtDate(date).replace(/ \d{4}$/, ""),
      today: date === today,
      weekend: wd === 0 || wd === 6,
      event: ev && sk ? { badge: sk.badge || "EVENT", tone: sk.tone || "bg-violet-600 text-white", nama: ev.camp.nama, hariKe: ev.hariKe, jenis: ev.camp.jenis } : null,
    };
  });

  // Bentrok: orang yang sama di dua sesi yang beririsan (brand/platform apa pun).
  const sMap = new Map(opts.allSessions.map((s) => [s.id, s]));
  const lo = addDays(monday, -1);
  const hi = addDays(monday, 7);
  const byUser = new Map<string, { a: Row<"session_assignments">; s: Row<"live_sessions"> }[]>();
  for (const a of opts.assignments) {
    if (!isActive(a)) continue;
    const s = sMap.get(a.session_id);
    if (!s || s.status === "batal" || s.tanggal < lo || s.tanggal > hi) continue;
    byUser.set(a.user_id, [...(byUser.get(a.user_id) ?? []), { a, s }]);
  }
  const bentrokOf = (a: Row<"session_assignments">) => {
    const s = sMap.get(a.session_id)!;
    const other = (byUser.get(a.user_id) ?? []).find(
      (x) => x.a.id !== a.id && x.s.id !== s.id && overlaps(x.s.mulai_at, x.s.selesai_at, s.mulai_at, s.selesai_at),
    );
    return other ? `${L.brandName(other.s.brand_id)} · ${L.platformName(other.s.platform_id)} ${fmtTime(other.s.mulai_at)}–${fmtTime(other.s.selesai_at)}` : "";
  };

  const asgBySession = new Map<string, Row<"session_assignments">[]>();
  for (const a of opts.assignments) if (isActive(a)) asgBySession.set(a.session_id, [...(asgBySession.get(a.session_id) ?? []), a]);

  const person = (a: Row<"session_assignments">): GridPerson => {
    const nama = L.userName(a.user_id);
    const full = L.user.get(a.user_id)?.nama_lengkap ?? "";
    return {
      assignmentId: a.id, userId: a.user_id, nama, porsi: a.porsi_jam ?? null, bentrok: bentrokOf(a),
      cocok: !!cari && (nama.toLowerCase().includes(cari) || full.toLowerCase().includes(cari)),
      baru: !!opts.publishedAt && a.created_at > opts.publishedAt,
    };
  };

  const slots: GridSlot[] = opts.sessions
    .filter((s) => s.status !== "batal")
    .sort((a, b) => a.mulai_at.localeCompare(b.mulai_at))
    .map((s) => {
      const asg = asgBySession.get(s.id) ?? [];
      const hosts = asg.filter((a) => a.peran === "host").map(person);
      const ops = asg.filter((a) => a.peran === "op").map(person);
      return {
        session: s, kelas: slotKelas(s, hosts.length, ops.length), hosts, ops,
        butuhHost: s.butuh_host ?? 1, butuhOp: s.butuh_op ?? 0,
        cocok: [...hosts, ...ops].some((p) => p.cocok),
      };
    });

  // Blok per platform, urutan platform mengikuti master data.
  const order = new Map(L.platforms.map((p, i) => [p.id, i]));
  const platformIds = [...new Set(slots.map((x) => x.session.platform_id))].sort((a, b) => (order.get(a) ?? 99) - (order.get(b) ?? 99));
  const blocks: GridBlock[] = platformIds.map((pid) => {
    const rows = new Map<string, GridRow>();
    for (const x of slots.filter((y) => y.session.platform_id === pid)) {
      const mulai = fmtTime(x.session.mulai_at);
      const selesai = fmtTime(x.session.selesai_at);
      const key = `${wibParts(x.session.mulai_at).time}-${wibParts(x.session.selesai_at).time}`;
      const r = rows.get(key) ?? {
        key, mulai, selesai, adaOp: false, khususEvent: false, cells: {},
        lintasMalam: wibParts(x.session.selesai_at).date !== wibParts(x.session.mulai_at).date && wibParts(x.session.selesai_at).time !== "00:00",
      };
      r.cells[x.session.tanggal] = [...(r.cells[x.session.tanggal] ?? []), x];
      if (x.butuhOp > 0 || x.ops.length) r.adaOp = true;
      rows.set(key, r);
    }
    const eventDates = new Set(days.filter((d) => d.event).map((d) => d.date));
    for (const r of rows.values()) r.khususEvent = Object.keys(r.cells).every((d) => eventDates.has(d)) && eventDates.size < 7;
    return {
      platformId: pid,
      nama: L.platformName(pid),
      rows: [...rows.values()].sort((a, b) => Number(a.khususEvent) - Number(b.khususEvent) || a.key.localeCompare(b.key)),
    };
  });

  const ringkas = { lengkap: 0, tanpa_op: 0, tanpa_host: 0, kosong: 0, batal: 0, total: slots.length, terisi: 0, bentrok: 0, cocok: 0, baru: 0 };
  for (const x of slots) {
    ringkas[x.kelas]++;
    if (x.kelas === "lengkap" || x.kelas === "tanpa_op") ringkas.terisi++;
    if ([...x.hosts, ...x.ops].some((p) => p.bentrok)) ringkas.bentrok++;
    if (x.cocok) ringkas.cocok++;
    if ([...x.hosts, ...x.ops].some((p) => p.baru)) ringkas.baru++;
  }
  return { days, blocks, slots, ringkas };
}

/** Teks satu orang untuk sel sheet/Excel: "Cella (2j)". */
export function personText(p: GridPerson) {
  return p.porsi ? `${p.nama} (${p.porsi.toLocaleString("id-ID")}j)` : p.nama;
}
