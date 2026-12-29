import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { all } from "@/lib/db";
import { loadLookups } from "@/lib/domain/common";
import { IMPORT_FIELD_LABEL } from "@/lib/domain/seller-import";
import { canSeeBrand, hasRole } from "@/lib/rbac";
import { fmtDateTime } from "@/lib/time";
import { Card, LinkBtn, PageHeader, Table, Td } from "@/components/ui";
import { SellerImportForm } from "./form";

export const dynamic = "force-dynamic";

/** Impor export Seller Center untuk validasi data dashboard (Dokumen Revisi poin 11.2 jalur 2, 11.4). */
export default async function SellerImportPage() {
  const u = await requireUser("dashboard");
  if (!hasRole(u, "super_admin", "koordinator", "manager")) redirect("/?ditolak=1");
  const L = await loadLookups();
  const history = (await all("data_imports")).filter((h) => h.jenis.startsWith("seller_center_")).sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 15);
  return (
    <div className="mx-auto max-w-5xl space-y-4">
      <PageHeader
        title="Impor Seller Center"
        desc="Validasi data laporan secara massal dari file export Seller Center. Sistem mencocokkan tiap baris ke sesi terjadwal (platform + brand + jam mulai) dan menampilkan hasilnya sebelum diterapkan."
        actions={<LinkBtn href="/dashboard">← Dashboard</LinkBtn>}
      />
      <Card title="Cara mengambil file export">
        <ul className="list-disc space-y-1 pl-5 text-sm text-slate-700">
          <li><b>TikTok Shop:</b> Seller Center → Analytics/Data → LIVE → pilih periode → Export.</li>
          <li><b>Shopee:</b> Seller Center → Marketing Centre → Live &amp; Video → Data Overview / Livestreams List → pilih periode → Export Data.</li>
          <li>Menu persisnya bisa berbeda antarakun. Bila nama kolom di file tidak dikenali, tambahkan di Data Master → Pengaturan → Impor Seller Center (tanpa ubah kode).</li>
        </ul>
        <p className="mt-2 text-xs text-slate-500">Hasil: <b>valid</b> = angka sama; <b>selisih</b> = angka file menggantikan laporan (acuan final, tercatat di log audit); <b>baru</b> = sesi belum punya laporan, laporan dibuat dari file dan langsung terverifikasi; <b>tidak cocok/ganda</b> tidak diterapkan.</p>
      </Card>
      <Card title="Unggah file">
        <SellerImportForm
          brands={L.brands.filter((b) => b.aktif !== false && canSeeBrand(u, b.id)).map((b) => ({ id: b.id, nama: b.nama }))}
          platforms={L.platforms.filter((p) => p.aktif).map((p) => ({ id: p.id, nama: p.nama }))}
          labels={IMPORT_FIELD_LABEL}
        />
      </Card>
      <Card title="Riwayat impor Seller Center">
        <Table head={["Waktu", "Platform", "Baris", "Diterapkan / sama", "Tidak diterapkan", "Oleh"]} empty={!history.length}>
          {history.map((h) => (
            <tr key={h.id}>
              <Td>{fmtDateTime(h.created_at)}</Td>
              <Td>{h.jenis.replace("seller_center_", "")}</Td>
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
