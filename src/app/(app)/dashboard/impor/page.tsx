import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { all } from "@/lib/db";
import { loadLookups } from "@/lib/domain/common";
import { IMPORT_FIELD_LABEL } from "@/lib/domain/seller-import";
import { canSeeBrand, hasRole } from "@/lib/rbac";
import { addDays, fmtDateTime, mondayOf, todayWib } from "@/lib/time";
import { FILE_INFO, JENIS_FILE_URUT } from "@/lib/domain/marketplace-files";
import { BulkImportForm } from "./bulk-form";
import { Card, LinkBtn, PageHeader, Table, Td } from "@/components/ui";
import { SellerImportForm } from "./form";

export const dynamic = "force-dynamic";

/** Impor export Seller Center untuk validasi data dashboard (Dokumen Revisi poin 11.2 jalur 2, 11.4). */
export default async function SellerImportPage() {
  const u = await requireUser("dashboard");
  if (!hasRole(u, "super_admin", "koordinator", "manager")) redirect("/?ditolak=1");
  const L = await loadLookups();
  const history = (await all("data_imports")).filter((h) => h.jenis.startsWith("seller_center_") || h.jenis.startsWith("laporan_") || h.status_file === "ditolak").sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 20);
  const brands = L.brands.filter((b) => b.aktif !== false && canSeeBrand(u, b.id)).map((b) => ({ id: b.id, nama: b.nama }));
  return (
    <div className="mx-auto max-w-5xl space-y-4">
      <PageHeader
        title="Impor Seller Center"
        desc="Unggah file mentah hasil unduhan Seller Center sekaligus, tanpa digabung atau diganti nama. Sistem mengenali jenis file dari kolomnya, mencocokkan sesi ke jadwal, lalu menampilkan pratinjau sebelum disimpan."
        actions={<LinkBtn href="/dashboard">← Dashboard</LinkBtn>}
      />
      <Card title="Unggah file mentah">
        <BulkImportForm brands={brands} minggu={mondayOf(addDays(todayWib(), -7))} />
      </Card>
      <Card title="Cara mengambil file">
        <ul className="space-y-1.5 text-sm text-slate-700">
          {JENIS_FILE_URUT.map((j) => (
            <li key={j}><b>{FILE_INFO[j].label}</b> <span className="text-xs text-slate-500">({FILE_INFO[j].sesi ? "wajib, data sesi" : "laporan"})</span>: {FILE_INFO[j].cara}</li>
          ))}
        </ul>
        <p className="mt-2 text-xs text-slate-500">GMV final: Shopee <b>Penjualan(Pesanan Siap Dikirim)</b>, TikTok <b>GMV LIVE (Rp)</b>. Kroscek dengan foto: Shopee Penjualan(Pesanan Dibuat), TikTok GMV dari LIVE (Rp). File Video Performance List ditolak.</p>
      </Card>
      <details className="rounded-xl border border-slate-200 bg-white p-4">
        <summary className="cursor-pointer text-sm font-medium text-slate-700">Mode manual: satu file dengan pemetaan kolom umum</summary>
        <p className="mt-2 text-xs text-slate-500">Untuk file export lain yang kolomnya tidak sesuai lima file di atas. Nama kolom bisa ditambahkan di Data Master → Pengaturan → Impor Seller Center.</p>
        <div className="mt-3">
          <SellerImportForm
            brands={brands}
            platforms={L.platforms.filter((p) => p.aktif).map((p) => ({ id: p.id, nama: p.nama }))}
            labels={IMPORT_FIELD_LABEL}
          />
        </div>
      </details>
      <Card title="Riwayat impor Seller Center">
        <Table head={["Waktu", "File", "Baris", "Diterapkan / sama", "Tidak diterapkan", "Oleh"]} empty={!history.length}>
          {history.map((h) => (
            <tr key={h.id}>
              <Td>{fmtDateTime(h.created_at)}</Td>
              <Td className="break-all">
                {h.jenis_file ? FILE_INFO[h.jenis_file as keyof typeof FILE_INFO]?.label ?? h.jenis_file : h.jenis.replace("seller_center_", "")}
                {h.status_file === "ditolak" && <span className="ml-1 text-xs text-rose-700">(ditolak)</span>}
                {h.nama_file && <div className="text-xs text-slate-500">{h.nama_file}{h.brand_id ? ` · ${L.brandName(h.brand_id)}` : ""}</div>}
              </Td>
              <Td>{h.jumlah_baris}</Td>
              <Td className="text-emerald-700">{h.baris_berhasil}</Td>
              <Td className={h.baris_gagal ? "text-rose-700" : ""}>{h.baris_gagal}</Td>
              <Td>{L.userName(h.diimpor_oleh)}</Td>
            </tr>
          ))}
        </Table>
      </Card>
    </div>
  );
}
