import { closeForgottenCheckouts, runReminders } from "@/lib/domain/attendance";
import { batchNotifications } from "@/lib/notify";
import { kontrakReminders } from "@/lib/domain/hr";

/**
 * Tugas berkala (panggil tiap 5–10 menit, misalnya lewat Vercel Cron):
 * GET /api/cron?token=<CRON_SECRET>  atau header Authorization: Bearer <CRON_SECRET>
 */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const token = url.searchParams.get("token") ?? req.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  if (!process.env.CRON_SECRET || token !== process.env.CRON_SECRET) return new Response("Unauthorized", { status: 401 });
  // Notifikasi dari seluruh tugas ditulis sekali di akhir (hemat kuota Sheets).
  const { absen, pengingat, kontrak } = await batchNotifications(async () => ({
    absen: await closeForgottenCheckouts(),
    pengingat: await runReminders(),
    // Spesifikasi HR2: pengingat kontrak habis 30 dan 7 hari sebelumnya.
    kontrak: await kontrakReminders(),
  }));
  return Response.json({ ok: true, absen, pengingat, kontrak, waktu: new Date().toISOString() });
}
