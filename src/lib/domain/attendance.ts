import "server-only";
import { createHmac, randomBytes, timingSafeEqual } from "crypto";
import { Actor, Row, RuleError, all, find, findOrThrow, insert, update, updateWhere, where } from "../db";
import { getSettings } from "../settings";
import { dataUrlToBuffer, saveFile, sha256 } from "../storage";
import { addDays, fmtDate, fmtRange, minutesBetween, todayWib, wibParts, wibToIso } from "../time";
import { notify, usersWithRole } from "../notify";
import { distanceMeters, loadLookups, sessionLabel, sessionMinutes } from "./common";
import { isActiveAssignment } from "./schedule";
import { ingatkanTalenta } from "./lembur";

/**
 * M4 Absensi foto per sesi. Waktu selalu dari server. Watermark ditempel di
 * HP (canvas) dan memuat kode sekali pakai yang diterbitkan server, sehingga
 * server bisa memastikan foto diambil lewat aplikasi pada waktu itu.
 *
 * Kontrak untuk modul lain:
 *  - checkIn → session_assignments.status = hadir | terlambat, menit_terlambat.
 *  - checkOut / tutup otomatis / absen manual pulang → durasi_bayar_menit =
 *    irisan [jadwal] ∩ [masuk, pulang] (menit).
 *  - approveAttendance → session_assignments.terverifikasi = true.
 */

export type Jenis = "masuk" | "pulang";
const TOKEN_TTL_MS = 5 * 60_000;

function secret() {
  return process.env.AUTH_SECRET ?? "dev-secret-ganti-di-produksi";
}

function sign(assignmentId: string, jenis: Jenis, code: string, time: string) {
  return createHmac("sha256", secret()).update(`${assignmentId}|${jenis}|${code}|${time}`).digest("hex");
}

export type CaptureToken = { code: string; serverTime: string; token: string };

export function issueCaptureToken(assignmentId: string, jenis: Jenis): CaptureToken {
  const code = randomBytes(3).toString("hex").toUpperCase();
  const serverTime = new Date().toISOString();
  return { code, serverTime, token: sign(assignmentId, jenis, code, serverTime) };
}

function verifyToken(assignmentId: string, jenis: Jenis, t: CaptureToken) {
  const expected = Buffer.from(sign(assignmentId, jenis, t.code, t.serverTime), "hex");
  const got = Buffer.from(t.token || "", "hex");
  if (expected.length !== got.length || !timingSafeEqual(expected, got)) throw new RuleError("Kode foto tidak valid. Ambil ulang foto.");
  const age = Date.now() - new Date(t.serverTime).getTime();
  if (!(age >= 0 && age <= TOKEN_TTL_MS)) throw new RuleError("Foto kedaluwarsa (lebih dari 5 menit). Ambil ulang foto.");
}

/** Konteks satu penugasan: sesi, studio, label watermark. */
export async function assignmentContext(assignmentId: string) {
  const a = await findOrThrow("session_assignments", assignmentId);
  const s = await findOrThrow("live_sessions", a.session_id);
  const L = await loadLookups();
  const studio = L.studio.get(s.studio_id);
  const sameDay = await where("live_sessions", (x) => x.tanggal === s.tanggal && x.brand_id === s.brand_id && x.platform_id === s.platform_id && x.status !== "batal");
  const nomor = sameDay.sort((x, y) => x.mulai_at.localeCompare(y.mulai_at)).findIndex((x) => x.id === s.id) + 1;
  return {
    a, s, L, studio,
    watermark: {
      nama: L.userName(a.user_id),
      peran: a.peran.toUpperCase(),
      sesi: `${L.brandName(s.brand_id)} · ${L.platformName(s.platform_id)} · Sesi ${nomor} ${fmtRange(s.mulai_at, s.selesai_at)}`,
      studio: studio ? `${studio.nama}${studio.alamat ? " · " + studio.alamat.slice(0, 40) : ""}` : "-",
      koordinat: studio?.lat != null && studio?.lng != null ? `${studio.lat}, ${studio.lng}` : "",
    },
  };
}

export async function logsOf(assignmentId: string, fresh = false) {
  return where("attendance_logs", (l) => l.assignment_id === assignmentId && l.aktif, { fresh });
}

function overlapMinutes(aStart: string, aEnd: string, bStart: string, bEnd: string) {
  const s = Math.max(new Date(aStart).getTime(), new Date(bStart).getTime());
  const e = Math.min(new Date(aEnd).getTime(), new Date(bEnd).getTime());
  return Math.max(0, Math.round((e - s) / 60_000));
}

/** Durasi bayar = irisan jadwal dan jam absen; terlambat dan pulang awal memotong. */
export function payableMinutes(s: Pick<Row<"live_sessions">, "mulai_at" | "selesai_at">, masuk: string, pulang: string) {
  return overlapMinutes(s.mulai_at, s.selesai_at, masuk, pulang);
}

export type AttendanceInput = {
  photoDataUrl: string;
  lat: number | null;
  lng: number | null;
  accuracy?: number | null;
  deviceId: string;
  capture: CaptureToken;
  alasan?: string;
};

export type AttendanceResult =
  | { ok: true; status: string; jarak: number | null; menit: number; deviceBerubah: boolean }
  | { ok: false; needReason: true; jarak: number; radius: number };

async function maybeCloseSession(sessionId: string, actor: Actor) {
  const asg = (await where("session_assignments", (a) => a.session_id === sessionId, { fresh: true })).filter(isActiveAssignment);
  const logs = await where("attendance_logs", (l) => l.aktif && l.jenis === "pulang", { fresh: true });
  const done = asg.every((a) => a.status === "tidak_hadir" || logs.some((l) => l.assignment_id === a.id));
  if (done && asg.length) await update("live_sessions", sessionId, { status: "selesai" }, actor, "selesai");
}

async function checkoutAllowed(s: Row<"live_sessions">) {
  const report = (await where("live_reports", (r) => r.session_id === s.id, { fresh: true }))[0];
  if (!report) return false;
  if (["diajukan", "diverifikasi"].includes(report.status)) return true;
  // Heylocal (ada OP): OP mengisi, host mengonfirmasi; draf dari OP sudah cukup untuk check-out.
  return (s.butuh_op ?? 0) > 0 && report.status === "draf";
}

export async function recordAttendance(assignmentId: string, userId: string, jenis: Jenis, input: AttendanceInput): Promise<AttendanceResult> {
  const { a, s, studio } = await assignmentContext(assignmentId);
  if (a.user_id !== userId) throw new RuleError("Absen hanya untuk sesi milik Anda.");
  if (!isActiveAssignment(a) || a.status === "tidak_hadir") throw new RuleError("Penugasan ini tidak aktif.");
  if (s.status === "batal") throw new RuleError("Sesi dibatalkan.");
  verifyToken(assignmentId, jenis, input.capture);
  if (!input.photoDataUrl) throw new RuleError("Foto wajib diambil dari kamera.");
  if (input.lat == null || input.lng == null || !Number.isFinite(input.lat) || !Number.isFinite(input.lng)) {
    throw new RuleError("Lokasi GPS wajib aktif. Izinkan akses lokasi lalu coba lagi.");
  }

  const st = await getSettings();
  const now = new Date();
  const nowIso = now.toISOString();
  const start = new Date(s.mulai_at).getTime();
  const end = new Date(s.selesai_at).getTime();
  const existing = await logsOf(assignmentId, true);
  const masuk = existing.find((l) => l.jenis === "masuk");

  if (jenis === "masuk") {
    if (masuk) throw new RuleError("Anda sudah check-in untuk sesi ini.");
    if (now.getTime() < start - Number(st.checkin_buka_menit) * 60_000) {
      throw new RuleError(`Check-in dibuka ${st.checkin_buka_menit} menit sebelum sesi.`);
    }
    if (now.getTime() > end) throw new RuleError("Sesi sudah berakhir. Hubungi Koordinator untuk absen manual.");
  } else {
    if (!masuk) throw new RuleError("Belum check-in.");
    if (existing.some((l) => l.jenis === "pulang")) throw new RuleError("Anda sudah check-out.");
    if (now.getTime() > end + Number(st.auto_tutup_checkout_menit) * 60_000) {
      throw new RuleError("Batas check-out terlewat; absen pulang ditutup otomatis. Hubungi Koordinator.");
    }
    if (!(await checkoutAllowed(s))) throw new RuleError("Isi dan ajukan laporan tracker sesi dulu sebelum check-out.");
  }

  // Lokasi
  let jarak: number | null = null;
  const radius = studio?.radius_meter || Number(st.radius_default_meter);
  if (studio?.lat != null && studio?.lng != null) {
    jarak = Math.round(distanceMeters(input.lat, input.lng, studio.lat, studio.lng));
  }
  const luar = jarak != null && jarak > radius;
  if (luar && !input.alasan?.trim()) return { ok: false, needReason: true, jarak: jarak!, radius };

  // Foto
  const { buf, mime } = dataUrlToBuffer(input.photoDataUrl);
  if (buf.length < 2000) throw new RuleError("Foto tidak valid.");
  const hash = sha256(buf);
  const dup = await where("attendance_logs", (l) => l.foto_hash === hash, { includeDeleted: true, fresh: true });
  if (dup.length) throw new RuleError("Foto sama dengan foto sebelumnya. Absen ditolak; ambil foto baru.");

  // Status
  let status = "valid";
  let menit = 0;
  if (jenis === "masuk") {
    menit = Math.max(0, minutesBetween(s.mulai_at, nowIso));
    if (menit > Number(st.toleransi_telat_menit)) status = "terlambat";
    else menit = 0;
  } else {
    const early = minutesBetween(nowIso, s.selesai_at);
    if (early > Number(st.toleransi_pulang_awal_menit)) {
      status = "pulang_awal";
      menit = early;
    }
  }
  if (luar) status = "luar_lokasi";

  // Perangkat
  const profile = (await where("worker_profiles", (p) => p.user_id === userId))[0];
  let deviceBerubah = false;
  if (profile) {
    if (!profile.device_id_terdaftar) await update("worker_profiles", profile.id, { device_id_terdaftar: input.deviceId }, { id: userId }, "daftar_perangkat");
    else deviceBerubah = profile.device_id_terdaftar !== input.deviceId;
  }

  const p = wibParts(nowIso);
  const url = await saveFile(buf, `absen_${jenis}_${p.date}_${a.user_id}_${input.capture.code}.jpg`, mime);
  const actor = { id: userId };
  await insert(
    "attendance_logs",
    {
      assignment_id: a.id, jenis, foto_url: url, foto_hash: hash, lat: input.lat, lng: input.lng, jarak_meter: jarak,
      waktu_server: nowIso, device_id: input.deviceId, status, menit_selisih: menit, kode_unik: input.capture.code,
      is_manual: false, alasan_manual: luar ? `Di luar lokasi (${jarak} m): ${input.alasan}` : "", bukti_manual_url: "",
      dicatat_oleh: userId, disetujui_oleh: "", aktif: true,
    },
    actor,
  );

  if (jenis === "masuk") {
    const late = status === "terlambat" || (luar && menit > Number(st.toleransi_telat_menit));
    await update("session_assignments", a.id, { status: late ? "terlambat" : "hadir", menit_terlambat: late ? menit : 0 }, actor, "check_in");
    if (s.status !== "berjalan") await update("live_sessions", s.id, { status: "berjalan" }, actor, "mulai");
  } else {
    await update("session_assignments", a.id, { durasi_bayar_menit: payableMinutes(s, masuk!.waktu_server, nowIso) }, actor, "check_out");
    await maybeCloseSession(s.id, actor);
    await ingatkanTalenta(userId, s.tanggal).catch((e) => console.error("[talenta]", e));
  }
  if (luar || deviceBerubah) {
    const L = await loadLookups();
    await notify(await usersWithRole("koordinator"), "belum_checkin", {
      nama: L.userName(userId),
      sesi: `${sessionLabel(s, L)} — ${luar ? `absen di luar lokasi (${jarak} m)` : ""}${deviceBerubah ? " perangkat berbeda" : ""}, perlu dicek`,
    }, { link: `/absensi?tanggal=${s.tanggal}`, external: false });
  }
  return { ok: true, status, jarak, menit, deviceBerubah };
}

// ── Koordinator ────────────────────────────────────────────────────────────

/** Absen manual (HP rusak, kamera/GPS gagal). Wajib alasan dan bukti; selalu bertanda manual. */
export async function recordManual(
  assignmentId: string,
  jenis: Jenis,
  data: { jam: string; alasan: string; buktiUrl: string },
  actor: Actor,
) {
  if (!data.alasan.trim()) throw new RuleError("Alasan absen manual wajib diisi.");
  if (!data.buktiUrl) throw new RuleError("Bukti pengganti (foto dari HP OP atau screenshot live) wajib diunggah.");
  const a = await findOrThrow("session_assignments", assignmentId);
  const s = await findOrThrow("live_sessions", a.session_id);
  if (a.user_id === actor?.id) throw new RuleError("Absen manual dicatat oleh Koordinator, bukan diri sendiri.");
  // Jam WIB di tanggal sesi; jam sebelum jam mulai pada sesi lewat tengah malam berarti hari berikutnya.
  if (!/^\d{2}:\d{2}$/.test(data.jam)) throw new RuleError("Jam wajib diisi (format JJ:MM).");
  const crosses = wibParts(s.selesai_at).date !== s.tanggal;
  const waktu = crosses && data.jam <= wibParts(s.selesai_at).time
    ? wibToIso(addDays(s.tanggal, 1), data.jam)
    : wibToIso(s.tanggal, data.jam);
  const st = await getSettings();
  const existing = await logsOf(assignmentId, true);
  const masuk = existing.find((l) => l.jenis === "masuk");
  if (jenis === "pulang" && !masuk) throw new RuleError("Catat absen masuk dulu.");
  const lama = existing.filter((x) => x.jenis === jenis).map((l) => l.id);
  if (lama.length) await updateWhere("attendance_logs", lama, () => ({ aktif: false }), actor, "ganti_manual");

  let menit = 0;
  if (jenis === "masuk") {
    menit = Math.max(0, minutesBetween(s.mulai_at, waktu));
    if (menit <= Number(st.toleransi_telat_menit)) menit = 0;
  } else {
    const early = minutesBetween(waktu, s.selesai_at);
    if (early > Number(st.toleransi_pulang_awal_menit)) menit = early;
  }
  await insert(
    "attendance_logs",
    {
      assignment_id: a.id, jenis, foto_url: data.buktiUrl, foto_hash: "", lat: null, lng: null, jarak_meter: null,
      waktu_server: waktu, device_id: "", status: "manual", menit_selisih: menit, kode_unik: "",
      is_manual: true, alasan_manual: data.alasan, bukti_manual_url: data.buktiUrl,
      dicatat_oleh: actor?.id ?? "", disetujui_oleh: actor?.id ?? "", aktif: true,
    },
    actor,
  );
  if (jenis === "masuk") {
    await update("session_assignments", a.id, { status: menit ? "terlambat" : "hadir", menit_terlambat: menit }, actor, "absen_manual");
    const pulang = existing.find((l) => l.jenis === "pulang");
    if (pulang) await update("session_assignments", a.id, { durasi_bayar_menit: payableMinutes(s, waktu, pulang.waktu_server) }, actor, "absen_manual");
    if (!["berjalan", "selesai"].includes(s.status)) await update("live_sessions", s.id, { status: "berjalan" }, actor, "mulai");
  } else {
    await update("session_assignments", a.id, { durasi_bayar_menit: payableMinutes(s, masuk!.waktu_server, waktu) }, actor, "absen_manual");
    await maybeCloseSession(s.id, actor);
    await ingatkanTalenta(a.user_id, s.tanggal).catch((e) => console.error("[talenta]", e));
  }
}

/** Menyetujui banyak penugasan sekaligus: absensi dianggap terverifikasi. */
export const STATUS_PERLU_CEK = ["luar_lokasi", "pulang_awal", "otomatis_tutup", "manual", "terlambat"];

/**
 * `massal`: baris bermasalah (status perlu cek yang belum disetujui, atau HP
 * berbeda dari yang terdaftar) tidak ikut disetujui (Brief UI/UX F8); baris
 * itu disetujui satu per satu.
 */
export async function approveAttendance(assignmentIds: string[], actor: Actor, opts: { massal?: boolean } = {}) {
  const done: string[] = [];
  const skipped: string[] = [];
  const problem: string[] = [];
  const profiles = opts.massal ? await all("worker_profiles") : [];
  for (const id of assignmentIds) {
    const a = await find("session_assignments", id);
    if (!a) continue;
    const logs = await logsOf(id, true);
    const hasMasuk = logs.some((l) => l.jenis === "masuk" && l.status !== "ditolak");
    const hasPulang = logs.some((l) => l.jenis === "pulang" && l.status !== "ditolak");
    if (a.status !== "tidak_hadir" && (!hasMasuk || !hasPulang)) {
      skipped.push(id);
      continue;
    }
    if (opts.massal) {
      const dev = profiles.find((p) => p.user_id === a.user_id)?.device_id_terdaftar;
      const bad = logs.some((l) => l.status !== "ditolak" && ((STATUS_PERLU_CEK.includes(l.status) && !l.disetujui_oleh) || (!!dev && !!l.device_id && l.device_id !== dev)));
      if (bad) {
        problem.push(id);
        continue;
      }
    }
    const belum = logs.filter((l) => !l.disetujui_oleh && l.status !== "ditolak").map((l) => l.id);
    if (belum.length) await updateWhere("attendance_logs", belum, () => ({ disetujui_oleh: actor?.id ?? "" }), actor, "setujui");
    await update("session_assignments", id, { terverifikasi: true }, actor, "verifikasi_absen");
    done.push(id);
  }
  return { done: done.length, skipped: skipped.length, problem: problem.length };
}

export async function rejectLog(logId: string, alasan: string, actor: Actor) {
  if (!alasan.trim()) throw new RuleError("Alasan penolakan wajib diisi.");
  const l = await findOrThrow("attendance_logs", logId);
  await update("attendance_logs", logId, { status: "ditolak", alasan_manual: [l.alasan_manual, `Ditolak: ${alasan}`].filter(Boolean).join(" · "), disetujui_oleh: actor?.id ?? "" }, actor, "tolak");
  const patch: Partial<Row<"session_assignments">> = { terverifikasi: false };
  if (l.jenis === "masuk") Object.assign(patch, { status: "tidak_hadir", durasi_bayar_menit: 0 });
  if (l.jenis === "pulang") patch.durasi_bayar_menit = 0;
  await update("session_assignments", l.assignment_id, patch, actor, "tolak_absen");
}

/** Pengecualian pulang awal: durasi bayar dihitung sampai jam selesai jadwal. */
export async function exceptEarlyLeave(assignmentId: string, alasan: string, actor: Actor) {
  if (!alasan.trim()) throw new RuleError("Alasan pengecualian wajib diisi.");
  const a = await findOrThrow("session_assignments", assignmentId);
  const s = await findOrThrow("live_sessions", a.session_id);
  const logs = await logsOf(assignmentId, true);
  const masuk = logs.find((l) => l.jenis === "masuk");
  const pulang = logs.find((l) => l.jenis === "pulang");
  if (!masuk || !pulang) throw new RuleError("Absen masuk/pulang belum lengkap.");
  await update("attendance_logs", pulang.id, { alasan_manual: [pulang.alasan_manual, `Pengecualian pulang awal: ${alasan}`].filter(Boolean).join(" · "), disetujui_oleh: actor?.id ?? "" }, actor, "pengecualian_pulang_awal");
  await update("session_assignments", a.id, { durasi_bayar_menit: payableMinutes(s, masuk.waktu_server, s.selesai_at) }, actor, "pengecualian_pulang_awal");
}

/** Menyetujui absen di luar lokasi (status log kembali dihitung valid/terlambat). */
export async function approveOutOfRange(logId: string, actor: Actor) {
  const l = await findOrThrow("attendance_logs", logId);
  if (l.status !== "luar_lokasi") throw new RuleError("Log ini tidak berstatus di luar lokasi.");
  const st = await getSettings();
  const status = l.jenis === "masuk"
    ? (l.menit_selisih ?? 0) > Number(st.toleransi_telat_menit) ? "terlambat" : "valid"
    : (l.menit_selisih ?? 0) > 0 ? "pulang_awal" : "valid";
  return update("attendance_logs", logId, { status, disetujui_oleh: actor?.id ?? "" }, actor, "setujui_luar_lokasi");
}

// ── Otomatis (cron) ────────────────────────────────────────────────────────

/** Menutup check-out yang terlupa dan menandai tidak hadir. Idempoten. */
export async function closeForgottenCheckouts() {
  const st = await getSettings();
  const now = Date.now();
  const graceMs = Number(st.auto_tutup_checkout_menit) * 60_000;
  const [sessions, assignments, logs] = await Promise.all([
    all("live_sessions", { fresh: true }),
    all("session_assignments", { fresh: true }),
    all("attendance_logs", { fresh: true }),
  ]);
  let ditutup = 0;
  let tidakHadir = 0;
  const touched = new Set<string>();
  for (const s of sessions) {
    if (s.status === "batal" || s.status === "selesai") continue;
    const end = new Date(s.selesai_at).getTime();
    if (now < end) continue;
    for (const a of assignments.filter((x) => x.session_id === s.id && isActiveAssignment(x))) {
      const mine = logs.filter((l) => l.assignment_id === a.id && l.aktif);
      const masuk = mine.find((l) => l.jenis === "masuk" && l.status !== "ditolak");
      const pulang = mine.find((l) => l.jenis === "pulang");
      if (!masuk && ["dijadwalkan", "dikonfirmasi"].includes(a.status)) {
        await update("session_assignments", a.id, { status: "tidak_hadir", durasi_bayar_menit: 0 }, null, "tidak_hadir_otomatis");
        tidakHadir++;
        touched.add(s.id);
      } else if (masuk && !pulang && now >= end + graceMs) {
        await insert(
          "attendance_logs",
          {
            assignment_id: a.id, jenis: "pulang", foto_url: "", foto_hash: "", lat: null, lng: null, jarak_meter: null,
            waktu_server: s.selesai_at, device_id: "", status: "otomatis_tutup", menit_selisih: 0, kode_unik: "",
            is_manual: false, alasan_manual: "Lupa check-out; ditutup otomatis di jam slot", bukti_manual_url: "",
            dicatat_oleh: "system", disetujui_oleh: "", aktif: true,
          },
          null,
        );
        await update("session_assignments", a.id, { durasi_bayar_menit: payableMinutes(s, masuk.waktu_server, s.selesai_at) }, null, "tutup_otomatis");
        ditutup++;
        touched.add(s.id);
      }
    }
  }
  for (const sid of touched) await maybeCloseSession(sid, null);
  return { ditutup, tidakHadir };
}

/** Pengingat H-1 19.00, 2 jam sebelum sesi, dan belum check-in 10 menit setelah mulai. Idempoten lewat ref. */
export async function runReminders() {
  const [sessions, assignments, logs, weeks, notifs] = await Promise.all([
    all("live_sessions"),
    all("session_assignments"),
    all("attendance_logs"),
    all("schedule_weeks"),
    all("notifications", { fresh: true }),
  ]);
  const sent = new Set(
    notifs.map((n) => (n.payload && typeof n.payload === "object" ? (n.payload as { ref?: string }).ref : undefined)).filter(Boolean) as string[],
  );
  const published = new Set(weeks.filter((w) => w.status === "terbit").map((w) => w.id));
  const L = await loadLookups();
  const now = Date.now();
  const nowP = wibParts(new Date());
  const tomorrow = new Date(new Date(todayWib() + "T00:00:00Z").getTime() + 86_400_000).toISOString().slice(0, 10);
  const koordinator = await usersWithRole("koordinator");
  let n = 0;
  for (const s of sessions) {
    if (!published.has(s.week_id) || s.status === "batal") continue;
    const start = new Date(s.mulai_at).getTime();
    const asg = assignments.filter((a) => a.session_id === s.id && isActiveAssignment(a));
    for (const a of asg) {
      const label = sessionLabel(s, L);
      if (s.tanggal === tomorrow && nowP.hour >= 19 && !sent.has(`h1:${a.id}`)) {
        await notify([a.user_id], "pengingat_h1", { ref: `h1:${a.id}`, tanggal: fmtDate(s.tanggal), sesi: label }, { link: "/sesi" });
        n++;
      }
      if (start - now <= 2 * 3_600_000 && start > now && !sent.has(`2j:${a.id}`)) {
        await notify([a.user_id], "pengingat_2jam", { ref: `2j:${a.id}`, sesi: label, jam: fmtRange(s.mulai_at, s.selesai_at) }, { link: "/sesi" });
        n++;
      }
      const hasMasuk = logs.some((l) => l.assignment_id === a.id && l.aktif && l.jenis === "masuk");
      if (!hasMasuk && now - start >= 10 * 60_000 && now < new Date(s.selesai_at).getTime() && !sent.has(`bc:${a.id}`)) {
        await notify(koordinator, "belum_checkin", { ref: `bc:${a.id}`, nama: L.userName(a.user_id), sesi: label }, { link: `/absensi?tanggal=${s.tanggal}` });
        n++;
      }
    }
    // Slot kosong H-2 jam → Koordinator dan Manager.
    if (asg.filter((a) => a.peran === "host").length < (s.butuh_host ?? 1) && ["kosong", "terjadwal"].includes(s.status) && start - now <= 2 * 3_600_000 && start > now && !sent.has(`k2:${s.id}`)) {
      const targets = [...koordinator, ...(await usersWithRole("manager"))];
      await notify(targets, "slot_kosong", { ref: `k2:${s.id}`, brand: L.brandName(s.brand_id), minggu: fmtDate(s.tanggal), jumlah: 1, jam: sessionMinutes(s) / 60 }, { link: `/jadwal/sesi/${s.id}` });
      n++;
    }
  }
  return { terkirim: n };
}
