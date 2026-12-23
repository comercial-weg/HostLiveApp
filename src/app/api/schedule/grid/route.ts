import * as XLSX from "xlsx";
import { currentUser } from "@/lib/auth";
import { all, find } from "@/lib/db";
import { can, canSeeBrand, ownOnly } from "@/lib/rbac";
import { loadLookups } from "@/lib/domain/common";
import { buildGrid, personText } from "@/lib/domain/schedule-grid";
import { SLOT_KELAS } from "@/lib/domain/slot";
import { todayWib } from "@/lib/time";

/** Ekspor tabel jadwal keseluruhan ke Excel dengan tata letak seperti sheet tim (poin 10.4). */
export async function GET(req: Request) {
  const u = await currentUser();
  if (!u) return new Response("Unauthorized", { status: 401 });
  if (!can(u, "jadwal") || ownOnly(u, "jadwal")) return new Response("Forbidden", { status: 403 });
  const sp = new URL(req.url).searchParams;
  const week = await find("schedule_weeks", sp.get("week") ?? "");
  if (!week || !canSeeBrand(u, week.brand_id)) return new Response("Not found", { status: 404 });
  const platform = sp.get("platform") ?? "";
  const [L, sessions, assignments, campaigns] = await Promise.all([loadLookups(), all("live_sessions"), all("session_assignments"), all("campaigns")]);
  const mine = sessions.filter((s) => s.week_id === week.id && (!platform || s.platform_id === platform));
  const grid = buildGrid({ L, monday: week.tgl_mulai_minggu, today: todayWib(), sessions: mine, allSessions: sessions, assignments, campaigns });

  const brand = L.brandName(week.brand_id);
  const aoa: (string | number)[][] = [];
  const merges: XLSX.Range[] = [];
  const width = 2 + grid.days.length;
  const push = (r: (string | number)[]) => aoa.push(r);
  push([`JADWAL ${brand.toUpperCase()} · ${grid.days[0].label} – ${grid.days[6].label} ${week.tgl_mulai_minggu.slice(0, 4)} · status ${week.status}`]);
  merges.push({ s: { r: 0, c: 0 }, e: { r: 0, c: width - 1 } });
  for (const b of grid.blocks) {
    push([]);
    push([`${brand.toUpperCase()} ${b.nama.toUpperCase()}`]);
    merges.push({ s: { r: aoa.length - 1, c: 0 }, e: { r: aoa.length - 1, c: width - 1 } });
    push(["SESSION", "PERAN", ...grid.days.map((d) => `${d.hari} ${d.label}${d.event ? ` [${d.event.badge}${d.event.hariKe > 1 ? ` H${d.event.hariKe}` : ""}]` : ""}`)]);
    for (const r of b.rows) {
      const label = `${r.mulai} - ${r.selesai}${r.lintasMalam ? " (selesai dini hari berikutnya)" : ""}`;
      const cell = (date: string, sub: "host" | "op") =>
        (r.cells[date] ?? [])
          .map((x) => {
            const people = sub === "host" ? x.hosts : x.ops;
            const need = Math.max(0, (sub === "host" ? x.butuhHost : x.butuhOp) - people.length);
            const parts = [...people.map((p) => personText(p) + (p.bentrok ? " [BENTROK]" : "")), ...Array(need).fill(sub === "host" ? "TBA" : "OP kosong")];
            return parts.join(" + ") || "-";
          })
          .join(" | ");
      push([label, "HOST", ...grid.days.map((d) => cell(d.date, "host"))]);
      if (r.adaOp) push(["", "OP", ...grid.days.map((d) => cell(d.date, "op"))]);
    }
  }
  push([]);
  push(["Ringkasan", "", `${grid.ringkas.terisi}/${grid.ringkas.total} slot terisi host`, `${SLOT_KELAS.kosong.label}: ${grid.ringkas.kosong}`, `${SLOT_KELAS.tanpa_host.label}: ${grid.ringkas.tanpa_host}`, `${SLOT_KELAS.tanpa_op.label}: ${grid.ringkas.tanpa_op}`, `Bentrok: ${grid.ringkas.bentrok}`]);

  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws["!merges"] = merges;
  ws["!cols"] = [{ wch: 30 }, { wch: 7 }, ...grid.days.map(() => ({ wch: 22 }))];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Jadwal");
  const buf = XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
  const filename = `jadwal_${brand}_${week.tgl_mulai_minggu}.xlsx`.replace(/[^\w.-]+/g, "_");
  return new Response(new Uint8Array(buf), {
    headers: {
      "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "content-disposition": `attachment; filename="${filename}"`,
    },
  });
}
