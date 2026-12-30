import { redirect } from "next/navigation";
import { all, find } from "@/lib/db";
import { loadLookups } from "@/lib/domain/common";
import { workers } from "@/lib/domain/hr";
import { hasRole } from "@/lib/rbac";
import { canSeeGaji, gajiBerlaku } from "@/lib/domain/roas";
import { getSettings } from "@/lib/settings";
import { fmtDate, todayWib } from "@/lib/time";
import { Badge, Card, Field, PageHeader, Table, Td, input, rupiah } from "@/components/ui";
import { ActionButton, Form, Submit } from "@/components/form";
import { deleteGajiAction, saveGajiAction } from "../../roas/actions";
import { requireUser } from "@/lib/auth";
import { canHr } from "@/lib/nav";
import { HrTabs } from "../_tabs";

export const dynamic = "force-dynamic";

/** Brief ROAS: gaji bulanan host karyawan. Rahasia — hanya Finance, HR, Super Admin, dan yang diberi izin. */
export default async function HrGajiPage() {
  // Finance juga mengisi gaji walaupun tidak membuka menu HR lainnya.
  const u = await requireUser();
  const [settings, me] = await Promise.all([getSettings(), find("users", u.id)]);
  if (!canSeeGaji(u, settings, me ?? undefined)) redirect(canHr(u) ? "/hr/host" : "/");
  const ubah = hasRole(u, "super_admin", "finance", "hr");
  const [L, salaries] = await Promise.all([loadLookups(), all("worker_salaries")]);
  const today = todayWib();
  const karyawan = workers(L).filter((x) => L.profile.get(x.id)?.jenis === "host" && L.profile.get(x.id)?.status_kerja === "inhouse" && x.status !== "keluar");
  const riwayat = salaries.filter((s) => !s.deleted_at).sort((a, b) => b.berlaku_mulai.localeCompare(a.berlaku_mulai));
  return (
    <div className="space-y-4">
      <PageHeader title="Gaji host karyawan" desc="Dipakai untuk menghitung biaya di halaman ROAS. Nominal per orang hanya terlihat oleh Finance, HR, dan pengguna yang diberi izin." />
      {canHr(u) && <HrTabs active="/hr/gaji" gaji />}
      <Card title="Gaji yang berlaku hari ini">
        <Table head={["Host", "Gaji sebulan", "Berlaku sejak"]} empty={!karyawan.length}>
          {karyawan.map((x) => {
            const g = gajiBerlaku(salaries, x.id, today);
            return (
              <tr key={x.id}>
                <Td className="font-medium">{x.nama_lengkap}</Td>
                <Td className="tabular-nums">{g ? rupiah(g.gaji_bulanan) : <Badge tone="amber">belum diisi</Badge>}</Td>
                <Td>{g ? fmtDate(g.berlaku_mulai) : "-"}</Td>
              </tr>
            );
          })}
        </Table>
      </Card>
      {ubah && <Card title="Isi atau ubah gaji">
        <Form action={saveGajiAction} resetOnSuccess className="grid gap-3 sm:grid-cols-4 sm:items-end">
          <Field label="Host"><select name="user_id" required className={input}><option value="">Pilih host karyawan</option>{karyawan.map((x) => <option key={x.id} value={x.id}>{x.nama_lengkap}</option>)}</select></Field>
          <Field label="Gaji sebulan (Rp)"><input type="number" name="gaji_bulanan" min={1} required inputMode="numeric" className={input} /></Field>
          <Field label="Berlaku mulai"><input type="date" name="berlaku_mulai" defaultValue={`${today.slice(0, 7)}-01`} required className={input} /></Field>
          <Field label="Catatan"><input name="catatan" className={input} /></Field>
          <div className="sm:col-span-4"><Submit>Simpan gaji</Submit></div>
        </Form>
        <p className="mt-2 text-xs text-slate-500">Perubahan gaji dicatat sebagai baris baru dengan tanggal berlaku; gaji lama tetap dipakai untuk periode sebelumnya.</p>
      </Card>}
      <Card title="Riwayat">
        <Table head={["Host", "Gaji sebulan", "Berlaku mulai", "Catatan", ""]} empty={!riwayat.length}>
          {riwayat.map((s) => (
            <tr key={s.id}>
              <Td>{L.userName(s.user_id)}</Td>
              <Td className="tabular-nums">{rupiah(s.gaji_bulanan)}</Td>
              <Td>{fmtDate(s.berlaku_mulai)}</Td>
              <Td className="text-xs">{s.catatan || "-"}</Td>
              <Td>{ubah && <ActionButton action={deleteGajiAction} fields={{ id: s.id }} confirm="Hapus data gaji ini?" kind="danger">Hapus</ActionButton>}</Td>
            </tr>
          ))}
        </Table>
      </Card>
    </div>
  );
}
