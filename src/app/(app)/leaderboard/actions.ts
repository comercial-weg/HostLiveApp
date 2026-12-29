"use server";
import { revalidatePath } from "next/cache";
import { actorOf, requireUser } from "@/lib/auth";
import { insertMany, serialize, where } from "@/lib/db";
import { ActionResult, safe, str } from "@/lib/action";
import { canFreeze, leaderboardWithRising } from "@/lib/domain/analytics";
import { todayWib } from "@/lib/time";

export const freezeAction = safe(async (_p: ActionResult | null, fd: FormData) => {
  const u = await requireUser("leaderboard");
  if (!canFreeze(u)) return { ok: false, error: "Hanya Super Admin atau Manager yang bisa membekukan leaderboard." };
  const bulan = str(fd, "bulan");
  const brand = str(fd, "brand");
  if (!/^\d{4}-\d{2}$/.test(bulan)) return { ok: false, error: "Bulan tidak valid." };
  if (bulan >= todayWib().slice(0, 7)) return { ok: false, error: "Leaderboard hanya bisa dibekukan setelah bulan berakhir." };
  const n = await serialize(`leaderboard:${bulan}:${brand}`, async () => {
    const exists = await where("leaderboard_snapshots", (s) => s.periode === bulan && (s.brand_id || "") === brand, { fresh: true });
    if (exists.length) throw new Error("Leaderboard bulan ini sudah dibekukan.");
    const lb = await leaderboardWithRising(bulan, brand);
    const rows = [...lb.host, ...lb.op].map((r) => ({
      periode: bulan,
      brand_id: brand,
      user_id: r.user_id,
      peran: r.peran,
      skor: Math.round(r.skor * 100) / 100,
      peringkat: r.peringkat,
      komponen: { ...r.komponen, badges: r.badges, memenuhi: r.memenuhi, jam_live: r.jam_live, sesi: r.sesi, nama: r.nama, info: r.info ?? null },
    }));
    await insertMany("leaderboard_snapshots", rows, await actorOf(u));
    return rows.length;
  });
  revalidatePath("/leaderboard");
  return { ok: true, message: `Leaderboard ${bulan} dibekukan (${n} baris).` };
});
