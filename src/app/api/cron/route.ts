import { closeForgottenCheckouts, runReminders } from "@/lib/domain/attendance";

/**
 * Tugas berkala (panggil tiap 5–10 menit, misalnya lewat Vercel Cron):
 * GET /api/cron?token=<CRON_SECRET>  atau header Authorization: Bearer <CRON_SECRET>
 */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const token = url.searchParams.get("token") ?? req.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  if (!process.env.CRON_SECRET || token !== process.env.CRON_SECRET) return new Response("Unauthorized", { status: 401 });
  const absen = await closeForgottenCheckouts();
  const pengingat = await runReminders();
  return Response.json({ ok: true, absen, pengingat, waktu: new Date().toISOString() });
}
