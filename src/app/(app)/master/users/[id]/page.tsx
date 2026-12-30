import { notFound } from "next/navigation";
import { decrypt } from "@/lib/crypto";
import { requireUser } from "@/lib/auth";
import { all, find } from "@/lib/db";
import { loadLookups } from "@/lib/domain/common";
import { TIER_OPTS, USER_STATUS } from "@/lib/domain/master";
import { tierAt } from "@/lib/domain/payment";
import { leaderboard } from "@/lib/domain/analytics";
import { bulanBekerja, bulanLalu, namaTier, saranTier } from "@/lib/domain/tier";
import { getSettings } from "@/lib/settings";
import { Avatar } from "@/components/icons";
import { ROLE_CODES, ROLE_NAMES, can, hasRole } from "@/lib/rbac";
import { fmtDate, todayWib } from "@/lib/time";
import { Alert, Badge, Card, Field, LinkBtn, PageHeader, StatusBadge, Table, Td, input, rupiah } from "@/components/ui";
import { Form, Submit } from "@/components/form";
import { addTierAction, removeTierAction, saveContractAction, saveFotoAction, saveUserAction } from "../actions";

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
  const hr = admin || hasRole(u, "hr");
  const tiers = user ? (await all("worker_tiers")).filter((t) => t.user_id === user.id).sort((a, b) => b.berlaku_mulai.localeCompare(a.berlaku_mulai)) : [];
  const hostFreelance = p?.jenis === "host" && p?.status_kerja === "freelance";
  const tierNow = user ? tierAt(tiers, user.id, todayWib()) : "";
  // Spesifikasi T2/T4: tier diisi Koordinator; aplikasi memberi saran dari syarat di Pengaturan.
  const tierEdit = hr || hasRole(u, "koordinator");
  const settings = await getSettings();
  const saran = user && hostFreelance ? await (async () => {
    const [lb, sessions, asg] = await Promise.all([leaderboard(bulanLalu(), ""), all("live_sessions"), all("session_assignments")]);
    const row = lb.host.find((x) => x.user_id === user.id);
    const sMap = new Map(sessions.map((x) => [x.id, x]));
    const first = asg.filter((a) => a.user_id === user.id).map((a) => sMap.get(a.session_id)?.tanggal).filter(Boolean).sort()[0];
    return saranTier(settings, tierNow, { bulan: bulanBekerja(user.id, contracts, first), skor: row ? row.skor : null, kehadiran: row?.info?.kehadiran ?? null });
  })() : null;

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

      {user && p && (
        <div className="grid gap-4 lg:grid-cols-2">
          <Card title="Foto profil">
            <div className="flex items-center gap-4">
              <Avatar nama={user.nama_panggilan || user.nama_lengkap} seed={user.id} foto={p.foto_profil || undefined} size="lg" />
              <p className="text-xs text-slate-500">Foto tampil di detail host/OP dan jadwal. Gunakan foto wajah yang jelas (bukan foto live).</p>
            </div>
            {hr && (
              <Form action={saveFotoAction} resetOnSuccess className="mt-3 flex flex-wrap items-end gap-2">
                <input type="hidden" name="user_id" value={user.id} />
                <input type="file" name="foto" accept="image/*" required className="text-sm" />
                <Submit kind="secondary">{p.foto_profil ? "Ganti foto" : "Unggah foto"}</Submit>
              </Form>
            )}
            {hr && p.foto_profil && (
              <Form action={saveFotoAction} confirm="Hapus foto profil akun ini?" className="mt-2">
                <input type="hidden" name="user_id" value={user.id} />
                <input type="hidden" name="hapus" value="1" />
                <Submit kind="ghost">Hapus foto</Submit>
              </Form>
            )}
          </Card>
          {hostFreelance && (
            <Card id="tier" title="Tier fee host freelance">
              <p className="mb-2 text-sm">
                Tier saat ini: {tierNow ? <b>{namaTier(settings, tierNow)}</b> : <Badge tone="amber">belum ada tier</Badge>}
                <span className="block text-xs text-slate-500">Nilai per jam tiap tier diatur di Data Master → Rate card. Tier baru selalu aktif hari Senin; fee sesi memakai tier yang berlaku pada tanggal sesi, jadi riwayat dan bayaran yang sudah dikunci tidak berubah. Tanpa tier dipakai tarif &quot;Semua tier&quot; (Rp75.000/jam).</span>
              </p>
              {saran && (
                <Alert tone={saran.ok ? "green" : "blue"}>
                  {saran.ok ? <>Saran: memenuhi syarat <b>{saran.nama}</b> (skor dan kehadiran bulan lalu). Koordinator yang memutuskan.</> : <>Syarat {saran.nama} belum terpenuhi: {saran.alasan.join(", ")}.</>}
                </Alert>
              )}
              <Table head={["Tier", "Berlaku mulai", "Catatan", ""]} empty={!tiers.length}>
                {tiers.map((t) => (
                  <tr key={t.id}>
                    <Td>Tier {t.tier}</Td>
                    <Td>{fmtDate(t.berlaku_mulai)}</Td>
                    <Td className="text-xs">{t.catatan || "-"}</Td>
                    <Td>
                      {tierEdit && (
                        <Form action={removeTierAction} confirm="Hapus baris tier ini dari riwayat? Fee yang belum diajukan akan dihitung ulang memakai tier sebelumnya.">
                          <input type="hidden" name="id" value={t.id} />
                          <input type="hidden" name="user_id" value={user.id} />
                          <Submit kind="ghost">Hapus</Submit>
                        </Form>
                      )}
                    </Td>
                  </tr>
                ))}
              </Table>
              {tierEdit && (
                <Form action={addTierAction} resetOnSuccess className="mt-3 grid gap-3 border-t border-slate-100 pt-3 sm:grid-cols-3">
                  <input type="hidden" name="user_id" value={user.id} />
                  <Field label="Tier *">
                    <select name="tier" required className={input} defaultValue="">
                      <option value="" disabled>— pilih —</option>
                      {TIER_OPTS.map(([k]) => <option key={k} value={k}>{namaTier(settings, k)}</option>)}
                    </select>
                  </Field>
                  <Field label="Berlaku mulai" hint="Kosong = Senin berikutnya. Selain Senin digeser ke Senin berikutnya."><input type="date" name="berlaku_mulai" className={input} /></Field>
                  <Field label="Catatan"><input name="catatan" className={input} placeholder="mis. naik tier hasil evaluasi" /></Field>
                  <div className="sm:col-span-3"><Submit kind="secondary">Simpan tier</Submit></div>
                </Form>
              )}
            </Card>
          )}
        </div>
      )}

      {user && (
        <Card id="kontrak" title="Kontrak">
          <Table head={["Jenis", "Brand", "Tarif awal", "Mulai", "Selesai", "Ditandatangani", "Status"]} empty={!contracts.length}>
            {contracts.map((c) => (
              <tr key={c.id}>
                <Td>{c.jenis}</Td>
                <Td className="text-xs">{(Array.isArray(c.brand_ids) ? (c.brand_ids as string[]) : []).map(L.brandName).join(", ") || "-"}</Td>
                <Td>{c.tarif_awal ? rupiah(c.tarif_awal) : "-"}</Td>
                <Td>{fmtDate(c.mulai)}</Td>
                <Td>{c.selesai ? fmtDate(c.selesai) : "—"}</Td>
                <Td>{c.ditandatangani_at ? fmtDate(c.ditandatangani_at) : "-"}{c.file_pdf && <> · <a className="text-link underline" href={c.file_pdf} target="_blank">file</a></>}</Td>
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
              <Field label="File kontrak (PDF/foto)"><input type="file" name="file_kontrak" accept="application/pdf,image/*" className={input} /></Field>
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
