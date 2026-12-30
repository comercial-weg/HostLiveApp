import { perluKeputusan, slotKelas, type SlotKelas } from "./slot";
import { templatesForDate } from "./skema";
import "server-only";
import {
  Actor, Row, RuleError, all, find, findOrThrow, insert, insertMany, serialize, update, updateWhere, where,
} from "../db";
import { getSettings, parseRange } from "../settings";
import { addDays, mondayOf, sessionRange, todayWib, wibParts, fmtDate, fmtRange } from "../time";
import { notify, usersWithRole } from "../notify";
import { Lookups, loadLookups, overlaps, sessionLabel, sessionMinutes, workerKind } from "./common";

/**
 * M3 Jadwal. Slot jadwal (live_sessions) adalah induk absensi, tracker, dan
 * pembayaran. Satu baris session_assignments = satu orang di satu sesi.
 */

export const INACTIVE_ASSIGNMENT = new Set(["batal", "diganti"]);
export const isActiveAssignment = (a: Row<"session_assignments">) => !INACTIVE_ASSIGNMENT.has(a.status);

export const KEPUTUSAN_SLOT = {
  cari_freelance: "Terus dicarikan freelance",
  lembur_inhouse: "Diisi host in-house (lembur)",
  pindah_jam: "Jam slot dipindah",
  dikosongkan: "Dikosongkan (perlu persetujuan Brand Approval)",
} as const;

export type Violation = { aturan: string; pesan: string };
export type CheckResult = { errors: string[]; warnings: Violation[] };

/** Bentuk satu entri slot_tambahan kampanye (JSON di sheet campaigns). */
export type SlotTambahan = {
  brand_id?: string;
  platform_id?: string;
  studio_id?: string;
  jam_mulai: string;
  jam_selesai: string;
  butuh_host?: number;
  butuh_op?: number;
};

// ── Minggu jadwal ──────────────────────────────────────────────────────────

export async function findWeek(brandId: string, monday: string) {
  return (await where("schedule_weeks", (w) => w.brand_id === brandId && w.tgl_mulai_minggu === monday))[0];
}

type TemplateRow = Row<"slot_templates">;
type CampaignRow = Row<"campaigns">;

/** Baris slot (tanpa week_id) untuk satu brand pada satu tanggal, mengikuti skema tanggal itu (poin 10). */
export function sessionRowsForDate(brandId: string, date: string, templates: TemplateRow[], campaigns: CampaignRow[]) {
  const pick = templatesForDate(templates, campaigns, brandId, date);
  const camp = pick.ev?.camp;
  const rows: Partial<Row<"live_sessions">>[] = pick.templates
    .slice()
    .sort((a, b) => a.jam_mulai.localeCompare(b.jam_mulai))
    .map((t) => ({
      brand_id: brandId, platform_id: t.platform_id, studio_id: t.studio_id,
      campaign_id: camp?.id ?? "", tanggal: date, ...sessionRange(date, t.jam_mulai, t.jam_selesai),
      butuh_host: t.butuh_host ?? 1, butuh_op: t.butuh_op ?? 0, status: "kosong",
    }));
  if (camp && !pick.pakaiEvent) {
    // Brand tanpa template event: template reguler + slot tambahan kampanye.
    // Entri bisa berupa objek SlotTambahan atau teks "22:00-02:00" (form Data Master).
    const brandTpl = templates.filter((t) => t.brand_id === brandId && t.aktif);
    const extra = ((Array.isArray(camp.slot_tambahan) ? camp.slot_tambahan : []) as (SlotTambahan | string)[])
      .map((x) => {
        if (typeof x !== "string") return x;
        const [jam_mulai, jam_selesai] = x.split("-").map((v) => v.trim());
        return jam_mulai && jam_selesai ? { jam_mulai, jam_selesai } : null;
      })
      .filter(Boolean) as SlotTambahan[];
    for (const x of extra) {
      if (x.brand_id && x.brand_id !== brandId) continue;
      const platforms = x.platform_id ? [x.platform_id] : [...new Set(pick.templates.map((t) => t.platform_id))];
      for (const p of platforms) {
        const studio = x.studio_id || pick.templates.find((t) => t.platform_id === p)?.studio_id || "";
        const opAllowed = brandTpl.some((t) => t.butuh_op && t.butuh_op > 0);
        rows.push({
          brand_id: brandId, platform_id: p, studio_id: studio, campaign_id: camp.id,
          tanggal: date, ...sessionRange(date, x.jam_mulai, x.jam_selesai),
          butuh_host: x.butuh_host ?? 1, butuh_op: opAllowed ? (x.butuh_op ?? 0) : 0, status: "kosong",
        });
      }
    }
  }
  return { rows, skema: pick.skema, ev: pick.ev };
}

export async function generateWeekDraft(brandId: string, monday: string, actor: Actor) {
  monday = mondayOf(monday);
  return serialize(`week:${brandId}`, async () => {
    if (await findWeek(brandId, monday)) throw new RuleError("Jadwal minggu ini sudah ada.");
    const [templates, campaigns, brand] = await Promise.all([
      where("slot_templates", (t) => t.brand_id === brandId && t.aktif),
      all("campaigns"),
      findOrThrow("brands", brandId),
    ]);
    const week = await insert("schedule_weeks", { brand_id: brandId, tgl_mulai_minggu: monday, status: "draf" }, actor);
    const rows: Partial<Row<"live_sessions">>[] = [];
    for (let i = 0; i < 7; i++) {
      for (const r of sessionRowsForDate(brandId, addDays(monday, i), templates, campaigns).rows) rows.push({ ...r, week_id: week.id });
    }
    await insertMany("live_sessions", rows, actor);
    return { week, jumlah: rows.length, brand: brand.nama };
  });
}

/**
 * Menyusun ulang slot satu tanggal dari template skema tanggal itu (poin 10), misalnya
 * setelah template Payday dibuat padahal draf minggu sudah ada. Slot yang sudah ada
 * dengan platform dan jam yang sama dipertahankan; slot lain yang belum ada orangnya
 * dibatalkan; slot lain yang sudah ada orangnya dibiarkan (dilaporkan).
 */
export async function applySchemeToDate(weekId: string, date: string, actor: Actor) {
  const week = await findOrThrow("schedule_weeks", weekId);
  if (date < week.tgl_mulai_minggu || date > addDays(week.tgl_mulai_minggu, 6)) throw new RuleError("Tanggal di luar minggu jadwal.");
  if (week.status === "menunggu_approval") throw new RuleError("Jadwal sedang menunggu approval; minta revisi dulu.");
  return serialize(`week:${week.brand_id}`, async () => {
    const [templates, campaigns, sessions, assignments] = await Promise.all([
      where("slot_templates", (t) => t.brand_id === week.brand_id && t.aktif),
      all("campaigns"),
      where("live_sessions", (s) => s.week_id === weekId && s.tanggal === date && s.status !== "batal", { fresh: true }),
      all("session_assignments", { fresh: true }),
    ]);
    const { rows, skema } = sessionRowsForDate(week.brand_id, date, templates, campaigns);
    const key = (x: { platform_id?: string; mulai_at?: string; selesai_at?: string }) => `${x.platform_id}|${x.mulai_at}|${x.selesai_at}`;
    const want = new Set(rows.map(key));
    const have = new Set(sessions.map(key));
    const busy = (id: string) => assignments.some((a) => a.session_id === id && isActiveAssignment(a));
    const drop = sessions.filter((s) => !want.has(key(s)) && !busy(s.id) && !["berjalan", "selesai"].includes(s.status));
    const kept = sessions.filter((s) => !want.has(key(s)) && !drop.includes(s));
    const add = rows.filter((r) => !have.has(key(r))).map((r) => ({ ...r, week_id: weekId }));
    if (drop.length) {
      await updateWhere("live_sessions", drop.map((s) => s.id), () => ({ status: "batal", alasan_kosong: `Disusun ulang ke skema ${skema}` }), actor, "susun_ulang");
    }
    if (add.length) await insertMany("live_sessions", add, actor);
    return { ditambah: add.length, dibatalkan: drop.length, dipertahankan: kept.length, skema };
  });
}

/** Porsi jam satu orang di sesi multi-host (poin 10.2), mis. Cella 2 jam + April 1 jam. */
export async function setPorsi(assignmentId: string, porsi: number | null, actor: Actor) {
  const a = await findOrThrow("session_assignments", assignmentId);
  const s = await findOrThrow("live_sessions", a.session_id);
  if (porsi !== null) {
    if (!(porsi > 0)) throw new RuleError("Porsi jam harus lebih dari 0, atau kosongkan untuk sesi penuh.");
    if (porsi * 60 > sessionMinutes(s)) throw new RuleError(`Porsi melebihi durasi sesi (${sessionMinutes(s) / 60} jam).`);
  }
  return update("session_assignments", a.id, { porsi_jam: porsi }, actor, "porsi");
}

/** Menyalin jadwal minggu lalu (slot dan penugasan) sebagai draf awal. */
export async function copyPreviousWeek(brandId: string, monday: string, actor: Actor) {
  monday = mondayOf(monday);
  const prev = await findWeek(brandId, addDays(monday, -7));
  if (!prev) throw new RuleError("Jadwal minggu lalu tidak ditemukan.");
  const week = await serialize(`week:${brandId}`, async () => {
    if (await findWeek(brandId, monday)) throw new RuleError("Jadwal minggu ini sudah ada.");
    return insert("schedule_weeks", { brand_id: brandId, tgl_mulai_minggu: monday, status: "draf" }, actor);
  });
  const [sessions, assignments, campaigns] = await Promise.all([
    where("live_sessions", (s) => s.week_id === prev.id && s.status !== "batal"),
    all("session_assignments"),
    all("campaigns"),
  ]);
  const shift = (iso: string) => new Date(new Date(iso).getTime() + 7 * 86_400_000).toISOString();
  const created = await insertMany(
    "live_sessions",
    sessions.map((s) => {
      const date = addDays(s.tanggal, 7);
      const camp = campaigns.find((c) => c.tgl_mulai <= date && date <= (c.tgl_selesai || c.tgl_mulai));
      return {
        week_id: week.id, brand_id: s.brand_id, platform_id: s.platform_id, studio_id: s.studio_id,
        campaign_id: camp?.id ?? "", tanggal: date, mulai_at: shift(s.mulai_at), selesai_at: shift(s.selesai_at),
        butuh_host: s.butuh_host, butuh_op: s.butuh_op, status: "kosong",
      };
    }),
    actor,
  );
  const skipped: string[] = [];
  for (let i = 0; i < sessions.length; i++) {
    const olds = assignments.filter((a) => a.session_id === sessions[i].id && isActiveAssignment(a));
    for (const a of olds) {
      try {
        await assign(created[i].id, a.user_id, a.peran as "host" | "op", actor);
      } catch (e) {
        skipped.push(`${fmtDate(created[i].tanggal)}: ${(e as Error).message}`);
      }
    }
  }
  const eventDates = Array.from({ length: 7 }, (_, i) => addDays(monday, i))
    .filter((d) => campaigns.some((c) => c.tgl_mulai <= d && d <= (c.tgl_selesai || c.tgl_mulai)))
    .map((d) => fmtDate(d));
  return { week, jumlah: created.length, skipped, eventDates };
}

/** Menambah slot di luar template (misalnya slot tambahan mendadak). */
export async function addSession(
  weekId: string,
  data: { tanggal: string; platform_id: string; studio_id: string; jam_mulai: string; jam_selesai: string; butuh_host: number; butuh_op: number },
  actor: Actor,
) {
  const week = await findOrThrow("schedule_weeks", weekId);
  if (data.tanggal < week.tgl_mulai_minggu || data.tanggal > addDays(week.tgl_mulai_minggu, 6)) {
    throw new RuleError("Tanggal di luar minggu jadwal.");
  }
  if (data.butuh_op > 0) {
    const tpl = await where("slot_templates", (t) => t.brand_id === week.brand_id && t.aktif && (t.butuh_op ?? 0) > 0);
    if (!tpl.length) throw new RuleError("Brand ini tidak memakai OP (aturan 13: OP hanya untuk slot yang membutuhkannya).");
  }
  const campaigns = await all("campaigns");
  const camp = campaigns.find((c) => c.tgl_mulai <= data.tanggal && data.tanggal <= (c.tgl_selesai || c.tgl_mulai));
  return insert(
    "live_sessions",
    {
      week_id: weekId, brand_id: week.brand_id, platform_id: data.platform_id, studio_id: data.studio_id,
      campaign_id: camp?.id ?? "", tanggal: data.tanggal, ...sessionRange(data.tanggal, data.jam_mulai, data.jam_selesai),
      butuh_host: data.butuh_host, butuh_op: data.butuh_op, status: "kosong",
    },
    actor,
  );
}

// ── Cek aturan penugasan ───────────────────────────────────────────────────

function minuteOfDay(iso: string) {
  const p = wibParts(iso);
  return p.hour * 60 + p.minute;
}

function inWindow(m: number, [a, b]: [number, number]) {
  return a < b ? m >= a && m < b : m >= a || m < b;
}

function endsLate(s: Pick<Row<"live_sessions">, "mulai_at" | "selesai_at">) {
  return wibParts(s.selesai_at).date !== wibParts(s.mulai_at).date || minuteOfDay(s.selesai_at) >= 22 * 60;
}

type Ctx = {
  L: Lookups;
  settings: Awaited<ReturnType<typeof getSettings>>;
  sessions: Map<string, Row<"live_sessions">>;
  assignments: Row<"session_assignments">[];
  contracts: Row<"contracts">[];
  certs: Row<"certifications">[];
};

async function loadCtx(fresh = false): Promise<Ctx> {
  const [L, settings, sessions, assignments, contracts, certs] = await Promise.all([
    loadLookups(),
    getSettings(),
    all("live_sessions", { fresh }),
    all("session_assignments", { fresh }),
    all("contracts"),
    all("certifications"),
  ]);
  return { L, settings, sessions: new Map(sessions.map((s) => [s.id, s])), assignments, contracts, certs };
}

/** Menit kerja user pada minggu (Senin–Minggu) yang memuat tanggal tersebut. */
function weeklyMinutes(ctx: Ctx, userId: string, date: string, exclude: Set<string>) {
  const mon = mondayOf(date);
  const sun = addDays(mon, 6);
  return ctx.assignments
    .filter((a) => a.user_id === userId && isActiveAssignment(a) && !exclude.has(a.id))
    .map((a) => ctx.sessions.get(a.session_id))
    .filter((s): s is Row<"live_sessions"> => !!s && s.status !== "batal" && s.tanggal >= mon && s.tanggal <= sun)
    .reduce((t, s) => t + sessionMinutes(s), 0);
}

export function checkAssignment(
  ctx: Ctx,
  session: Row<"live_sessions">,
  userId: string,
  peran: "host" | "op",
  exclude: Set<string> = new Set(),
): CheckResult {
  const { L, settings } = ctx;
  const errors: string[] = [];
  const warnings: Violation[] = [];
  const u = L.user.get(userId);
  if (!u) return { errors: ["User tidak ditemukan."], warnings };
  const roles = L.rolesOf(userId);
  const nama = L.userName(userId);

  if (!roles.some((r) => r.startsWith(peran + "_"))) errors.push(`${nama} tidak punya peran ${peran.toUpperCase()}.`);
  if (peran === "op" && !(session.butuh_op && session.butuh_op > 0)) {
    errors.push("Slot ini tidak membutuhkan OP (aturan 13).");
  }
  if (u.status !== "aktif") errors.push(`${nama} berstatus ${u.status || "-"}, belum bisa dijadwalkan.`);
  if (!L.schedulableBrandsOf(userId).includes(session.brand_id)) {
    errors.push(`${nama} tidak diizinkan dijadwalkan di brand ${L.brandName(session.brand_id)}.`);
  }

  const mine = ctx.assignments.filter((a) => a.user_id === userId && isActiveAssignment(a) && !exclude.has(a.id));
  if (mine.some((a) => a.session_id === session.id)) errors.push(`${nama} sudah ada di sesi ini.`);

  const others = mine
    .map((a) => ctx.sessions.get(a.session_id))
    .filter((s): s is Row<"live_sessions"> => !!s && s.id !== session.id && s.status !== "batal");
  const clash = others.find((s) => overlaps(s.mulai_at, s.selesai_at, session.mulai_at, session.selesai_at));
  if (clash) errors.push(`Bertabrakan dengan sesi ${sessionLabel(clash, L)}.`);

  // Kontrak
  const cs = ctx.contracts.filter((c) => c.user_id === userId && c.status !== "batal");
  if (!cs.length) {
    if (workerKind(userId, L, peran).status_kerja === "freelance") {
      warnings.push({ aturan: "kontrak", pesan: `${nama} belum punya data kontrak.` });
    }
  } else {
    const valid = cs.some(
      (c) => (!c.mulai || c.mulai <= session.tanggal) && (!c.selesai || c.selesai >= session.tanggal) && c.status !== "berakhir",
    );
    if (!valid) errors.push(`Kontrak ${nama} tidak berlaku pada ${fmtDate(session.tanggal)}.`);
  }

  // Sertifikat brand
  const cert = ctx.certs.find(
    (c) => c.user_id === userId && c.brand_id === session.brand_id && c.status !== "dicabut" &&
      (!c.berlaku_sampai || c.berlaku_sampai >= session.tanggal),
  );
  if (!cert) warnings.push({ aturan: "sertifikat", pesan: `${nama} belum punya sertifikat brand ${L.brandName(session.brand_id)}.` });

  // Jeda minimal setelah sesi malam
  const jedaMs = Number(settings.jeda_minimal_jam) * 3_600_000;
  for (const s of others) {
    const gapAfter = new Date(session.mulai_at).getTime() - new Date(s.selesai_at).getTime();
    const gapBefore = new Date(s.mulai_at).getTime() - new Date(session.selesai_at).getTime();
    if (endsLate(s) && gapAfter >= 0 && gapAfter < jedaMs) {
      warnings.push({ aturan: "jeda", pesan: `Jeda dari sesi malam ${sessionLabel(s, L)} kurang dari ${settings.jeda_minimal_jam} jam.` });
    } else if (endsLate(session) && gapBefore >= 0 && gapBefore < jedaMs) {
      warnings.push({ aturan: "jeda", pesan: `Sesi berikutnya ${sessionLabel(s, L)} kurang dari ${settings.jeda_minimal_jam} jam setelah sesi malam ini.` });
    }
  }

  // Batas jam per minggu
  const kind = workerKind(userId, L, peran);
  const total = weeklyMinutes(ctx, userId, session.tanggal, exclude) + sessionMinutes(session);
  if (kind.status_kerja === "inhouse") {
    const lim = Number(settings.batas_jam_inhouse_mingguan) * 60;
    if (total > lim) warnings.push({ aturan: "batas_jam", pesan: `${nama} akan lembur: ${(total / 60).toFixed(1)} jam minggu ini (batas ${settings.batas_jam_inhouse_mingguan} jam).` });
  } else {
    const limJam = L.profile.get(userId)?.batas_jam_mingguan || Number(settings.batas_jam_freelance_mingguan);
    if (total > limJam * 60) warnings.push({ aturan: "batas_jam", pesan: `${nama} melewati batas ${limJam} jam/minggu (${(total / 60).toFixed(1)} jam).` });
  }

  // Host perempuan di jam malam
  const jk = (L.profile.get(userId)?.jenis_kelamin ?? "").toLowerCase();
  if (jk === "p" || jk.startsWith("perempuan") || jk === "f") {
    const win = parseRange(settings.jam_malam_perempuan);
    const start = new Date(session.mulai_at).getTime();
    const end = new Date(session.selesai_at).getTime();
    let night = false;
    for (let t = start; t < end; t += 15 * 60_000) if (inWindow(minuteOfDay(new Date(t).toISOString()), win)) night = true;
    if (night) warnings.push({ aturan: "malam_perempuan", pesan: `${nama} (perempuan) dijadwalkan ${settings.jam_malam_perempuan}. Perusahaan wajib menyediakan transportasi antar-jemput.` });
  }

  // Lebih dari N jam tanpa jeda
  const chain = [...others, session].sort((a, b) => a.mulai_at.localeCompare(b.mulai_at));
  let blockStart = "";
  let blockEnd = "";
  let maxBlock = 0;
  let inBlockWithSession = false;
  for (const s of chain) {
    if (blockEnd && new Date(s.mulai_at).getTime() - new Date(blockEnd).getTime() <= 15 * 60_000) {
      if (s.selesai_at > blockEnd) blockEnd = s.selesai_at;
    } else {
      blockStart = s.mulai_at;
      blockEnd = s.selesai_at;
      inBlockWithSession = false;
    }
    if (s.id === session.id) inBlockWithSession = true;
    const len = (new Date(blockEnd).getTime() - new Date(blockStart).getTime()) / 60_000;
    if (inBlockWithSession) maxBlock = Math.max(maxBlock, len);
  }
  if (maxBlock > Number(settings.maks_jam_tanpa_jeda) * 60) {
    warnings.push({ aturan: "tanpa_jeda", pesan: `${nama} memegang ${(maxBlock / 60).toFixed(1)} jam tanpa jeda (lebih dari ${settings.maks_jam_tanpa_jeda} jam).` });
  }

  return { errors, warnings };
}

// ── Penugasan ──────────────────────────────────────────────────────────────

export async function recomputeSessionStatus(sessionId: string, actor: Actor) {
  const s = await find("live_sessions", sessionId, { fresh: true });
  if (!s || ["berjalan", "selesai", "batal"].includes(s.status)) return s;
  const asg = (await where("session_assignments", (a) => a.session_id === sessionId, { fresh: true })).filter(isActiveAssignment);
  const hosts = asg.filter((a) => a.peran === "host").length;
  const ops = asg.filter((a) => a.peran === "op").length;
  // OP tidak wajib: slot dianggap terjadwal begitu host terpenuhi (Dokumen Revisi poin 3).
  const status = perluKeputusan(slotKelas(s, hosts, ops)) ? "kosong" : "terjadwal";
  if (status !== s.status) return update("live_sessions", s.id, { status }, actor);
  return s;
}

async function weekOf(session: Row<"live_sessions">) {
  return find("schedule_weeks", session.week_id);
}

async function assignUnlocked(
  sessionId: string,
  userId: string,
  peran: "host" | "op",
  actor: Actor,
  opts: { alasan?: string; status?: string; exclude?: Set<string> } = {},
) {
  const ctx = await loadCtx(true);
  const session = ctx.sessions.get(sessionId);
  if (!session) throw new RuleError("Sesi tidak ditemukan.");
  if (["selesai", "batal"].includes(session.status)) throw new RuleError("Sesi sudah selesai atau batal.");
  const res = checkAssignment(ctx, session, userId, peran, opts.exclude);
  if (res.errors.length) throw new RuleError(res.errors.join("\n"));
  const a = await insert(
    "session_assignments",
    { session_id: sessionId, user_id: userId, peran, status: opts.status ?? "dijadwalkan", durasi_bayar_menit: 0, menit_terlambat: 0, terverifikasi: false },
    actor,
  );
  if (res.warnings.length) {
    await insertMany(
      "rule_violations",
      res.warnings.map((w) => ({
        assignment_id: a.id, session_id: sessionId, user_id: userId, aturan: w.aturan, pesan: w.pesan, tingkat: "peringatan",
        alasan_pengecualian: opts.alasan ?? "", disetujui_oleh: opts.alasan ? actor?.id ?? "" : "",
      })),
      actor,
    );
  }
  await recomputeSessionStatus(sessionId, actor);
  const week = await weekOf(session);
  if (week?.status === "terbit") {
    await notify([userId], "jadwal_berubah", { detail: `Anda ditugaskan di ${sessionLabel(session, ctx.L)}` }, { link: "/saya/jadwal" });
  }
  return { assignment: a, warnings: res.warnings };
}

/** Menugaskan satu orang ke satu sesi setelah semua aturan dicek (aturan 2, 3, 13). */
export async function assign(
  sessionId: string,
  userId: string,
  peran: "host" | "op",
  actor: Actor,
  opts: { alasan?: string; status?: string } = {},
) {
  return serialize("assign", () => assignUnlocked(sessionId, userId, peran, actor, opts));
}

export async function unassign(assignmentId: string, actor: Actor, status: "batal" | "diganti" = "batal") {
  return serialize("assign", async () => {
    const a = await findOrThrow("session_assignments", assignmentId);
    const logs = await where("attendance_logs", (l) => l.assignment_id === assignmentId && l.aktif);
    if (logs.length) throw new RuleError("Penugasan sudah punya absensi; tidak bisa dihapus. Gunakan absen manual/catatan manual.");
    await update("session_assignments", a.id, { status }, actor);
    const vs = await where("rule_violations", (v) => v.assignment_id === a.id);
    await updateWhere("rule_violations", vs.map((v) => v.id), () => ({ deleted_at: new Date().toISOString() }), actor, "hapus");
    const s = await recomputeSessionStatus(a.session_id, actor);
    if (s) {
      const week = await weekOf(s);
      if (week?.status === "terbit") {
        const L = await loadLookups();
        await notify([a.user_id], "jadwal_berubah", { detail: `Anda tidak lagi bertugas di ${sessionLabel(s, L)}` }, { link: "/saya/jadwal" });
      }
    }
    return a;
  });
}

export async function exceptViolation(violationId: string, alasan: string, actor: Actor) {
  if (!alasan.trim()) throw new RuleError("Alasan pengecualian wajib diisi.");
  return update("rule_violations", violationId, { alasan_pengecualian: alasan, disetujui_oleh: actor?.id ?? "" }, actor, "pengecualian");
}

export type Candidate = {
  userId: string;
  nama: string;
  status_kerja: string;
  ketersediaan: "lebih_suka" | "bisa" | "tidak" | "";
  jamMinggu: number;
  sertifikat: boolean;
  gmvPerJam: number | null;
  errors: string[];
  warnings: Violation[];
  skor: number;
};

/** Usulan pengisi slot berdasarkan ketersediaan, jam terpakai, performa brand, dan sertifikat. */
export async function suggestCandidates(sessionId: string, peran: "host" | "op"): Promise<Candidate[]> {
  const ctx = await loadCtx();
  const session = ctx.sessions.get(sessionId);
  if (!session) return [];
  const [avail, reports] = await Promise.all([
    where("availability", (a) => a.tanggal === session.tanggal),
    where("live_reports", (r) => r.status === "diverifikasi"),
  ]);
  const reportBySession = new Map(reports.map((r) => [r.session_id, r]));
  const startM = minuteOfDay(session.mulai_at);
  const endM = startM + sessionMinutes(session);
  const toMin = (t: string) => {
    const [h, m] = t.split(":").map(Number);
    return h * 60 + (m || 0);
  };
  const out: Candidate[] = [];
  for (const u of ctx.L.users) {
    const roles = ctx.L.rolesOf(u.id);
    if (!roles.some((r) => r.startsWith(peran + "_"))) continue;
    if (u.status !== "aktif") continue;
    if (!ctx.L.schedulableBrandsOf(u.id).includes(session.brand_id)) continue;
    const res = checkAssignment(ctx, session, u.id, peran);
    // Ketersediaan: blok yang beririsan dengan sesi.
    const mine = avail.filter((a) => a.user_id === u.id).filter((a) => {
      let s = toMin(a.jam_mulai);
      let e = toMin(a.jam_selesai);
      if (e <= s) e += 1440;
      if (s < 0) s = 0;
      return s < endM && startM < e;
    });
    const ket = mine.some((a) => a.preferensi === "tidak")
      ? "tidak"
      : mine.some((a) => a.preferensi === "lebih_suka")
        ? "lebih_suka"
        : mine.some((a) => a.preferensi === "bisa")
          ? "bisa"
          : "";
    // Performa: GMV/jam rata-rata di brand ini.
    const mySessions = ctx.assignments
      .filter((a) => a.user_id === u.id && a.peran === "host" && isActiveAssignment(a))
      .map((a) => ctx.sessions.get(a.session_id))
      .filter((s): s is Row<"live_sessions"> => !!s && s.brand_id === session.brand_id);
    let gmv = 0;
    let menit = 0;
    for (const s of mySessions) {
      const r = reportBySession.get(s.id);
      if (r) {
        gmv += r.gmv ?? 0;
        menit += sessionMinutes(s);
      }
    }
    const gmvPerJam = menit ? gmv / (menit / 60) : null;
    const jamMinggu = weeklyMinutes(ctx, u.id, session.tanggal, new Set()) / 60;
    const sertifikat = !res.warnings.some((w) => w.aturan === "sertifikat");
    const skor =
      (res.errors.length ? -1000 : 0) +
      ({ lebih_suka: 30, bisa: 20, "": 0, tidak: -50 } as const)[ket] +
      (sertifikat ? 10 : 0) -
      res.warnings.length * 5 -
      jamMinggu +
      (gmvPerJam ? Math.min(20, Math.log10(gmvPerJam + 1) * 3) : 0);
    out.push({
      userId: u.id, nama: ctx.L.userName(u.id), status_kerja: workerKind(u.id, ctx.L, peran).status_kerja,
      ketersediaan: ket, jamMinggu, sertifikat, gmvPerJam, errors: res.errors, warnings: res.warnings, skor,
    });
  }
  return out.sort((a, b) => b.skor - a.skor);
}

// ── Slot kosong ────────────────────────────────────────────────────────────

export async function setEmptyDecision(sessionId: string, keputusan: string, alasan: string, actor: Actor) {
  if (!(keputusan in KEPUTUSAN_SLOT)) throw new RuleError("Keputusan tidak dikenal.");
  if (keputusan === "dikosongkan" && !alasan.trim()) throw new RuleError("Alasan wajib diisi untuk slot yang dikosongkan.");
  const s = await findOrThrow("live_sessions", sessionId);
  const r = await update("live_sessions", sessionId, { keputusan_slot_kosong: keputusan, alasan_kosong: alasan, disetujui_brand_oleh: "" }, actor, "keputusan_slot");
  if (keputusan === "dikosongkan") {
    const L = await loadLookups();
    await notify(await usersWithRole("brand_approval", s.brand_id), "approval_menunggu", { dokumen: `Slot dikosongkan ${sessionLabel(s, L)} (${alasan})` }, { link: `/jadwal/sesi/${s.id}` });
  }
  return r;
}

/**
 * Memberi keputusan yang sama untuk semua slot kosong yang belum diputuskan di
 * satu minggu (supaya koordinator tidak perlu membuka slot satu per satu).
 * Notifikasi dikirim sekali berupa ringkasan, bukan per slot.
 */
export async function setEmptyDecisionMany(weekId: string, keputusan: string, alasan: string, actor: Actor) {
  if (!(keputusan in KEPUTUSAN_SLOT)) throw new RuleError("Keputusan tidak dikenal.");
  if (keputusan === "dikosongkan" && !alasan.trim()) throw new RuleError("Alasan wajib diisi untuk slot yang dikosongkan.");
  const week = await findOrThrow("schedule_weeks", weekId);
  const ids = (await weekIssues(weekId)).kosongTanpaKeputusan.map((s) => s.id);
  if (!ids.length) return 0;
  const changed = await updateWhere(
    "live_sessions",
    ids,
    (s) => (!s.keputusan_slot_kosong ? { keputusan_slot_kosong: keputusan, alasan_kosong: alasan, disetujui_brand_oleh: "" } : null),
    actor,
    "keputusan_slot",
  );
  const L = await loadLookups();
  const label = `${changed.length} slot ${L.brandName(week.brand_id)} minggu ${fmtDate(week.tgl_mulai_minggu)}`;
  const link = `/jadwal?brand=${week.brand_id}&minggu=${week.tgl_mulai_minggu}`;
  if (keputusan === "dikosongkan") {
    await notify(await usersWithRole("brand_approval", week.brand_id), "approval_menunggu", { dokumen: `${label} diputuskan dikosongkan (${alasan})` }, { link });
  } else if (keputusan === "cari_freelance") {
    const fl = [...(await usersWithRole("host_freelance")), ...(await usersWithRole("op_freelance"))];
    await notify(fl, "slot_ditawarkan", { sesi: label }, { link: "/saya/jadwal" });
  }
  return changed.length;
}

/** Brand Approval menyetujui semua slot "dikosongkan" di satu minggu sekaligus. */
export async function approveEmptyMany(weekId: string, actor: Actor) {
  const ids = (await weekIssues(weekId)).dikosongkanBelumDisetujui.map((s) => s.id);
  if (!ids.length) return 0;
  const changed = await updateWhere(
    "live_sessions",
    ids,
    (s) => (s.keputusan_slot_kosong === "dikosongkan" && !s.disetujui_brand_oleh ? { disetujui_brand_oleh: actor?.id ?? "" } : null),
    actor,
    "setujui_slot_kosong",
  );
  return changed.length;
}

export async function approveEmptySlot(sessionId: string, actor: Actor) {
  const s = await findOrThrow("live_sessions", sessionId);
  if (s.keputusan_slot_kosong !== "dikosongkan") throw new RuleError("Slot ini tidak diputuskan untuk dikosongkan.");
  return update("live_sessions", sessionId, { disetujui_brand_oleh: actor?.id ?? "" }, actor, "setujui_slot_kosong");
}

export async function cancelSession(sessionId: string, alasan: string, actor: Actor) {
  const asg = (await where("session_assignments", (a) => a.session_id === sessionId)).filter(isActiveAssignment);
  for (const a of asg) await unassign(a.id, actor, "batal");
  return update("live_sessions", sessionId, { status: "batal", alasan_kosong: alasan }, actor, "batal");
}

// ── Alur minggu ────────────────────────────────────────────────────────────

export type WeekIssues = {
  /** Jumlah slot per kelas (lengkap / tanpa_op / tanpa_host / kosong). */
  kelas: Record<SlotKelas, number>;
  /** Kelas tiap slot, berdasarkan penugasan aktif. */
  kelasOf: Map<string, SlotKelas>;
  kosongTanpaKeputusan: Row<"live_sessions">[];
  dikosongkanBelumDisetujui: Row<"live_sessions">[];
  pelanggaranTerbuka: Row<"rule_violations">[];
  slotKosong: Row<"live_sessions">[];
  jamKosong: number;
};

export async function weekIssues(weekId: string): Promise<WeekIssues> {
  const sessions = await where("live_sessions", (s) => s.week_id === weekId && s.status !== "batal", { fresh: true });
  const ids = new Set(sessions.map((s) => s.id));
  const asg = await where("session_assignments", (a) => ids.has(a.session_id) && isActiveAssignment(a), { fresh: true });
  const activeIds = new Set(asg.map((a) => a.id));
  const violations = await where("rule_violations", (v) => activeIds.has(v.assignment_id) && !v.alasan_pengecualian, { fresh: true });
  // Kelas dihitung dari penugasan, bukan kolom status, supaya data lama
  // (slot ber-host tapi tanpa OP yang dulu berstatus "kosong") ikut benar.
  const kelasOf = new Map<string, SlotKelas>();
  const kelas: Record<SlotKelas, number> = { lengkap: 0, tanpa_op: 0, tanpa_host: 0, kosong: 0, batal: 0 };
  for (const s of sessions) {
    const mine = asg.filter((a) => a.session_id === s.id);
    const k = slotKelas(s, mine.filter((a) => a.peran === "host").length, mine.filter((a) => a.peran === "op").length);
    kelasOf.set(s.id, k);
    kelas[k]++;
  }
  const slotKosong = sessions.filter((s) => perluKeputusan(kelasOf.get(s.id)!));
  return {
    kelas,
    kelasOf,
    slotKosong,
    jamKosong: slotKosong.reduce((t, s) => t + sessionMinutes(s), 0) / 60,
    kosongTanpaKeputusan: slotKosong.filter((s) => !s.keputusan_slot_kosong),
    dikosongkanBelumDisetujui: slotKosong.filter((s) => s.keputusan_slot_kosong === "dikosongkan" && !s.disetujui_brand_oleh),
    pelanggaranTerbuka: violations,
  };
}

function emptySummary(L: Lookups, brandId: string, monday: string, issues: WeekIssues) {
  const perPlatform = new Map<string, { n: number; jam: number }>();
  for (const s of issues.slotKosong) {
    const k = L.platformName(s.platform_id);
    const v = perPlatform.get(k) ?? { n: 0, jam: 0 };
    v.n++;
    v.jam += sessionMinutes(s) / 60;
    perPlatform.set(k, v);
  }
  return {
    brand: L.brandName(brandId),
    minggu: fmtDate(monday),
    jumlah: issues.slotKosong.length,
    jam: [...perPlatform.entries()].map(([p, v]) => `${p}: ${v.n} slot/${v.jam} jam`).join(", ") || "0",
  };
}

export async function submitWeek(weekId: string, actor: Actor) {
  const w = await findOrThrow("schedule_weeks", weekId);
  if (!["draf", "revisi"].includes(w.status)) throw new RuleError("Hanya draf atau revisi yang bisa diajukan.");
  const r = await update("schedule_weeks", weekId, { status: "menunggu_approval" }, actor, "ajukan");
  const L = await loadLookups();
  const issues = await weekIssues(weekId);
  const ba = await usersWithRole("brand_approval", w.brand_id);
  await notify(ba, "approval_menunggu", { dokumen: `Jadwal ${L.brandName(w.brand_id)} minggu ${fmtDate(w.tgl_mulai_minggu)}` }, { link: `/jadwal?brand=${w.brand_id}&minggu=${w.tgl_mulai_minggu}` });
  if (issues.slotKosong.length) {
    await notify(ba, "slot_kosong", emptySummary(L, w.brand_id, w.tgl_mulai_minggu, issues), { link: `/jadwal?brand=${w.brand_id}&minggu=${w.tgl_mulai_minggu}` });
  }
  return r;
}

export async function reviseWeek(weekId: string, catatan: string, actor: Actor) {
  const w = await findOrThrow("schedule_weeks", weekId);
  if (w.status !== "menunggu_approval") throw new RuleError("Jadwal tidak sedang menunggu approval.");
  if (!catatan.trim()) throw new RuleError("Catatan revisi wajib diisi.");
  const r = await update("schedule_weeks", weekId, { status: "revisi", catatan_revisi: catatan }, actor, "minta_revisi");
  const L = await loadLookups();
  await notify(await usersWithRole("koordinator"), "approval_menunggu", { dokumen: `Revisi jadwal ${L.brandName(w.brand_id)}: ${catatan}` }, { link: `/jadwal?brand=${w.brand_id}&minggu=${w.tgl_mulai_minggu}` });
  return r;
}

export async function approveWeek(weekId: string, actor: Actor) {
  const w = await findOrThrow("schedule_weeks", weekId);
  if (w.status !== "menunggu_approval") throw new RuleError("Jadwal tidak sedang menunggu approval.");
  return update("schedule_weeks", weekId, { status: "disetujui", approved_by: actor?.id ?? "", approved_at: new Date().toISOString() }, actor, "setujui");
}

/** Aturan 14 + pelanggaran tanpa alasan menahan publikasi. */
export async function publishWeek(weekId: string, actor: Actor) {
  const w = await findOrThrow("schedule_weeks", weekId);
  if (w.status !== "disetujui") throw new RuleError("Jadwal harus disetujui Brand Approval sebelum terbit.");
  const issues = await weekIssues(weekId);
  const L = await loadLookups();
  const msgs: string[] = [];
  if (issues.kosongTanpaKeputusan.length) {
    msgs.push(`${issues.kosongTanpaKeputusan.length} slot kosong belum diberi keputusan: ` + issues.kosongTanpaKeputusan.slice(0, 5).map((s) => sessionLabel(s, L)).join("; "));
  }
  if (issues.dikosongkanBelumDisetujui.length) {
    msgs.push(`${issues.dikosongkanBelumDisetujui.length} slot "dikosongkan" belum disetujui Brand Approval.`);
  }
  if (issues.pelanggaranTerbuka.length) {
    msgs.push(`${issues.pelanggaranTerbuka.length} pelanggaran aturan belum diberi alasan pengecualian.`);
  }
  if (msgs.length) throw new RuleError("Jadwal belum bisa terbit:\n" + msgs.join("\n"));
  const r = await update("schedule_weeks", weekId, { status: "terbit", published_at: new Date().toISOString() }, actor, "terbit");
  const sessions = await where("live_sessions", (s) => s.week_id === weekId);
  const ids = new Set(sessions.map((s) => s.id));
  const users = (await where("session_assignments", (a) => ids.has(a.session_id) && isActiveAssignment(a))).map((a) => a.user_id);
  await notify(users, "jadwal_terbit", { brand: L.brandName(w.brand_id), minggu: fmtDate(w.tgl_mulai_minggu) }, { link: "/saya/jadwal" });
  return r;
}

// ── Host/OP: konfirmasi dan ambil slot kosong ──────────────────────────────

export async function confirmAssignment(assignmentId: string, userId: string) {
  const a = await findOrThrow("session_assignments", assignmentId);
  if (a.user_id !== userId) throw new RuleError("Bukan jadwal Anda.");
  if (a.status !== "dijadwalkan") return a;
  return update("session_assignments", a.id, { status: "dikonfirmasi" }, { id: userId }, "konfirmasi");
}

/** Slot kosong yang boleh diambil user (freelance) yang memenuhi syarat. */
export async function openSlotsFor(userId: string) {
  const ctx = await loadCtx();
  const roles = ctx.L.rolesOf(userId);
  if (!roles.some((r) => r === "host_freelance" || r === "op_freelance")) return [];
  const today = todayWib();
  const brands = ctx.L.schedulableBrandsOf(userId);
  const weeks = await all("schedule_weeks");
  const out: { session: Row<"live_sessions">; peran: "host" | "op"; warnings: Violation[] }[] = [];
  for (const s of ctx.sessions.values()) {
    if (!["kosong", "terjadwal"].includes(s.status) || s.tanggal < today || !brands.includes(s.brand_id)) continue;
    if (s.keputusan_slot_kosong === "dikosongkan") continue;
    if (!weeks.find((w) => w.id === s.week_id)) continue;
    if (new Date(s.mulai_at).getTime() < Date.now()) continue;
    const asg = ctx.assignments.filter((a) => a.session_id === s.id && isActiveAssignment(a));
    const needs: ("host" | "op")[] = [];
    if (asg.filter((a) => a.peran === "host").length < (s.butuh_host ?? 1) && roles.includes("host_freelance")) needs.push("host");
    if (asg.filter((a) => a.peran === "op").length < (s.butuh_op ?? 0) && roles.includes("op_freelance")) needs.push("op");
    for (const peran of needs) {
      const res = checkAssignment(ctx, s, userId, peran);
      if (!res.errors.length) out.push({ session: s, peran, warnings: res.warnings });
    }
  }
  return out.sort((a, b) => a.session.mulai_at.localeCompare(b.session.mulai_at));
}

export async function takeOpenSlot(sessionId: string, peran: "host" | "op", userId: string) {
  // Hanya slot yang memang ditawarkan ke user ini (freelance, masih butuh orang,
  // belum mulai, tidak "dikosongkan") yang boleh diambil.
  const offered = (await openSlotsFor(userId)).some((o) => o.session.id === sessionId && o.peran === peran);
  if (!offered) throw new RuleError("Slot ini tidak tersedia untuk Anda ambil (sudah terisi, sudah lewat, atau bukan untuk peran Anda).");
  const res = await assign(sessionId, userId, peran, { id: userId }, { status: "dijadwalkan" });
  const s = await findOrThrow("live_sessions", sessionId);
  const L = await loadLookups();
  await notify(await usersWithRole("koordinator"), "jadwal_berubah", { detail: `${L.userName(userId)} mengambil slot kosong ${sessionLabel(s, L)}; mohon dikonfirmasi.` }, { link: `/jadwal/sesi/${sessionId}` });
  return res;
}

/** Menawarkan slot kosong ke freelance yang memenuhi syarat. */
export async function offerOpenSlot(sessionId: string) {
  const ctx = await loadCtx();
  const s = ctx.sessions.get(sessionId);
  if (!s || !["kosong", "terjadwal"].includes(s.status)) return 0;
  const targets: string[] = [];
  for (const u of ctx.L.users) {
    const roles = ctx.L.rolesOf(u.id);
    const peran = roles.includes("host_freelance") ? "host" : roles.includes("op_freelance") && (s.butuh_op ?? 0) > 0 ? "op" : null;
    if (!peran) continue;
    if (!checkAssignment(ctx, s, u.id, peran).errors.length) targets.push(u.id);
  }
  await notify(targets, "slot_ditawarkan", { sesi: sessionLabel(s, ctx.L) }, { link: "/saya/jadwal" });
  return targets.length;
}

// ── Ketersediaan ───────────────────────────────────────────────────────────

export const AVAIL_BLOCKS = [
  ["06:00", "10:00"],
  ["10:00", "14:00"],
  ["14:00", "18:00"],
  ["18:00", "22:00"],
  ["22:00", "02:00"],
] as const;

export async function saveAvailability(
  userId: string,
  monday: string,
  entries: { tanggal: string; jam_mulai: string; jam_selesai: string; preferensi: string }[],
) {
  const actor = { id: userId };
  const old = await where("availability", (a) => a.user_id === userId && a.minggu === monday, { fresh: true });
  await updateWhere("availability", old.map((a) => a.id), () => ({ deleted_at: new Date().toISOString() }), actor, "hapus");
  await insertMany(
    "availability",
    entries.filter((e) => e.preferensi).map((e) => ({ user_id: userId, minggu: monday, ...e })),
    actor,
  );
}

// ── Izin, libur, sakit ─────────────────────────────────────────────────────

export const LEAVE_RULES = {
  libur: { label: "Libur / cuti", minHari: 7 },
  izin: { label: "Izin (keperluan pribadi)", minHari: 2 },
  sakit: { label: "Berhalangan mendadak / sakit", minHari: 0 },
} as const;

export async function createLeave(
  userId: string,
  data: { jenis: keyof typeof LEAVE_RULES; assignment_id?: string; tgl_mulai: string; tgl_selesai: string; alasan: string; bukti_url?: string },
) {
  const rule = LEAVE_RULES[data.jenis];
  if (!rule) throw new RuleError("Jenis pengajuan tidak dikenal.");
  let mulai = data.tgl_mulai;
  let selesai = data.tgl_selesai || data.tgl_mulai;
  if (data.assignment_id) {
    const a = await findOrThrow("session_assignments", data.assignment_id);
    if (a.user_id !== userId) throw new RuleError("Bukan jadwal Anda.");
    const s = await findOrThrow("live_sessions", a.session_id);
    mulai = selesai = s.tanggal;
  }
  if (!mulai) throw new RuleError("Tanggal wajib diisi.");
  if (selesai < mulai) throw new RuleError("Tanggal selesai sebelum tanggal mulai.");
  const minDate = addDays(todayWib(), rule.minHari);
  if (mulai < minDate) throw new RuleError(`${rule.label} paling lambat diajukan H-${rule.minHari} (tanggal ${fmtDate(minDate)} atau sesudahnya).`);
  if (data.jenis !== "libur" && !data.alasan.trim()) throw new RuleError("Alasan wajib diisi.");
  const r = await insert(
    "leave_requests",
    { user_id: userId, jenis: data.jenis, assignment_id: data.assignment_id ?? "", tgl_mulai: mulai, tgl_selesai: selesai, alasan: data.alasan, bukti_url: data.bukti_url ?? "", status: "diajukan" },
    { id: userId },
  );
  const L = await loadLookups();
  const targets = await usersWithRole("koordinator");
  // Sakit kurang dari 2 jam sebelum sesi: eskalasi ke Manager.
  if (data.jenis === "sakit" && data.assignment_id) {
    const a = await find("session_assignments", data.assignment_id);
    const s = a ? await find("live_sessions", a.session_id) : undefined;
    if (s && new Date(s.mulai_at).getTime() - Date.now() < 2 * 3_600_000) targets.push(...(await usersWithRole("manager")));
  }
  await notify(targets, "approval_menunggu", { dokumen: `Pengajuan ${rule.label} dari ${L.userName(userId)} (${fmtDate(mulai)})` }, { link: "/approval?jenis=izin" });
  return r;
}

export async function decideLeave(id: string, approve: boolean, actor: Actor, alasan = "") {
  const r = await findOrThrow("leave_requests", id);
  if (r.status !== "diajukan") throw new RuleError("Pengajuan sudah diputuskan.");
  if (actor?.id === r.user_id) throw new RuleError("Tidak boleh memutuskan pengajuan sendiri.");
  await update("leave_requests", id, { status: approve ? "disetujui" : "ditolak", approver_id: actor?.id ?? "" }, actor, approve ? "setujui" : alasan.trim() ? `tolak: ${alasan.trim()}` : "tolak");
  const L = await loadLookups();
  const opened: string[] = [];
  if (approve) {
    const [asgAll, sessions] = await Promise.all([all("session_assignments", { fresh: true }), all("live_sessions")]);
    const sMap = new Map(sessions.map((s) => [s.id, s]));
    const affected = asgAll.filter((a) => {
      if (a.user_id !== r.user_id || !isActiveAssignment(a) || !["dijadwalkan", "dikonfirmasi"].includes(a.status)) return false;
      if (r.assignment_id) return a.id === r.assignment_id;
      const s = sMap.get(a.session_id);
      return !!s && s.tanggal >= r.tgl_mulai && s.tanggal <= r.tgl_selesai;
    });
    for (const a of affected) {
      await unassign(a.id, actor, "batal");
      opened.push(a.session_id);
    }
    if (r.jenis === "libur") {
      const entries: Partial<Row<"availability">>[] = [];
      for (let d = r.tgl_mulai; d <= r.tgl_selesai; d = addDays(d, 1)) {
        entries.push({ user_id: r.user_id, minggu: mondayOf(d), tanggal: d, jam_mulai: "00:00", jam_selesai: "23:59", preferensi: "tidak" });
      }
      await insertMany("availability", entries, actor);
    }
    if (opened.length) {
      const labels = opened.map((sid) => sMap.get(sid)).filter(Boolean).map((s) => sessionLabel(s!, L));
      await notify(await usersWithRole("koordinator"), "jadwal_berubah", { detail: `Slot dibuka karena ${r.jenis} ${L.userName(r.user_id)}: ${labels.join("; ")}. Cari pengganti.` }, { link: "/jadwal" });
      for (const sid of opened) await offerOpenSlot(sid);
    }
  }
  await notify([r.user_id], "izin_diputuskan", { jenis: r.jenis, keputusan: approve ? "disetujui" : alasan.trim() ? `ditolak (alasan: ${alasan.trim()})` : "ditolak", tanggal: fmtDate(r.tgl_mulai) }, { link: "/pengajuan" });
  return { opened: opened.length };
}

export async function cancelLeave(id: string, userId: string) {
  const r = await findOrThrow("leave_requests", id);
  if (r.user_id !== userId) throw new RuleError("Bukan pengajuan Anda.");
  if (r.status !== "diajukan") throw new RuleError("Pengajuan sudah diputuskan.");
  return update("leave_requests", id, { status: "dibatalkan" }, { id: userId }, "batal");
}

// ── Tukar shift ────────────────────────────────────────────────────────────

export async function createSwap(userId: string, fromAssignmentId: string, to: { assignment_id?: string; user_id?: string }) {
  const from = await findOrThrow("session_assignments", fromAssignmentId);
  if (from.user_id !== userId) throw new RuleError("Bukan jadwal Anda.");
  if (!isActiveAssignment(from)) throw new RuleError("Penugasan sudah tidak aktif.");
  const s = await findOrThrow("live_sessions", from.session_id);
  if (s.tanggal < addDays(todayWib(), 1)) throw new RuleError("Tukar shift paling lambat H-1.");
  let toUser = to.user_id ?? "";
  if (to.assignment_id) {
    const other = await findOrThrow("session_assignments", to.assignment_id);
    if (!isActiveAssignment(other)) throw new RuleError("Penugasan rekan sudah tidak aktif.");
    if (other.peran !== from.peran) throw new RuleError("Tukar shift hanya antar peran yang sama.");
    const os = await findOrThrow("live_sessions", other.session_id);
    if (os.tanggal < addDays(todayWib(), 1)) throw new RuleError("Tukar shift paling lambat H-1.");
    toUser = other.user_id;
  }
  if (!toUser || toUser === userId) throw new RuleError("Pilih rekan untuk bertukar.");
  const r = await insert(
    "swap_requests",
    { from_assignment_id: fromAssignmentId, to_assignment_id: to.assignment_id ?? "", to_user_id: toUser, status: "diajukan" },
    { id: userId },
  );
  const L = await loadLookups();
  await notify([toUser], "approval_menunggu", { dokumen: `Permintaan tukar shift dari ${L.userName(userId)} (${sessionLabel(s, L)})` }, { link: "/pengajuan" });
  return r;
}

export async function acceptSwap(id: string, userId: string) {
  const r = await findOrThrow("swap_requests", id);
  if (r.to_user_id !== userId) throw new RuleError("Permintaan ini bukan untuk Anda.");
  if (r.status !== "diajukan") throw new RuleError("Permintaan sudah diputuskan.");
  const res = await update("swap_requests", id, { disetujui_rekan_at: new Date().toISOString() }, { id: userId }, "setuju_rekan");
  await notify(await usersWithRole("koordinator"), "approval_menunggu", { dokumen: "Tukar shift menunggu persetujuan Koordinator" }, { link: "/approval?jenis=tukar" });
  return res;
}

export async function decideSwap(id: string, approve: boolean, actor: Actor, alasan = "") {
  const r = await findOrThrow("swap_requests", id);
  if (r.status !== "diajukan") throw new RuleError("Permintaan sudah diputuskan.");
  const from = await findOrThrow("session_assignments", r.from_assignment_id);
  if (!approve) {
    await update("swap_requests", id, { status: "ditolak", approver_id: actor?.id ?? "" }, actor, alasan.trim() ? `tolak: ${alasan.trim()}` : "tolak");
    await notify([from.user_id, r.to_user_id], "izin_diputuskan", { jenis: "tukar shift", keputusan: alasan.trim() ? `ditolak (alasan: ${alasan.trim()})` : "ditolak", tanggal: "" }, { link: "/pengajuan" });
    return;
  }
  if (!r.disetujui_rekan_at) throw new RuleError("Rekan belum menyetujui tukar shift.");
  await serialize("assign", async () => {
    const other = r.to_assignment_id ? await findOrThrow("session_assignments", r.to_assignment_id) : null;
    const exclude = new Set([from.id, ...(other ? [other.id] : [])]);
    // Cek aturan dulu untuk kedua arah, dengan penugasan lama dikecualikan.
    const ctx = await loadCtx(true);
    const sFrom = ctx.sessions.get(from.session_id)!;
    const c1 = checkAssignment(ctx, sFrom, r.to_user_id, from.peran as "host" | "op", exclude);
    const errs = [...c1.errors];
    if (other) {
      const sOther = ctx.sessions.get(other.session_id)!;
      errs.push(...checkAssignment(ctx, sOther, from.user_id, other.peran as "host" | "op", exclude).errors);
    }
    // Abaikan "sudah ada di sesi ini" untuk tukar di sesi yang sama tidak relevan; tampilkan galat lain.
    if (errs.length) throw new RuleError("Tukar shift melanggar aturan:\n" + errs.join("\n"));
    await update("session_assignments", from.id, { status: "diganti" }, actor, "tukar_shift");
    if (other) await update("session_assignments", other.id, { status: "diganti" }, actor, "tukar_shift");
    await assignUnlocked(from.session_id, r.to_user_id, from.peran as "host" | "op", actor, { alasan: "Tukar shift disetujui Koordinator" });
    if (other) await assignUnlocked(other.session_id, from.user_id, other.peran as "host" | "op", actor, { alasan: "Tukar shift disetujui Koordinator" });
  });
  await update("swap_requests", id, { status: "disetujui", approver_id: actor?.id ?? "" }, actor, "setujui");
  await notify([from.user_id, r.to_user_id], "izin_diputuskan", { jenis: "tukar shift", keputusan: "disetujui", tanggal: "" }, { link: "/saya/jadwal" });
}


// ── Edit jadwal setelah terbit (Dokumen Revisi poin 20) ───────────────────

/** Menit sebuah rentang yang jatuh di jendela jam (mis. additional 22:00-02:00), per menit WIB. */
function minutesInWindow(mulai: string, selesai: string, range: [number, number]) {
  const [a, b] = range;
  let n = 0;
  for (let t = new Date(mulai).getTime(); t < new Date(selesai).getTime(); t += 60_000) {
    const m = minuteOfDay(new Date(t).toISOString());
    if (a <= b ? m >= a && m < b : m >= a || m < b) n++;
  }
  return n;
}

export type EditImpact = { errors: string[]; warnings: string[]; info: string[] };

/**
 * Dampak mengubah jam sesi: bentrok orang yang bertugas (ditolak), jeda/batas
 * jam (peringatan), dan perubahan durasi serta jam additional yang memengaruhi
 * fee/lembur (info). Dipakai sebelum perubahan disimpan.
 */
export async function sessionTimeImpact(sessionId: string, mulai_at: string, selesai_at: string): Promise<EditImpact> {
  const ctx = await loadCtx(true);
  const s = ctx.sessions.get(sessionId);
  if (!s) throw new RuleError("Sesi tidak ditemukan.");
  const errors: string[] = [];
  const warnings: string[] = [];
  const info: string[] = [];
  const dur = (new Date(selesai_at).getTime() - new Date(mulai_at).getTime()) / 60_000;
  if (!(dur > 0)) errors.push("Jam selesai harus setelah jam mulai.");
  if (dur > 12 * 60) errors.push("Durasi sesi lebih dari 12 jam.");
  if (errors.length) return { errors, warnings, info };
  const next = { ...s, mulai_at, selesai_at };
  ctx.sessions.set(s.id, next);
  const active = ctx.assignments.filter((a) => a.session_id === s.id && isActiveAssignment(a));
  for (const a of active) {
    const r = checkAssignment(ctx, next, a.user_id, a.peran === "op" ? "op" : "host", new Set([a.id]));
    errors.push(...r.errors.filter((e) => e.startsWith("Bertabrakan")).map((e) => `${ctx.L.userName(a.user_id)}: ${e}`));
    warnings.push(...r.warnings.filter((w) => w.aturan !== "sertifikat" && w.aturan !== "kontrak").map((w) => w.pesan));
  }
  const oldDur = sessionMinutes(s);
  if (dur !== oldDur) info.push(`Durasi ${oldDur} → ${dur} menit (${dur > oldDur ? "+" : ""}${dur - oldDur}). Fee freelance per jam mengikuti absensi aktual, perkiraannya ikut berubah.`);
  const range = parseRange(ctx.settings.jam_additional);
  const addOld = minutesInWindow(s.mulai_at, s.selesai_at, range);
  const addNew = minutesInWindow(mulai_at, selesai_at, range);
  if (addOld !== addNew && active.some((a) => workerKind(a.user_id, ctx.L, a.peran).status_kerja === "inhouse")) {
    info.push(`Jam additional ${ctx.settings.jam_additional} untuk in-house: ${addOld} → ${addNew} menit (lembur additional ikut berubah).`);
  }
  const logs = await where("attendance_logs", (l) => l.aktif && active.some((a) => a.id === l.assignment_id));
  if (logs.length) warnings.push("Sesi sudah punya absensi; durasi bayar tetap mengikuti absen yang tercatat.");
  return { errors, warnings, info };
}

/** Ubah jam mulai–selesai sesi (juga setelah terbit), dengan alasan, audit, dan notifikasi. */
export async function editSessionTime(sessionId: string, mulai_at: string, selesai_at: string, alasan: string, konfirmasi: boolean, actor: Actor) {
  if (!alasan.trim()) throw new RuleError("Alasan perubahan wajib diisi.");
  return serialize("assign", async () => {
    const s = await findOrThrow("live_sessions", sessionId);
    if (["selesai", "batal"].includes(s.status)) throw new RuleError("Sesi sudah selesai atau batal.");
    if (s.mulai_at === mulai_at && s.selesai_at === selesai_at) throw new RuleError("Jam tidak berubah.");
    const imp = await sessionTimeImpact(sessionId, mulai_at, selesai_at);
    if (imp.errors.length) throw new RuleError(imp.errors.join("\n"));
    if (!konfirmasi && (imp.warnings.length || imp.info.length)) {
      throw new RuleError(["Periksa dampak perubahan:", ...imp.warnings.map((w) => "• " + w), ...imp.info.map((w) => "• " + w), "Centang “Saya sudah memeriksa dampaknya”, lalu simpan lagi."].join("\n"));
    }
    const L = await loadLookups();
    const before = sessionLabel(s, L);
    const r = await update("live_sessions", s.id, { mulai_at, selesai_at }, actor, `ubah jam: ${alasan.trim()}`);
    const people = (await where("session_assignments", (a) => a.session_id === s.id, { fresh: true })).filter(isActiveAssignment).map((a) => a.user_id);
    if (people.length) await notify(people, "jadwal_berubah", { detail: `${before} diubah menjadi ${fmtRange(mulai_at, selesai_at)}. Alasan: ${alasan.trim()}` }, { link: "/saya/jadwal" });
    return { session: r, impact: imp };
  });
}

/** Ganti Host/OP pada slot (juga setelah terbit): orang baru dicek aturan, orang lama jadi "diganti". */
export async function replaceAssignment(assignmentId: string, newUserId: string, alasan: string, actor: Actor) {
  if (!alasan.trim()) throw new RuleError("Alasan penggantian wajib diisi.");
  return serialize("assign", async () => {
    const a = await findOrThrow("session_assignments", assignmentId);
    if (!isActiveAssignment(a)) throw new RuleError("Penugasan ini sudah tidak aktif.");
    if (a.user_id === newUserId) throw new RuleError("Pilih orang yang berbeda.");
    const logs = await where("attendance_logs", (l) => l.assignment_id === assignmentId && l.aktif);
    if (logs.length) throw new RuleError("Orang lama sudah absen di sesi ini; tidak bisa diganti. Gunakan absen manual/catatan manual.");
    const peran = a.peran === "op" ? "op" : "host";
    const res = await assignUnlocked(a.session_id, newUserId, peran, actor, { alasan: alasan.trim(), exclude: new Set([a.id]) });
    await update("session_assignments", a.id, { status: "diganti" }, actor, `diganti: ${alasan.trim()}`);
    const vs = await where("rule_violations", (v) => v.assignment_id === a.id);
    await updateWhere("rule_violations", vs.map((v) => v.id), () => ({ deleted_at: new Date().toISOString() }), actor, "hapus");
    const s = await recomputeSessionStatus(a.session_id, actor);
    if (s) {
      const L = await loadLookups();
      const label = sessionLabel(s, L);
      await notify([a.user_id], "jadwal_berubah", { detail: `Anda digantikan ${L.userName(newUserId)} di ${label}. Alasan: ${alasan.trim()}` }, { link: "/saya/jadwal" });
      const partners = (await where("session_assignments", (x) => x.session_id === s.id, { fresh: true })).filter((x) => isActiveAssignment(x) && x.user_id !== newUserId).map((x) => x.user_id);
      if (partners.length) await notify(partners, "jadwal_berubah", { detail: `${peran.toUpperCase()} di ${label} sekarang ${L.userName(newUserId)} (menggantikan ${L.userName(a.user_id)}).` }, { link: "/saya/jadwal" });
    }
    return res;
  });
}
