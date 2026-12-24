import * as XLSX from "xlsx";
import PDFDocument from "pdfkit";
import type { Grid } from "@/lib/domain/schedule-grid";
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
  if (sp.get("format") === "pdf") {
    const buf = await gridPdf(grid, `JADWAL ${brand.toUpperCase()}`, `${grid.days[0].label} – ${grid.days[6].label} ${week.tgl_mulai_minggu.slice(0, 4)} · status ${week.status}`);
    return new Response(new Uint8Array(buf), {
      headers: {
        "content-type": "application/pdf",
        "content-disposition": `inline; filename="${`jadwal_${brand}_${week.tgl_mulai_minggu}.pdf`.replace(/[^\w.-]+/g, "_")}"`,
      },
    });
  }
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

/** PDF landscape dengan tata letak tabel yang sama (poin 10.4: cetak/ekspor PDF). */
function gridPdf(grid: Grid, judul: string, sub: string): Promise<Buffer> {
  const doc = new PDFDocument({ size: "A4", layout: "landscape", margin: 24, bufferPages: true });
  const chunks: Buffer[] = [];
  doc.on("data", (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((res) => doc.on("end", () => res(Buffer.concat(chunks))));
  const left = 24;
  const width = doc.page.width - 48;
  const bottom = doc.page.height - 30;
  const wSesi = 64;
  const wPeran = 30;
  const wDay = (width - wSesi - wPeran) / grid.days.length;
  const xDay = (i: number) => left + wSesi + wPeran + i * wDay;
  const box = (x: number, y: number, w: number, h: number, fill?: string) => {
    if (fill) doc.rect(x, y, w, h).fill(fill);
    doc.rect(x, y, w, h).lineWidth(0.4).strokeColor("#cbd5e1").stroke();
    doc.fillColor("#0f172a");
  };

  doc.font("Helvetica-Bold").fontSize(12).text(judul, left, 24);
  doc.font("Helvetica").fontSize(8).fillColor("#475569").text(sub + ` · dicetak ${new Date().toLocaleString("id-ID", { timeZone: "Asia/Jakarta" })} WIB`);
  doc.fillColor("#0f172a");
  let y = doc.y + 6;

  const header = () => {
    const h = 26;
    box(left, y, wSesi, h, "#f1f5f9");
    box(left + wSesi, y, wPeran, h, "#f1f5f9");
    doc.font("Helvetica-Bold").fontSize(7).text("SESSION", left + 3, y + 9).text("PERAN", left + wSesi + 2, y + 9);
    grid.days.forEach((d, i) => {
      box(xDay(i), y, wDay, h, d.today ? "#4f46e5" : d.event ? "#fee2e2" : d.weekend ? "#f1f5f9" : "#ffffff");
      doc.fillColor(d.today ? "#ffffff" : "#0f172a").font("Helvetica-Bold").fontSize(7).text(`${d.hari} ${d.label}`, xDay(i) + 3, y + 4, { width: wDay - 6 });
      if (d.event) doc.fillColor(d.today ? "#ffffff" : "#be123c").fontSize(6.5).text(`${d.event.badge}${d.event.hariKe > 1 ? ` H${d.event.hariKe}` : ""}`, xDay(i) + 3, y + 14);
      doc.fillColor("#0f172a");
    });
    y += h;
  };
  const ensure = (h: number) => {
    if (y + h > bottom) {
      doc.addPage();
      y = 24;
      header();
    }
  };

  header();
  for (const b of grid.blocks) {
    ensure(16 + 20);
    box(left, y, width, 14, b.nama.toLowerCase().includes("shopee") ? "#f97316" : b.nama.toLowerCase().includes("tiktok") ? "#0f172a" : "#64748b");
    doc.fillColor("#ffffff").font("Helvetica-Bold").fontSize(8).text(b.nama.toUpperCase(), left + 4, y + 3.5);
    doc.fillColor("#0f172a");
    y += 14;
    let eventShown = false;
    for (const r of b.rows) {
      if (r.khususEvent && !eventShown) {
        eventShown = true;
        ensure(12);
        box(left, y, width, 11, "#f8fafc");
        doc.font("Helvetica-Bold").fontSize(6.5).fillColor("#475569").text("Sesi khusus event · jam berbeda dari hari reguler", left + 4, y + 2.5);
        doc.fillColor("#0f172a");
        y += 11;
      }
      const subs = (["host", ...(r.adaOp ? ["op"] : [])] as ("host" | "op")[]);
      const lines = (sub: "host" | "op", date: string) =>
        (r.cells[date] ?? []).flatMap((x) => {
          const ppl = sub === "host" ? x.hosts : x.ops;
          const need = Math.max(0, (sub === "host" ? x.butuhHost : x.butuhOp) - ppl.length);
          return [...ppl.map((p) => personText(p) + (p.bentrok ? " (BENTROK)" : "")), ...Array(need).fill(sub === "host" ? "TBA" : "OP kosong")];
        });
      const heights = subs.map((sub) => Math.max(12, ...grid.days.map((d) => lines(sub, d.date).length * 8.5 + 4)));
      ensure(heights.reduce((a, c) => a + c, 0));
      const y0 = y;
      box(left, y0, wSesi, heights.reduce((a, c) => a + c, 0), "#ffffff");
      doc.font("Helvetica-Bold").fontSize(7).text(`${r.mulai}-${r.selesai}`, left + 3, y0 + 3, { width: wSesi - 6 });
      if (r.lintasMalam) doc.font("Helvetica").fontSize(5.5).fillColor("#6d28d9").text("selesai dini hari berikutnya", left + 3, doc.y, { width: wSesi - 6 }).fillColor("#0f172a");
      subs.forEach((sub, si) => {
        const h = heights[si];
        box(left + wSesi, y, wPeran, h);
        doc.font("Helvetica").fontSize(6.5).fillColor("#64748b").text(sub.toUpperCase(), left + wSesi + 2, y + 3).fillColor("#0f172a");
        grid.days.forEach((d, i) => {
          const cell = r.cells[d.date] ?? [];
          const k = cell[0]?.kelas;
          const fill = !cell.length ? "#e2e8f0" : sub === "host" && k === "kosong" ? "#ffe4e6" : sub === "host" && k === "tanpa_host" ? "#fef3c7" : d.today ? "#eef2ff" : "#ffffff";
          box(xDay(i), y, wDay, h, fill);
          const ls = lines(sub, d.date);
          ls.forEach((t, li) => {
            const muted = t === "OP kosong";
            const alert = t === "TBA" || t.endsWith("(BENTROK)");
            doc.font(alert || muted ? "Helvetica" : "Helvetica-Bold").fontSize(7).fillColor(alert ? "#be123c" : muted ? "#94a3b8" : "#0f172a").text(t, xDay(i) + 3, y + 3 + li * 8.5, { width: wDay - 6, lineBreak: false, ellipsis: true });
          });
          doc.fillColor("#0f172a");
        });
        y += h;
      });
    }
  }
  ensure(20);
  y += 6;
  doc.font("Helvetica").fontSize(7.5).fillColor("#334155").text(
    `Ringkasan: ${grid.ringkas.terisi}/${grid.ringkas.total} slot terisi host · kosong total ${grid.ringkas.kosong} · host kosong (OP ada) ${grid.ringkas.tanpa_host} · tanpa OP ${grid.ringkas.tanpa_op} · bentrok ${grid.ringkas.bentrok}. Abu-abu = tidak ada sesi; merah = kosong total; kuning = host kosong.`,
    left, y, { width },
  );
  const range = doc.bufferedPageRange();
  for (let i = range.start; i < range.start + range.count; i++) {
    doc.switchToPage(i);
    doc.font("Helvetica").fontSize(6.5).fillColor("#94a3b8").text(`Halaman ${i + 1} dari ${range.count}`, left, doc.page.height - 20, { width, align: "right", lineBreak: false });
  }
  doc.end();
  return done;
}
