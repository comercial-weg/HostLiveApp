import Link from "next/link";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { all } from "@/lib/db";
import { STATUS_DATA_LABEL, STATUS_DATA_TONE, canLockData, weekData } from "@/lib/domain/data-status";
import { hasRole } from "@/lib/rbac";
import { IMPORT_FIELD_LABEL } from "@/lib/domain/seller-import";
import { addDays, fmtDate, fmtDateTime, mondayOf, todayWib } from "@/lib/time";
import { Alert, Badge, Card, Field, PageHeader, Stat, Table, Td, chip, chipRow, input, rupiah } from "@/components/ui";
import { ActionButton, Form, Submit } from "@/components/form";
import { AutoForm } from "@/components/auto-form";
import { fileStatusMinggu } from "@/lib/domain/bulk-import";
import { lockWeekAction, resolveReportAction, unlockWeekAction } from "./actions";

export const dynamic = "force-dynamic";

/** Spesifikasi O1/O2/O4/D1: status data per sesi dan kunci data mingguan. */
export default async function StatusDataPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const u = await requireUser();
  if (!hasRole(u, "super_admin", "koordinator", "manager")) redirect("/");
  const brands = (await all("brands")).filter((b) => u.brandIds === "all" || (u.brandIds as string[]).includes(b.id));
  const brand = brands.find((b) => b.id === sp.brand) ?? brands[0];
  const minggu = /^\d{4}-\d{2}-\d{2}$/.test(sp.minggu ?? "") ? mondayOf(sp.minggu!) : addDays(mondayOf(todayWib()), -7);
  if (!brand) return <PageHeader title="Status data" desc="Belum ada brand." />;
  const [w, fs] = await Promise.all([weekData(brand.id, minggu), fileStatusMinggu(brand.id, minggu)]);
  const kunci = canLockData(u);
  const cek = w.rows.filter((x) => x.status === "selisih" || x.status === "sementara" || x.status === null);
  const rata = w.rows.filter((x) => x.bagiRata);
  const q = (m: string) => `/dashboard/data?brand=${brand.id}&minggu=${m}`;
  return (
    <div className="space-y-4">
      <PageHeader
        title="Status data"
        desc="Sementara = angka OCR/isian host. Terverifikasi = sudah dicek dengan file bulk. Selisih = file berbeda >1%, cek dulu. Final = minggu dikunci; unggah ulang hanya sebelum dikunci."
        actions={<Link prefetch={false} className="text-sm text-link hover:underline" href="/dashboard/impor">Impor file →</Link>}
      />
      <nav className={chipRow} aria-label="Brand">
        {brands.map((b) => <Link key={b.id} prefetch={false} href={`/dashboard/data?brand=${b.id}&minggu=${minggu}`} className={chip(b.id === brand.id)}>{b.nama}</Link>)}
      </nav>
      <div className="flex flex-wrap items-end gap-2 text-sm">
        <Link prefetch={false} className={chip(false)} href={q(addDays(minggu, -7))}>← Minggu lalu</Link>
        <AutoForm action="/dashboard/data" className="flex items-end gap-2">
          <input type="hidden" name="brand" value={brand.id} />
          <label>Minggu<input type="date" name="minggu" defaultValue={minggu} className={input} /></label>
        </AutoForm>
        <Link prefetch={false} className={chip(false)} href={q(addDays(minggu, 7))}>Minggu depan →</Link>
        <span className="text-slate-500">{fmtDate(minggu)} – {fmtDate(addDays(minggu, 6))}</span>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
        <Stat label="Sementara" value={w.jumlah.sementara} />
        <Stat label="Selisih" value={w.jumlah.selisih} />
        <Stat label="Terverifikasi" value={w.jumlah.terverifikasi} />
        <Stat label="Final" value={w.jumlah.final} />
        <Stat label="Tanpa laporan" value={w.jumlah.tanpa} />
      </div>

      <Card title="File minggu ini">
        <p className="mb-2 text-xs text-slate-500">{fs.sesiLengkap ? "Dua file sesi sudah masuk; leaderboard terhitung. File laporan boleh menyusul." : "Leaderboard menunggu dua file sesi: Shopee Live List dan TikTok Live Analysis."}</p>
        <ul className="divide-y divide-slate-100 text-sm">
          {fs.files.map((f) => (
            <li key={f.jenis} className="flex flex-wrap items-center gap-2 py-2">
              <Badge tone={f.status === "masuk" ? "green" : f.status === "ditolak" ? "red" : "gray"}>{f.status === "masuk" ? "Sudah masuk" : f.status === "ditolak" ? "Ditolak" : "Belum ada"}</Badge>
              <span className="font-medium">{f.label}</span>
              <span className="text-xs text-slate-500">{f.wajib ? "wajib" : "laporan"}</span>
              {f.periodeBeda && <Badge tone="amber">Periode berbeda</Badge>}
              {f.nama && <span className="w-full break-all text-xs text-slate-500 sm:w-auto">{f.nama}{f.waktu ? ` · ${fmtDateTime(f.waktu)}` : ""}</span>}
              {f.pesan && <span className="w-full text-xs text-rose-700">{f.pesan}</span>}
            </li>
          ))}
        </ul>
      </Card>

      <Card title={w.terkunci ? "Minggu ini terkunci (final)" : "Kunci data minggu ini"}>
        {w.terkunci ? (
          <div className="space-y-3 text-sm">
            <p>Dikunci {w.lock ? `${fmtDateTime(w.lock.dikunci_at)}` : ""}. Data tidak bisa diunggah ulang sampai kunci dibuka.</p>
            {kunci && (
              <Form action={unlockWeekAction} className="flex flex-wrap items-end gap-2" confirm="Buka kunci minggu ini? Status kembali sebelum final.">
                <input type="hidden" name="brand_id" value={brand.id} />
                <input type="hidden" name="minggu" value={minggu} />
                <div className="min-w-[220px] flex-1"><Field label="Alasan membuka kunci"><input name="alasan" required className={input} /></Field></div>
                <Submit kind="secondary">Buka kunci</Submit>
              </Form>
            )}
          </div>
        ) : (
          <div className="space-y-3 text-sm">
            <p>Kunci setelah semua file minggu ini diunggah dan tidak ada sesi selisih, sementara, atau tanpa laporan. Status pesanan masih bisa berubah setelah live, jadi unggah ulang file terbaru sebelum mengunci.</p>
            {w.lock?.dibuka_at && <p className="text-xs text-slate-500">Kunci terakhir dibuka {fmtDateTime(w.lock.dibuka_at)}: {w.lock.alasan_buka}</p>}
            {addDays(minggu, 6) >= todayWib() && <Alert tone="blue">Minggu ini belum selesai; kunci setelah hari Minggu lewat.</Alert>}
            {kunci && cek.length === 0 && w.rows.length > 0 && addDays(minggu, 6) < todayWib() && (
              <Form action={lockWeekAction} confirm="Kunci data minggu ini? Semua sesi menjadi final.">
                <input type="hidden" name="brand_id" value={brand.id} />
                <input type="hidden" name="minggu" value={minggu} />
                <Submit>Kunci minggu ini</Submit>
              </Form>
            )}
            {cek.length > 0 && <Alert tone="amber">{cek.length} sesi perlu dicek dulu (lihat daftar di bawah).</Alert>}
          </div>
        )}
      </Card>

      <Card title={`Daftar cek (${cek.length + w.hanyaFile.length})`}>
        <p className="mb-2 text-xs text-slate-500">Sesi yang hanya ada di laporan/OCR, sesi tanpa laporan, selisih, dan baris file yang tidak menemukan sesi.</p>
        <Table head={["Sesi", "Status", "Keterangan", ""]} empty={!cek.length && !w.hanyaFile.length}>
          {cek.map((x) => (
            <tr key={x.s.id}>
              <Td className="font-medium">{x.label}</Td>
              <Td>{x.status ? <Badge tone={STATUS_DATA_TONE[x.status]}>{STATUS_DATA_LABEL[x.status]}</Badge> : <Badge tone="gray">Tanpa laporan</Badge>}</Td>
              <Td className="text-xs">
                {x.status === "selisih" && x.r ? (
                  <>Angka sebelum file: {Object.entries((x.r.angka_sebelum_file as Record<string, number | null>) ?? {}).map(([k, v]) => `${IMPORT_FIELD_LABEL[k as keyof typeof IMPORT_FIELD_LABEL] ?? k} ${v === null ? "-" : v.toLocaleString("id-ID")}`).join(", ") || "-"}; sekarang memakai angka file (GMV {rupiah(x.r.gmv ?? 0)}).</>
                ) : x.status === "sementara" ? (
                  "Hanya ada di laporan/OCR, belum ada di file bulk."
                ) : (
                  "Laporan belum dikirim dan belum ada di file."
                )}
              </Td>
              <Td>
                {kunci && x.r && x.status === "selisih" && <ActionButton action={resolveReportAction} fields={{ report_id: x.r.id, cara: "cocok" }}>Sudah dicek</ActionButton>}
                {kunci && x.r && x.status === "sementara" && (
                  <ActionButton action={resolveReportAction} fields={{ report_id: x.r.id, cara: "tanpa_file" }} confirm="Tetapkan angka laporan ini tanpa file bulk?">Tetapkan tanpa file</ActionButton>
                )}
                {!x.r && <Link prefetch={false} className="text-link hover:underline" href={`/sesi/${x.s.id}/laporan`}>Buka laporan</Link>}
              </Td>
            </tr>
          ))}
          {w.hanyaFile.map((x, i) => (
            <tr key={`f${i}`}>
              <Td className="text-xs">{x.jenis === "seller_center_shopee" ? "File Shopee" : "File TikTok"} · baris {x.baris}</Td>
              <Td><Badge tone="red">Hanya di file</Badge></Td>
              <Td className="text-xs">{x.pesan}</Td>
              <Td><Link prefetch={false} className="text-link hover:underline" href="/jadwal">Cek jadwal</Link></Td>
            </tr>
          ))}
        </Table>
      </Card>

      {rata.length > 0 && (
        <Card title={`Sesi multi-host dibagi rata (${rata.length})`}>
          <p className="mb-2 text-xs text-slate-500">Tanpa porsi jam di jadwal dan tanpa absen, penjualan dibagi rata sementara antar host. Isi porsi jam di detail slot Jadwal agar pembagian sesuai jam masing-masing. Tidak menghalangi kunci.</p>
          <Table head={["Sesi", ""]}>
            {rata.map((x) => (
              <tr key={x.s.id}>
                <Td>{x.label}</Td>
                <Td><Link prefetch={false} className="text-link hover:underline" href={`/jadwal?brand=${brand.id}&minggu=${minggu}`}>Isi porsi jam</Link></Td>
              </tr>
            ))}
          </Table>
        </Card>
      )}

      <Card title={`Semua sesi (${w.rows.length})`}>
        <Table head={["Sesi", "Status data", "GMV", "Sumber"]} empty={!w.rows.length}>
          {w.rows.map((x) => (
            <tr key={x.s.id}>
              <Td>{x.label}</Td>
              <Td>{x.status ? <Badge tone={STATUS_DATA_TONE[x.status]}>{STATUS_DATA_LABEL[x.status]}</Badge> : <Badge tone="gray">Tanpa laporan</Badge>}</Td>
              <Td className="tabular-nums">{x.r?.gmv !== null && x.r?.gmv !== undefined ? rupiah(x.r.gmv) : "-"}</Td>
              <Td className="text-xs">{x.r ? (x.r.sumber === "seller_center" ? "File bulk" : "Laporan/OCR") : "-"}</Td>
            </tr>
          ))}
        </Table>
      </Card>
    </div>
  );
}
