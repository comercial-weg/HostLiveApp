import { notFound } from "next/navigation";
import { decrypt } from "@/lib/crypto";
import { requireUser } from "@/lib/auth";
import { all, find } from "@/lib/db";
import { loadLookups } from "@/lib/domain/common";
import { USER_STATUS } from "@/lib/domain/master";
import { ROLE_CODES, ROLE_NAMES, can, hasRole } from "@/lib/rbac";
import { fmtDate } from "@/lib/time";
import { Card, Field, LinkBtn, PageHeader, StatusBadge, Table, Td, input, rupiah } from "@/components/ui";
import { Form, Submit } from "@/components/form";
import { saveContractAction, saveUserAction } from "../actions";

export const dynamic = "force-dynamic";

export default async function UserEditPage({ params }: { params: Promise<{ id: string }> }) {
  const u = await requireUser("master");
  const { id } = await params;
  const isNew = id === "baru";
  const user = isNew ? null : await find("users", id);
  if (!isNew && !user) notFound();
  const L = await loadLookups();
  const admin = can(u, "master", "K");
  const roles = user ? L.rolesOf(user.id) : [];
  const access = user ? L.access.filter((a) => a.user_id === user.id) : [];
  const p = user ? L.profile.get(user.id) : undefined;
  const contracts = user ? (await all("contracts")).filter((c) => c.user_id === user.id).sort((a, b) => b.mulai.localeCompare(a.mulai)) : [];
  const ro = !admin;

  return (
    <div className="space-y-4">
      <PageHeader title={isNew ? "Akun baru" : user!.nama_lengkap} desc={isNew ? "Buat akun dan tetapkan peran serta akses brand." : <StatusBadge status={user!.status} />} actions={<LinkBtn href="/master/users">← Daftar akun</LinkBtn>} />
      <Form action={saveUserAction} className="space-y-4">
        <input type="hidden" name="_id" value={user?.id ?? ""} />
        <fieldset disabled={ro} className="space-y-4">
          <Card title="Akun">
            <div className="grid gap-3 sm:grid-cols-3">
              <Field label="Nama lengkap (sesuai KTP) *"><input name="nama_lengkap" defaultValue={user?.nama_lengkap} className={input} required /></Field>
              <Field label="Nama panggilan"><input name="nama_panggilan" defaultValue={user?.nama_panggilan} className={input} /></Field>
              <Field label="Status">
                <select name="status" defaultValue={user?.status ?? "aktif"} className={input}>
                  {USER_STATUS.map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
              </Field>
              <Field label="Nomor WhatsApp *"><input name="no_wa" defaultValue={user?.no_wa} className={input} required placeholder="08xx" /></Field>
              <Field label="Email"><input name="email" type="email" defaultValue={user?.email} className={input} /></Field>
              <Field label={isNew ? "Password (min. 8)" : "Reset password"} hint={isNew ? "Kosongkan jika belum ada; akun tidak bisa login sampai diisi." : "Kosongkan jika tidak diubah."}>
                <input name="password" type="password" minLength={8} autoComplete="new-password" className={input} />
              </Field>
            </div>
          </Card>
          <div className="grid gap-4 lg:grid-cols-2">
            <Card title="Peran">
              <div className="grid grid-cols-2 gap-2 text-sm">
                {ROLE_CODES.map((c) => (
                  <label key={c} className="flex items-center gap-2">
                    <input type="checkbox" name="roles" value={c} defaultChecked={roles.includes(c)} className="h-4 w-4" />
                    {ROLE_NAMES[c]}
                  </label>
                ))}
              </div>
            </Card>
            <Card title="Akses brand">
              <p className="mb-2 text-xs text-slate-500">Centang brand yang boleh dilihat, lalu tandai yang boleh dijadwalkan (host/OP). Peran lintas brand (Manager, Koordinator, Finance, HR) otomatis melihat semua brand.</p>
              <Table head={["Brand", "Akses", "Boleh dijadwalkan"]} empty={!L.brands.length}>
                {L.brands.map((b) => {
                  const a = access.find((x) => x.brand_id === b.id);
                  return (
                    <tr key={b.id}>
                      <Td>{b.nama}</Td>
                      <Td><input type="checkbox" name="brand" value={b.id} defaultChecked={Boolean(a)} className="h-4 w-4" /></Td>
                      <Td><input type="checkbox" name="jadwal_brand" value={b.id} defaultChecked={Boolean(a?.boleh_dijadwalkan)} className="h-4 w-4" /></Td>
                    </tr>
                  );
                })}
              </Table>
            </Card>
          </div>
          <Card title="Profil host / OP">
            <p className="mb-3 text-xs text-slate-500">Wajib untuk akun host dan OP. Rekening dipakai di form pembayaran.</p>
            <div className="grid gap-3 sm:grid-cols-3">
              <Field label="Jenis">
                <select name="p_jenis" defaultValue={p?.jenis ?? ""} className={input}>
                  <option value="">— tidak ada profil —</option>
                  <option value="host">Host</option>
                  <option value="op">OP</option>
                </select>
              </Field>
              <Field label="Status kerja">
                <select name="p_status_kerja" defaultValue={p?.status_kerja ?? ""} className={input}>
                  <option value="">— otomatis dari peran —</option>
                  <option value="freelance">Freelance</option>
                  <option value="inhouse">In-house</option>
                </select>
              </Field>
              <Field label="Jenis kelamin" hint="Dipakai untuk peringatan jadwal malam">
                <select name="p_jenis_kelamin" defaultValue={p?.jenis_kelamin ?? ""} className={input}>
                  <option value="">—</option>
                  <option value="P">Perempuan</option>
                  <option value="L">Laki-laki</option>
                </select>
              </Field>
              <Field label="Tanggal lahir"><input type="date" name="p_tanggal_lahir" defaultValue={p?.tanggal_lahir} className={input} /></Field>
              <Field label="Domisili"><input name="p_domisili" defaultValue={p?.domisili} className={input} /></Field>
              <Field label="Batas jam per minggu" hint="Kosong = pakai pengaturan umum"><input type="number" name="p_batas_jam_mingguan" defaultValue={p?.batas_jam_mingguan ?? ""} className={input} /></Field>
              <Field label="Bank"><input name="p_bank" defaultValue={p?.bank} className={input} /></Field>
              <Field label="Nomor rekening"><input name="p_no_rekening" defaultValue={decrypt(p?.no_rekening)} className={input} /></Field>
              <Field label="Nama di rekening"><input name="p_nama_rekening" defaultValue={p?.nama_rekening} className={input} /></Field>
              <Field label="NPWP"><input name="p_npwp" defaultValue={decrypt(p?.npwp)} className={input} /></Field>
              <Field label="Kontak darurat" hint="Nama, hubungan, nomor"><input name="p_kontak_darurat" defaultValue={p?.kontak_darurat} className={input} /></Field>
            </div>
          </Card>
        </fieldset>
        {admin && <Submit>{isNew ? "Buat akun" : "Simpan perubahan"}</Submit>}
      </Form>

      {user && (
        <Card title="Kontrak">
          <Table head={["Jenis", "Brand", "Tarif awal", "Mulai", "Selesai", "Ditandatangani", "Status"]} empty={!contracts.length}>
            {contracts.map((c) => (
              <tr key={c.id}>
                <Td>{c.jenis}</Td>
                <Td className="text-xs">{(Array.isArray(c.brand_ids) ? (c.brand_ids as string[]) : []).map(L.brandName).join(", ") || "-"}</Td>
                <Td>{c.tarif_awal ? rupiah(c.tarif_awal) : "-"}</Td>
                <Td>{fmtDate(c.mulai)}</Td>
                <Td>{c.selesai ? fmtDate(c.selesai) : "—"}</Td>
                <Td>{c.ditandatangani_at ? fmtDate(c.ditandatangani_at) : "-"}</Td>
                <Td><StatusBadge status={c.status} /></Td>
              </tr>
            ))}
          </Table>
          {(admin || hasRole(u, "hr")) && (
            <Form action={saveContractAction} resetOnSuccess className="mt-4 grid gap-3 border-t border-slate-100 pt-4 sm:grid-cols-4">
              <input type="hidden" name="user_id" value={user.id} />
              <Field label="Jenis">
                <select name="jenis" className={input}>
                  <option value="freelance">Freelance</option>
                  <option value="pkwt">PKWT</option>
                </select>
              </Field>
              <Field label="Mulai *"><input type="date" name="mulai" required className={input} /></Field>
              <Field label="Selesai"><input type="date" name="selesai" className={input} /></Field>
              <Field label="Tarif awal (Rp/jam)"><input type="number" name="tarif_awal" className={input} /></Field>
              <Field label="Ditandatangani"><input type="date" name="ditandatangani" className={input} /></Field>
              <Field label="Status">
                <select name="status" className={input}>
                  <option value="aktif">Aktif</option>
                  <option value="draf">Draf</option>
                  <option value="berakhir">Berakhir</option>
                  <option value="dibatalkan">Dibatalkan</option>
                </select>
              </Field>
              <div className="sm:col-span-2">
                <span className="mb-1 block text-xs font-medium text-slate-600">Brand</span>
                <div className="flex flex-wrap gap-3 text-sm">
                  {L.brands.map((b) => (
                    <label key={b.id} className="flex items-center gap-1"><input type="checkbox" name="brand_ids" value={b.id} /> {b.nama}</label>
                  ))}
                </div>
              </div>
              <div className="sm:col-span-4"><Submit kind="secondary">Tambah kontrak</Submit></div>
            </Form>
          )}
        </Card>
      )}
    </div>
  );
}
