"use server";
import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { ActionResult, safe, str } from "@/lib/action";
import { AVAIL_BLOCKS, saveAvailability } from "@/lib/domain/schedule";
import { addDays, mondayOf } from "@/lib/time";

export const saveAvailabilityAction = safe(async (_p: ActionResult | null, fd: FormData) => {
  const u = await requireUser("pengajuan", "I");
  const monday = mondayOf(str(fd, "minggu"));
  const entries = [];
  for (let i = 0; i < 7; i++) {
    const tanggal = addDays(monday, i);
    for (let b = 0; b < AVAIL_BLOCKS.length; b++) {
      const preferensi = str(fd, `p_${tanggal}_${b}`);
      if (["bisa", "tidak", "lebih_suka"].includes(preferensi)) {
        entries.push({ tanggal, jam_mulai: AVAIL_BLOCKS[b][0], jam_selesai: AVAIL_BLOCKS[b][1], preferensi });
      }
    }
  }
  await saveAvailability(u.id, monday, entries);
  revalidatePath("/ketersediaan");
  return { ok: true, message: `Ketersediaan tersimpan (${entries.length} blok).` };
});
