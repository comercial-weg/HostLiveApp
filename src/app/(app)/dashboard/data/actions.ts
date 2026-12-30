"use server";
import { revalidatePath } from "next/cache";
import { actorOf, requireUser } from "@/lib/auth";
import { ActionResult, safe, str } from "@/lib/action";
import { lockWeek, resolveReport, unlockWeek } from "@/lib/domain/data-status";

export const lockWeekAction = safe(async (_p: ActionResult | null, fd: FormData) => {
  const u = await requireUser();
  const n = await lockWeek(u, str(fd, "brand_id"), str(fd, "minggu"), await actorOf(u));
  revalidatePath("/dashboard", "layout");
  return { ok: true, message: `Minggu dikunci: ${n} sesi berstatus final.` };
});

export const unlockWeekAction = safe(async (_p: ActionResult | null, fd: FormData) => {
  const u = await requireUser();
  await unlockWeek(u, str(fd, "brand_id"), str(fd, "minggu"), str(fd, "alasan"), await actorOf(u));
  revalidatePath("/dashboard", "layout");
  return { ok: true, message: "Kunci dibuka. Data bisa diunggah ulang." };
});

export const resolveReportAction = safe(async (_p: ActionResult | null, fd: FormData) => {
  const u = await requireUser();
  await resolveReport(u, str(fd, "report_id"), str(fd, "cara") === "tanpa_file" ? "tanpa_file" : "cocok", await actorOf(u));
  revalidatePath("/dashboard/data");
  return { ok: true, message: "Status diperbarui menjadi Terverifikasi." };
});
