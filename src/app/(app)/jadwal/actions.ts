"use server";
import { revalidatePath } from "next/cache";
import { actorOf, assertCan, requireUser } from "@/lib/auth";
import { findOrThrow } from "@/lib/db";
import { canSeeBrand, hasRole } from "@/lib/rbac";
import { ActionResult, numOrNull, safe, str } from "@/lib/action";
import {
  addSession, approveEmptySlot, approveWeek, assign, cancelSession, copyPreviousWeek, exceptViolation, generateWeekDraft,
  offerOpenSlot, publishWeek, applySchemeToDate, setPorsi, reviseWeek, setEmptyDecision, submitWeek, unassign, setEmptyDecisionMany, approveEmptyMany,
  editSessionTime, replaceAssignment,
} from "@/lib/domain/schedule";
import { addDays, wibParts } from "@/lib/time";

async function manager(brandId?: string) {
  const u = await requireUser("jadwal");
  assertCan(u, "jadwal", "K");
  if (brandId && !canSeeBrand(u, brandId)) throw new Error("Brand di luar akses Anda.");
  return u;
}

async function brandApprover(brandId: string) {
  const u = await requireUser("jadwal");
  if (!(hasRole(u, "super_admin") || (hasRole(u, "brand_approval") && canSeeBrand(u, brandId)))) {
    throw new Error("Hanya Brand Approval brand terkait yang bisa menyetujui.");
  }
  return u;
}

function done(message?: string): ActionResult {
  revalidatePath("/jadwal", "layout");
  revalidatePath("/approval");
  return { ok: true, message };
}

export const generateAction = safe(async (_p: ActionResult | null, fd: FormData) => {
  const brand = str(fd, "brand_id");
  const u = await manager(brand);
  const mode = str(fd, "mode");
  if (mode === "salin") {
    const r = await copyPreviousWeek(brand, str(fd, "minggu"), await actorOf(u));
    return done(
      `Disalin ${r.jumlah} slot dari minggu lalu.${r.skipped.length ? `\nTidak bisa disalin (${r.skipped.length}):\n${r.skipped.slice(0, 10).join("\n")}` : ""}` +
        (r.eventDates.length ? `\nMinggu ini ada tanggal event (${r.eventDates.join(", ")}). Pakai "Susun ulang" di Skema sesi per tanggal bila jam sesinya berbeda.` : ""),
    );
  }
  const r = await generateWeekDraft(brand, str(fd, "minggu"), await actorOf(u));
  return done(`Draf dibuat: ${r.jumlah} slot dari template.`);
});

export const addSessionAction = safe(async (_p: ActionResult | null, fd: FormData) => {
  const week = await findOrThrow("schedule_weeks", str(fd, "week_id"));
  const u = await manager(week.brand_id);
  await addSession(week.id, {
    tanggal: str(fd, "tanggal"), platform_id: str(fd, "platform_id"), studio_id: str(fd, "studio_id"),
    jam_mulai: str(fd, "jam_mulai"), jam_selesai: str(fd, "jam_selesai"),
    butuh_host: numOrNull(fd, "butuh_host") ?? 1, butuh_op: numOrNull(fd, "butuh_op") ?? 0,
  }, await actorOf(u));
  return done("Slot ditambahkan.");
});

export const weekAction = safe(async (_p: ActionResult | null, fd: FormData) => {
  const week = await findOrThrow("schedule_weeks", str(fd, "week_id"));
  const op = str(fd, "op");
  if (op === "ajukan" || op === "terbit") {
    const u = await manager(week.brand_id);
    if (op === "ajukan") await submitWeek(week.id, await actorOf(u));
    else await publishWeek(week.id, await actorOf(u));
    return done(op === "ajukan" ? "Diajukan ke Brand Approval." : "Jadwal terbit dan dikirim ke host/OP.");
  }
  const u = await brandApprover(week.brand_id);
  if (op === "setujui") await approveWeek(week.id, await actorOf(u));
  else if (op === "revisi") await reviseWeek(week.id, str(fd, "catatan"), await actorOf(u));
  return done(op === "setujui" ? "Jadwal disetujui." : "Dikembalikan untuk revisi.");
});

export const assignAction = safe(async (_p: ActionResult | null, fd: FormData) => {
  const s = await findOrThrow("live_sessions", str(fd, "session_id"));
  const u = await manager(s.brand_id);
  const userId = str(fd, "user_id");
  if (!userId) return { ok: false, error: "Pilih orang." };
  const r = await assign(s.id, userId, str(fd, "peran") === "op" ? "op" : "host", await actorOf(u), { alasan: str(fd, "alasan") || undefined });
  return done(r.warnings.length ? `Ditugaskan dengan ${r.warnings.length} peringatan:\n${r.warnings.map((w) => "• " + w.pesan).join("\n")}${str(fd, "alasan") ? "" : "\nIsi alasan pengecualian sebelum terbit."}` : "Ditugaskan.");
});

export const unassignAction = safe(async (_p: ActionResult | null, fd: FormData) => {
  const a = await findOrThrow("session_assignments", str(fd, "id"));
  const s = await findOrThrow("live_sessions", a.session_id);
  const u = await manager(s.brand_id);
  await unassign(a.id, await actorOf(u), "batal");
  return done("Penugasan dibatalkan.");
});

export const exceptAction = safe(async (_p: ActionResult | null, fd: FormData) => {
  const v = await findOrThrow("rule_violations", str(fd, "id"));
  const s = await findOrThrow("live_sessions", v.session_id);
  const u = await manager(s.brand_id);
  await exceptViolation(v.id, str(fd, "alasan"), await actorOf(u));
  return done("Alasan pengecualian tersimpan.");
});

export const decisionAction = safe(async (_p: ActionResult | null, fd: FormData) => {
  const s = await findOrThrow("live_sessions", str(fd, "session_id"));
  const u = await manager(s.brand_id);
  await setEmptyDecision(s.id, str(fd, "keputusan"), str(fd, "alasan"), await actorOf(u));
  if (str(fd, "keputusan") === "cari_freelance") {
    const n = await offerOpenSlot(s.id);
    return done(`Keputusan tersimpan. Slot ditawarkan ke ${n} freelance.`);
  }
  return done("Keputusan tersimpan.");
});

export const approveEmptyAction = safe(async (_p: ActionResult | null, fd: FormData) => {
  const s = await findOrThrow("live_sessions", str(fd, "session_id"));
  const u = await brandApprover(s.brand_id);
  await approveEmptySlot(s.id, await actorOf(u));
  return done("Slot kosong disetujui.");
});

export const offerAction = safe(async (_p: ActionResult | null, fd: FormData) => {
  const s = await findOrThrow("live_sessions", str(fd, "session_id"));
  await manager(s.brand_id);
  const n = await offerOpenSlot(s.id);
  return done(`Slot ditawarkan ke ${n} freelance yang memenuhi syarat.`);
});

export const cancelSessionAction = safe(async (_p: ActionResult | null, fd: FormData) => {
  const s = await findOrThrow("live_sessions", str(fd, "session_id"));
  const u = await manager(s.brand_id);
  if (!str(fd, "alasan")) return { ok: false, error: "Alasan pembatalan wajib diisi." };
  await cancelSession(s.id, str(fd, "alasan"), await actorOf(u));
  return done("Slot dibatalkan.");
});

export const decisionManyAction = safe(async (_p: ActionResult | null, fd: FormData) => {
  const week = await findOrThrow("schedule_weeks", str(fd, "week_id"));
  const u = await manager(week.brand_id);
  const n = await setEmptyDecisionMany(week.id, str(fd, "keputusan"), str(fd, "alasan"), await actorOf(u));
  return done(n ? `Keputusan tersimpan untuk ${n} slot kosong.` : "Tidak ada slot kosong yang belum diputuskan.");
});

export const approveEmptyManyAction = safe(async (_p: ActionResult | null, fd: FormData) => {
  const week = await findOrThrow("schedule_weeks", str(fd, "week_id"));
  const u = await brandApprover(week.brand_id);
  const n = await approveEmptyMany(week.id, await actorOf(u));
  return done(`${n} slot kosong disetujui.`);
});

export const applySchemeAction = safe(async (_p: ActionResult | null, fd: FormData) => {
  const week = await findOrThrow("schedule_weeks", str(fd, "week_id"));
  const u = await manager(week.brand_id);
  const r = await applySchemeToDate(week.id, str(fd, "tanggal"), await actorOf(u));
  return done(
    `Skema ${r.skema}: ${r.ditambah} slot ditambah, ${r.dibatalkan} slot dibatalkan.` +
      (r.dipertahankan ? `\n${r.dipertahankan} slot di luar skema tetap ada karena sudah berisi orang; batalkan manual bila perlu.` : ""),
  );
});

export const porsiAction = safe(async (_p: ActionResult | null, fd: FormData) => {
  const a = await findOrThrow("session_assignments", str(fd, "id"));
  const s = await findOrThrow("live_sessions", a.session_id);
  const u = await manager(s.brand_id);
  await setPorsi(a.id, numOrNull(fd, "porsi_jam"), await actorOf(u));
  return done("Porsi jam tersimpan.");
});

/** "HH:MM" pada tanggal dasar WIB → ISO; jam selesai ≤ jam mulai berarti hari berikutnya. */
function toIso(date: string, hhmm: string) {
  return new Date(`${date}T${hhmm}:00+07:00`).toISOString();
}

export const editTimeAction = safe(async (_p: ActionResult | null, fd: FormData) => {
  const s = await findOrThrow("live_sessions", str(fd, "session_id"));
  const u = await manager(s.brand_id);
  const mulai = str(fd, "mulai");
  const selesai = str(fd, "selesai");
  if (!/^\d{2}:\d{2}$/.test(mulai) || !/^\d{2}:\d{2}$/.test(selesai)) return { ok: false, error: "Isi jam mulai dan selesai." };
  const base = wibParts(s.mulai_at).date;
  const mulaiIso = toIso(base, mulai);
  let selesaiIso = toIso(base, selesai);
  if (selesaiIso <= mulaiIso) selesaiIso = toIso(addDays(base, 1), selesai);
  const r = await editSessionTime(s.id, mulaiIso, selesaiIso, str(fd, "alasan"), str(fd, "konfirmasi") === "1", await actorOf(u));
  return done(["Jam sesi diubah; orang yang bertugas sudah diberi tahu.", ...r.impact.info].join("\n"));
});

export const replaceAction = safe(async (_p: ActionResult | null, fd: FormData) => {
  const a = await findOrThrow("session_assignments", str(fd, "id"));
  const s = await findOrThrow("live_sessions", a.session_id);
  const u = await manager(s.brand_id);
  const userId = str(fd, "user_id");
  if (!userId) return { ok: false, error: "Pilih pengganti." };
  const r = await replaceAssignment(a.id, userId, str(fd, "alasan"), await actorOf(u));
  return done(`Penugasan diganti; orang lama, orang baru, dan pasangan sudah diberi tahu. Fee sesi ini dihitung untuk pengganti.${r.warnings.length ? `\nPeringatan:\n${r.warnings.map((w) => "• " + w.pesan).join("\n")}` : ""}`);
});

/**
 * Tugaskan satu orang ke banyak slot sekaligus (Brief UI/UX F6). Setiap slot
 * dicek aturan seperti biasa; yang bentrok atau melanggar ditolak dengan
 * alasan, yang lain tetap tersimpan.
 */
export const assignManyAction = safe(async (_p: ActionResult | null, fd: FormData) => {
  const ids = [...new Set(fd.getAll("session_ids").map(String).filter(Boolean))];
  const userId = str(fd, "user_id");
  const peran = str(fd, "peran") === "op" ? "op" : "host";
  if (!userId) return { ok: false, error: "Pilih host atau OP." };
  if (!ids.length) return { ok: false, error: "Centang minimal satu slot di tabel." };
  const ok: string[] = [];
  const ditolak: string[] = [];
  const peringatan: string[] = [];
  for (const id of ids) {
    const s = await findOrThrow("live_sessions", id);
    const u = await manager(s.brand_id);
    const label = `${wibParts(s.mulai_at).date.slice(5).split("-").reverse().join("/")} ${wibParts(s.mulai_at).time}`;
    try {
      const r = await assign(s.id, userId, peran, await actorOf(u), { alasan: str(fd, "alasan") || undefined });
      ok.push(label);
      peringatan.push(...r.warnings.map((w) => `${label}: ${w.pesan}`));
    } catch (e) {
      ditolak.push(`${label}: ${e instanceof Error ? e.message.split("\n")[0] : String(e)}`);
    }
  }
  revalidatePath("/jadwal", "layout");
  revalidatePath("/approval");
  const msg = [
    `${ok.length} dari ${ids.length} slot ditugaskan.`,
    ...(ditolak.length ? ["Ditolak:", ...ditolak.map((d) => "• " + d)] : []),
    ...(peringatan.length ? ["Peringatan (isi alasan pengecualian sebelum terbit):", ...peringatan.map((d) => "• " + d)] : []),
  ].join("\n");
  return ok.length ? { ok: true, message: msg } : { ok: false, error: msg };
});
