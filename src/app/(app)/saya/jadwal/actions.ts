"use server";
import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { ActionResult, safe, str } from "@/lib/action";
import { confirmAssignment, takeOpenSlot } from "@/lib/domain/schedule";

export const confirmAction = safe(async (_p: ActionResult | null, fd: FormData) => {
  const u = await requireUser("jadwal", "O");
  await confirmAssignment(str(fd, "id"), u.id);
  revalidatePath("/saya/jadwal");
  return { ok: true, message: "Jadwal dikonfirmasi." };
});

export const takeSlotAction = safe(async (_p: ActionResult | null, fd: FormData) => {
  const u = await requireUser("jadwal", "O");
  const peran = str(fd, "peran") === "op" ? "op" : "host";
  await takeOpenSlot(str(fd, "session_id"), peran, u.id);
  revalidatePath("/saya/jadwal");
  return { ok: true, message: "Slot berhasil diambil. Menunggu konfirmasi Koordinator." };
});
