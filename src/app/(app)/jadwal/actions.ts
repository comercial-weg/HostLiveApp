"use server";
import { revalidatePath } from "next/cache";
import { actorOf, assertCan, requireUser } from "@/lib/auth";
import { findOrThrow } from "@/lib/db";
import { canSeeBrand, hasRole } from "@/lib/rbac";
import { ActionResult, numOrNull, safe, str } from "@/lib/action";
import {
  addSession, approveEmptySlot, approveWeek, assign, cancelSession, copyPreviousWeek, exceptViolation, generateWeekDraft,
  offerOpenSlot, publishWeek, applySchemeToDate, setPorsi, reviseWeek, setEmptyDecision, submitWeek, unassign, setEmptyDecisionMany, approveEmptyMany,
} from "@/lib/domain/schedule";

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
