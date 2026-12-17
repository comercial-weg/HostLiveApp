import { currentUser } from "@/lib/auth";
import { all } from "@/lib/db";
import { loadLookups } from "@/lib/domain/common";
import { isActiveAssignment } from "@/lib/domain/schedule";

function icsDate(iso: string) {
  return iso.replace(/[-:]/g, "").replace(/\.\d{3}/, "");
}

function esc(s: string) {
  return s.replace(/[\\;,]/g, (m) => "\\" + m).replace(/\n/g, "\\n");
}

/** Jadwal pribadi (terbit) dalam format iCalendar untuk Google Calendar. */
export async function GET() {
  const u = await currentUser();
  if (!u) return new Response("Unauthorized", { status: 401 });
  const [L, sessions, assignments, weeks] = await Promise.all([loadLookups(), all("live_sessions"), all("session_assignments"), all("schedule_weeks")]);
  const published = new Set(weeks.filter((w) => w.status === "terbit").map((w) => w.id));
  const sMap = new Map(sessions.map((s) => [s.id, s]));
  const since = new Date(Date.now() - 7 * 86_400_000).toISOString();
  const events = assignments
    .filter((a) => a.user_id === u.id && isActiveAssignment(a))
    .map((a) => ({ a, s: sMap.get(a.session_id) }))
    .filter(({ s }) => s && s.status !== "batal" && published.has(s.week_id) && s.mulai_at >= since);
  const lines = [
    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//HostLive//Jadwal//ID", "CALSCALE:GREGORIAN", "X-WR-CALNAME:Jadwal Live", "X-WR-TIMEZONE:Asia/Jakarta",
  ];
  for (const { a, s } of events) {
    const summary = `Live ${L.brandName(s!.brand_id)} · ${L.platformName(s!.platform_id)} (${a.peran.toUpperCase()})`;
    lines.push(
      "BEGIN:VEVENT",
      `UID:${a.id}@hostlive`,
      `DTSTAMP:${icsDate(new Date().toISOString())}`,
      `DTSTART:${icsDate(s!.mulai_at)}`,
      `DTEND:${icsDate(s!.selesai_at)}`,
      `SUMMARY:${esc(summary)}`,
      `LOCATION:${esc(L.studioName(s!.studio_id))}`,
      "BEGIN:VALARM", "TRIGGER:-PT2H", "ACTION:DISPLAY", "DESCRIPTION:Sesi live 2 jam lagi", "END:VALARM",
      "END:VEVENT",
    );
  }
  lines.push("END:VCALENDAR");
  return new Response(lines.join("\r\n"), {
    headers: { "content-type": "text/calendar; charset=utf-8", "content-disposition": 'attachment; filename="jadwal-live.ics"' },
  });
}
