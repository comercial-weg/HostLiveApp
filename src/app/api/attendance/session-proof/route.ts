import { currentUser } from "@/lib/auth";
import { all } from "@/lib/db";
import { can, canSeeBrand, isManagerial } from "@/lib/rbac";
import { loadLookups, sessionNumber } from "@/lib/domain/common";
import { isActiveAssignment } from "@/lib/domain/schedule";
import { Pdf, nextDocNumber, pdfResponse } from "@/lib/pdf";
import { readFile } from "@/lib/storage";
import { fmtDate, fmtRange, fmtTime } from "@/lib/time";

/** Session Proof per orang per periode (lampiran pengajuan pembayaran). */
export async function GET(req: Request) {
  const u = await currentUser();
  if (!u) return new Response("Unauthorized", { status: 401 });
  const url = new URL(req.url);
  const userId = url.searchParams.get("user") || u.id;
  const from = url.searchParams.get("from") ?? "";
  const to = url.searchParams.get("to") ?? "";
  const brandFilter = url.searchParams.get("brand") ?? "";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) return new Response("Parameter from/to wajib (YYYY-MM-DD)", { status: 400 });
  const self = userId === u.id;
  // Host/OP (peran "I" di absensi) hanya boleh mencetak Session Proof miliknya sendiri.
  if (!self && !(can(u, "absensi", "L") && isManagerial(u))) return new Response("Forbidden", { status: 403 });

  const [L, sessions, assignments, logs] = await Promise.all([loadLookups(), all("live_sessions"), all("session_assignments"), all("attendance_logs")]);
  const sMap = new Map(sessions.map((s) => [s.id, s]));
  const rows = assignments
    .filter((a) => a.user_id === userId && isActiveAssignment(a))
    .map((a) => ({ a, s: sMap.get(a.session_id)! }))
    .filter(({ s }) => s && s.tanggal >= from && s.tanggal <= to && s.status !== "batal")
    .filter(({ s }) => (!brandFilter || s.brand_id === brandFilter) && (self || canSeeBrand(u, s.brand_id)))
    .map(({ a, s }) => {
      const my = logs.filter((l) => l.assignment_id === a.id && l.aktif);
      return { a, s, masuk: my.find((l) => l.jenis === "masuk"), pulang: my.find((l) => l.jenis === "pulang") };
    })
    .filter((r) => r.masuk || r.a.status === "tidak_hadir")
    .sort((x, y) => x.s.mulai_at.localeCompare(y.s.mulai_at));

  const images = new Map<string, Buffer>();
  for (const r of rows) {
    for (const l of [r.masuk, r.pulang]) {
      const id = l?.foto_url?.split("/api/files/")[1];
      if (!id || images.has(l!.id)) continue;
      try {
        const f = await readFile(id);
        if (f && /image\/(jpe?g|png)/.test(f.mime)) images.set(l!.id, f.buf);
      } catch {
        /* foto tidak tersedia */
      }
    }
  }

  const nomor = await nextDocNumber("SP", to);
  const pdf = new Pdf({ nomor });
  await pdf.kop("SESSION PROOF", `${L.brandName(brandFilter) !== "-" ? L.brandName(brandFilter) : "Host Live"} · ${fmtDate(from)} – ${fmtDate(to)}`);
  const totalMenit = rows.reduce((t, r) => t + (r.a.durasi_bayar_menit ?? 0), 0);
  pdf.info([
    ["Nama", L.user.get(userId)?.nama_lengkap ?? L.userName(userId)],
    ["Peran", [...new Set(rows.map((r) => r.a.peran.toUpperCase()))].join(", ") || "-"],
    ["Periode", `${fmtDate(from)} – ${fmtDate(to)}`],
    ["Sumber", "Absensi sistem"],
    ["Total sesi / durasi dibayar", `${rows.length} sesi · ${(totalMenit / 60).toLocaleString("id-ID", { maximumFractionDigits: 2 })} jam`],
  ]);
  const data = rows.map((r, i) => {
    const notes = [
      r.a.status === "tidak_hadir" ? "Tidak hadir" : "",
      (r.a.menit_terlambat ?? 0) > 0 ? `Terlambat ${r.a.menit_terlambat} mnt` : "",
      r.pulang?.status === "pulang_awal" ? "Pulang awal" : "",
      r.pulang?.status === "otomatis_tutup" ? "Check-out ditutup otomatis" : "",
      r.masuk?.is_manual || r.pulang?.is_manual ? "MANUAL" : "",
      r.masuk?.status === "luar_lokasi" || r.pulang?.status === "luar_lokasi" ? "Di luar lokasi" : "",
      r.a.terverifikasi ? "" : "Belum diverifikasi",
    ].filter(Boolean).join("; ");
    return {
      no: i + 1,
      tanggal: fmtDate(r.s.tanggal),
      sesi: `${L.brandName(r.s.brand_id)} · ${L.platformName(r.s.platform_id)}\nSesi ${sessionNumber(r.s, sessions)} ${fmtRange(r.s.mulai_at, r.s.selesai_at)}\nMasuk ${r.masuk ? fmtTime(r.masuk.waktu_server) : "-"} · Pulang ${r.pulang ? fmtTime(r.pulang.waktu_server) : "-"}`,
      masuk: r.masuk?.id ?? "",
      pulang: r.pulang?.id ?? "",
      durasi: `${((r.a.durasi_bayar_menit ?? 0) / 60).toLocaleString("id-ID", { maximumFractionDigits: 2 })} jam`,
      catatan: notes,
    };
  });
  pdf.table(
    [
      { key: "no", label: "No", width: 4, align: "center" },
      { key: "tanggal", label: "Tanggal", width: 10 },
      { key: "sesi", label: "Sesi dan jam", width: 22 },
      { key: "masuk", label: "Foto masuk", width: 13 },
      { key: "pulang", label: "Foto pulang", width: 13 },
      { key: "durasi", label: "Durasi dibayar", width: 10, align: "right" },
      { key: "catatan", label: "Catatan", width: 18 },
    ],
    data,
    {
      rowHeight: () => 70,
      drawCell: (key, r, x, y, w, h) => {
        if (key !== "masuk" && key !== "pulang") return false;
        const img = images.get(String(r[key]));
        if (img) {
          try {
            pdf.doc.image(img, x + 3, y + 3, { fit: [w - 6, h - 6], align: "center", valign: "center" });
          } catch {
            pdf.doc.fontSize(7).text("(foto rusak)", x + 3, y + 3, { width: w - 6 });
          }
        } else {
          pdf.doc.fontSize(7).text(r[key] ? "(tanpa foto)" : "-", x + 3, y + 3, { width: w - 6 });
        }
        return true;
      },
      totalRow: { no: "", tanggal: "", sesi: "TOTAL", masuk: "", pulang: "", durasi: `${(totalMenit / 60).toLocaleString("id-ID", { maximumFractionDigits: 2 })} jam`, catatan: "" },
    },
  );
  const buf = await pdf.finish({ jenis: "session_proof", sumber_tabel: "users", sumber_id: userId, actorId: u.id });
  return pdfResponse(buf, `session-proof_${L.userName(userId)}_${from}_${to}.pdf`);
}
