import { requireUser } from "@/lib/auth";
import { all } from "@/lib/db";
import { canSeeBrand, hasRole, isHostOrOp, ownOnly } from "@/lib/rbac";
import { addDays, fmtDate, fmtRange, todayWib } from "@/lib/time";
import { Alert, Card, Field, PageHeader, btn, input } from "@/components/ui";
import { Form, Submit } from "@/components/form";
import { loadLookups } from "@/lib/domain/common";
import { JENIS_ADJ, JENIS_PAYDAY, JenisAdj, KOREKSI_FIELDS } from "@/lib/domain/adjustment";
import { createAdjAction } from "../actions";

export const dynamic = "force-dynamic";

type SP = { user?: string; jenis?: string; assignment?: string; report?: string };

const HINT: Record<string, string> = {
  tambah_jam: "Contoh: HP mati sehingga gagal absen, tetapi ada bukti live di dashboard.",
  kurangi_jam: "Contoh: live dihentikan lebih awal karena gangguan dan tidak diganti. Isi jam sebagai angka positif.",
  sesi_tanpa_jadwal: "Host menggantikan mendadak dan slot belum sempat diubah. Isi tanggal, brand, dan jam.",
  tarif_khusus: "Isi jam dan total nominal untuk sesi itu; tampil sebagai baris tarif terpisah di form.",
  bonus: "Hadiah leaderboard atau bonus target kampanye. Butuh persetujuan Manager.",
  potongan: "Kelebihan bayar periode sebelumnya. Isi nominal positif; disimpan sebagai pengurang. Butuh Manager.",
  penggantian_biaya: "Transport di luar hari kampanye, kuota internet, dan sejenisnya.",
  koreksi_tracker: "Angka salah ketik setelah laporan dikunci. Isi field dan nilai yang benar.",
  pengecualian_jadwal: "Misalnya host setuju sesi pagi setelah sesi malam karena darurat.",
  insiden: "Peringatan dari platform atau keluhan penonton. Tanpa efek uang.",
  keberatan: "Keberatan atas hitungan sistem. Penyetuju bisa mengisi nilai jam/rupiah jika disetujui lewat catatan terpisah.",
  ubah_rekening: "Ajukan dari halaman Fee Saya.",
};

export default async function BaruPage({ searchParams }: { searchParams: Promise<SP> }) {
  const u = await requireUser("adjustment");
  const sp = await searchParams;
  const L = await loadLookups();
  // Finance & HR hanya melihat catatan (matriks PRD), tidak membuat.
  if (!hasRole(u, "super_admin", "manager", "koordinator", "brand_approval") && !isHostOrOp(u)) {
    return (
      <div>
        <PageHeader title="Buat catatan manual" />
        <Alert>Peran Anda hanya bisa melihat catatan manual. Catatan dibuat oleh Host/OP, Koordinator, Manager, atau Brand Approval.</Alert>
      </div>
    );
  }
  const own = ownOnly(u, "adjustment") || !hasRole(u, "super_admin", "manager", "koordinator", "brand_approval");
  const [assignments, sessions, reports, periods] = await Promise.all([all("session_assignments"), all("live_sessions"), all("live_reports"), all("payment_periods")]);
  const sessionById = new Map(sessions.map((s) => [s.id, s]));

  // Prefill dari ?assignment= / ?report=
  let userId = own ? u.id : sp.user ?? "";
  const preAsg = sp.assignment ? assignments.find((a) => a.id === sp.assignment) : undefined;
  const preRep = sp.report ? reports.find((r) => r.id === sp.report) : undefined;
  if (!own && preAsg) userId = preAsg.user_id;
  if (!own && !userId && preRep) userId = assignments.find((a) => a.session_id === preRep.session_id)?.user_id ?? "";
  const jenis = (sp.jenis && sp.jenis in JENIS_ADJ ? sp.jenis : preRep ? "koreksi_tracker" : "") as JenisAdj | "";

  const workers = L.users
    .filter((x) => L.rolesOf(x.id).some((r) => r.startsWith("host_") || r.startsWith("op_")))
    .filter((x) => u.brandIds === "all" || L.brandsOf(x.id).some((b) => canSeeBrand(u, b)))
    .sort((a, b) => a.nama_lengkap.localeCompare(b.nama_lengkap));

  const since = addDays(todayWib(), -60);
  const myAsg = assignments
    .filter((a) => a.user_id === userId)
    .map((a) => ({ a, s: sessionById.get(a.session_id) }))
    .filter((x) => x.s && x.s.tanggal >= since)
    .sort((x, y) => y.s!.mulai_at.localeCompare(x.s!.mulai_at));
  const myReports = reports
    .filter((r) => myAsg.some((x) => x.s!.id === r.session_id) || r.id === sp.report)
    .map((r) => ({ r, s: sessionById.get(r.session_id) }));
  const userBrands = userId ? L.brandsOf(userId) : [];

  return (
    <div className="space-y-5">
      <PageHeader title="Buat catatan manual" desc="Wajib: jenis, orang, sesi atau periode, nilai, alasan, dan bukti." />
      {!own && (
        <Card title="1. Pilih orang dan jenis">
          <form className="grid gap-3 sm:grid-cols-3 sm:items-end">
            <Field label="Orang">
              <select name="user" defaultValue={userId} className={input} required>
                <option value="">— pilih —</option>
                {workers.map((w) => <option key={w.id} value={w.id}>{w.nama_lengkap}</option>)}
              </select>
            </Field>
            <Field label="Jenis">
              <select name="jenis" defaultValue={jenis} className={input}>
                <option value="">— pilih —</option>
                {Object.entries(JENIS_ADJ).filter(([k]) => k !== "ubah_rekening" && !JENIS_PAYDAY.has(k)).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
              </select>
            </Field>
            <button className={btn.secondary}>Lanjut</button>
          </form>
        </Card>
      )}
      {own && !jenis && (
        <Card title="Pilih jenis">
          <form className="flex flex-wrap gap-2">
            <select name="jenis" className={input + " max-w-xs"}>
              {(["keberatan", "tambah_jam", "penggantian_biaya", "sesi_tanpa_jadwal", "insiden"] as const).map((k) => <option key={k} value={k}>{JENIS_ADJ[k].label}</option>)}
            </select>
            <button className={btn.secondary}>Lanjut</button>
          </form>
        </Card>
      )}

      {userId && jenis && jenis !== "ubah_rekening" && (
        <Card title={`${own ? "" : "2. "}${JENIS_ADJ[jenis].label} · ${L.userName(userId)}`}>
          {HINT[jenis] && <Alert tone="blue">{HINT[jenis]}</Alert>}
          <Form action={createAdjAction} className="mt-3 grid gap-3 sm:grid-cols-2">
            <input type="hidden" name="jenis" value={jenis} />
            <input type="hidden" name="user_id" value={userId} />
            {jenis !== "sesi_tanpa_jadwal" && jenis !== "koreksi_tracker" && (
              <Field label="Sesi terkait" hint="60 hari terakhir">
                <select name="assignment_id" defaultValue={preAsg?.id ?? ""} className={input}>
                  <option value="">— tidak terkait sesi —</option>
                  {myAsg.map(({ a, s }) => (
                    <option key={a.id} value={a.id}>{L.brandName(s!.brand_id)} · {L.platformName(s!.platform_id)} · {fmtDate(s!.tanggal)} {fmtRange(s!.mulai_at, s!.selesai_at)} ({a.status})</option>
                  ))}
                </select>
              </Field>
            )}
            {jenis === "koreksi_tracker" && (
              <Field label="Laporan sesi">
                <select name="report_id" defaultValue={preRep?.id ?? ""} className={input} required>
                  <option value="">— pilih —</option>
                  {myReports.map(({ r, s }) => (
                    <option key={r.id} value={r.id}>{s ? `${L.brandName(s.brand_id)} · ${fmtDate(s.tanggal)} ${fmtRange(s.mulai_at, s.selesai_at)}` : r.id} ({r.status})</option>
                  ))}
                </select>
              </Field>
            )}
            {!["koreksi_tracker", "insiden", "pengecualian_jadwal"].includes(jenis) && (
              <Field label="Periode bayar (opsional)" hint="Kosongkan: masuk periode sesuai tanggal sesi/catatan">
                <select name="period_id" className={input}>
                  <option value="">— otomatis —</option>
                  {periods.filter((p) => ["terbuka", "dihitung", "menunggu_konfirmasi", "direview"].includes(p.status)).map((p) => (
                    <option key={p.id} value={p.id}>{p.jenis === "bulanan_lembur" ? "Karyawan" : "Freelance"} {fmtDate(p.tgl_mulai)}–{fmtDate(p.tgl_selesai)}</option>
                  ))}
                </select>
              </Field>
            )}
            {(jenis === "sesi_tanpa_jadwal" || (!preAsg && JENIS_ADJ[jenis].uang)) && (
              <>
                <Field label="Tanggal" hint={jenis === "sesi_tanpa_jadwal" ? "Tanggal sesi" : "Tanggal berlaku (jika tidak terkait sesi)"}>
                  <input type="date" name="tanggal" className={input} required={jenis === "sesi_tanpa_jadwal"} />
                </Field>
                <Field label="Brand">
                  <select name="brand_id" className={input} defaultValue={userBrands[0] ?? ""}>
                    <option value="">— otomatis —</option>
                    {L.brands.filter((b) => u.brandIds === "all" || canSeeBrand(u, b.id) || userBrands.includes(b.id)).map((b) => <option key={b.id} value={b.id}>{b.nama}</option>)}
                  </select>
                </Field>
              </>
            )}
            {JENIS_ADJ[jenis].jam && (
              <Field label="Nilai jam" hint="Contoh 1.5 untuk 1 jam 30 menit">
                <input type="number" step="0.25" min="0" name="nilai_jam" className={input} />
              </Field>
            )}
            {JENIS_ADJ[jenis].rupiah && (
              <Field label={jenis === "tarif_khusus" ? "Total nominal (Rp)" : "Nilai rupiah"}>
                <input type="number" step="1000" min="0" name="nilai_rupiah" className={input} />
              </Field>
            )}
            {jenis === "koreksi_tracker" && (
              <div className="grid gap-2 sm:col-span-2 sm:grid-cols-2">
                {[0, 1, 2, 3].map((i) => (
                  <div key={i} className="flex gap-2">
                    <select name={`field_${i}`} className={input}>
                      <option value="">— field —</option>
                      {KOREKSI_FIELDS.map((f) => <option key={f} value={f}>{f.replace(/_/g, " ")}</option>)}
                    </select>
                    <input type="number" step="any" name={`value_${i}`} placeholder="nilai benar" className={input} />
                  </div>
                ))}
              </div>
            )}
            <div className="sm:col-span-2">
              <Field label="Alasan"><textarea name="alasan" rows={3} className={input} required /></Field>
            </div>
            <Field label={jenis === "keberatan" ? "Bukti (opsional)" : "Bukti (foto, screenshot, chat)"}>
              <input type="file" name="bukti" accept="image/*,application/pdf" className={input} required={jenis !== "keberatan"} />
            </Field>
            <div className="flex items-end"><Submit>Ajukan catatan</Submit></div>
          </Form>
        </Card>
      )}
    </div>
  );
}
