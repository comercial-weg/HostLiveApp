import Link from "next/link";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { all } from "@/lib/db";
import { COLUMNS } from "@/lib/domain/importer";
import { loadLookups } from "@/lib/domain/common";
import { can, hasRole } from "@/lib/rbac";
import { fmtDateTime } from "@/lib/time";
import { Card, LinkBtn, PageHeader, Table, Td, btn, cx } from "@/components/ui";
import { ImportForm } from "./form";

export const dynamic = "force-dynamic";

export default async function ImportPage({ searchParams }: { searchParams: Promise<{ jenis?: string }> }) {
  const u = await requireUser();
  const admin = can(u, "master", "K");
  if (!admin && !hasRole(u, "brand_approval")) redirect("/?ditolak=1");
  const sp = await searchParams;
  const jenis = admin ? (sp.jenis === "produk" ? "produk" : "akun") : "produk";
  const L = await loadLookups();
  const history = (await all("data_imports")).filter((h) => admin || (h.jenis === "produk" && h.diimpor_oleh === u.id)).sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 20);
  return (
    <div className="space-y-4">
      <PageHeader title="Impor Excel" desc="Unduh template, isi, lalu unggah. Sistem mengecek nomor WA ganda, format salah, dan kolom wajib kosong sebelum menyimpan." actions={<LinkBtn href="/master">← Data Master</LinkBtn>} />
      {admin && (
        <div className="flex gap-2">
          {(["akun", "produk"] as const).map((k) => (
            <Link prefetch={false} key={k} href={`/master/import?jenis=${k}`} className={cx(jenis === k ? btn.primary : btn.secondary)}>
              {k === "akun" ? "Akun + profil host/OP" : "Produk"}
            </Link>
          ))}
        </div>
      )}
      <div className="grid gap-4 lg:grid-cols-3">
        <Card title="1. Unduh template">
          <a href={`/api/master/template/${jenis}`} className={btn.secondary}>⬇ Template {jenis}.xlsx</a>
          <ul className="mt-3 space-y-1 text-xs text-slate-600">
            {COLUMNS[jenis].map((c) => (
              <li key={c.key}><b>{c.key}</b>{c.required ? " *" : ""} {c.ket && <span className="text-slate-400">— {c.ket}</span>}</li>
            ))}
          </ul>
        </Card>
        <Card title="2. Unggah dan impor" className="lg:col-span-2">
          <ImportForm key={jenis} jenis={jenis} />
        </Card>
      </div>
      <Card title="Riwayat impor">
        <Table head={["Waktu", "Jenis", "File", "Baris", "Berhasil", "Gagal", "Oleh"]} empty={!history.length}>
          {history.map((h) => (
            <tr key={h.id}>
              <Td>{fmtDateTime(h.created_at)}</Td>
              <Td>{h.jenis}</Td>
              <Td className="text-xs">{h.file_url}</Td>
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
