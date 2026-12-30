import { AutoForm } from "@/components/auto-form";
import { redirect } from "next/navigation";
import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { all } from "@/lib/db";
import { can, isManagerial } from "@/lib/rbac";
import { loadLookups, scopeByBrand, sessionMinutes } from "@/lib/domain/common";
import { isActiveAssignment } from "@/lib/domain/schedule";
import { addDays, fmtDate, fmtRange, fmtTime, mondayOf, todayWib } from "@/lib/time";
import { Badge, Card, Field, PageHeader, StatusBadge, btn, chip, chipRow, input, cx } from "@/components/ui";
import { ActionButton, Form, Submit } from "@/components/form";
import { approveOutOfRangeAction, exceptEarlyAction, rejectLogAction } from "./actions";
import { ApproveManyForm } from "./approve-form";

export const dynamic = "force-dynamic";

const STATUS_FILTER = ["semua", "perlu_cek", "sudah_disetujui", "valid", "terlambat", "pulang_awal", "luar_lokasi", "otomatis_tutup", "manual", "tidak_hadir", "belum_diverifikasi"];

export default async function AbsensiPage({ searchParams }: { searchParams: Promise<{ tanggal?: string; brand?: string; status?: string }> }) {
  const u = await requireUser("absensi");
  // Host/OP hanya mengisi absen miliknya sendiri (halaman /sesi), bukan galeri semua orang.
  if (!isManagerial(u)) redirect("/sesi");
  const sp = await searchParams;
  const tanggal = sp.tanggal || todayWib();
  const filterParam = sp.status || "";
  const canVerify = can(u, "absensi", "V");
  const [L, sessionsAll, assignments, logs] = await Promise.all([loadLookups(), all("live_sessions"), all("session_assignments"), all("attendance_logs")]);
  const brands = scopeByBrand(u, L.brands.map((b) => ({ ...b, brand_id: b.id })));
  const sessions = scopeByBrand(u, sessionsAll)
    .filter((s) => s.tanggal === tanggal && s.status !== "batal" && (!sp.brand || s.brand_id === sp.brand))
    .sort((a, b) => a.mulai_at.localeCompare(b.mulai_at) || a.brand_id.localeCompare(b.brand_id));
  const rows = sessions.flatMap((s) =>
    assignments
      .filter((a) => a.session_id === s.id && isActiveAssignment(a))
      .map((a) => {
        const my = logs.filter((l) => l.assignment_id === a.id && l.aktif);
        return { s, a, masuk: my.find((l) => l.jenis === "masuk"), pulang: my.find((l) => l.jenis === "pulang") };
      }),
  );
  const flagged = (r: (typeof rows)[number]) =>
    [r.masuk, r.pulang].some((l) => l && ["luar_lokasi", "pulang_awal", "otomatis_tutup", "manual", "terlambat"].includes(l.status)) ||
    (!!r.masuk?.device_id && !!L.profile.get(r.a.user_id)?.device_id_terdaftar && r.masuk.device_id !== L.profile.get(r.a.user_id)?.device_id_terdaftar);
  const perluCek = (r: (typeof rows)[number]) => flagged(r) && !r.a.terverifikasi;
  // Brief UI/UX F8: tab Perlu cek / Belum disetujui / Semua / Sudah disetujui. Bawaan: Perlu cek bila ada.
  const filter = filterParam || (rows.some(perluCek) ? "perlu_cek" : "semua");
  const TABS = [
    { key: "perlu_cek", label: "Perlu cek", n: rows.filter(perluCek).length },
    { key: "belum_diverifikasi", label: "Belum disetujui", n: rows.filter((r) => !r.a.terverifikasi).length },
    { key: "semua", label: "Semua", n: rows.length },
    { key: "sudah_disetujui", label: "Sudah disetujui", n: rows.filter((r) => r.a.terverifikasi).length },
  ];
  const shown = rows.filter((r) => {
    switch (filter) {
      case "sudah_disetujui": return !!r.a.terverifikasi;
      case "semua": return true;
      case "perlu_cek": return perluCek(r);
      case "tidak_hadir": return r.a.status === "tidak_hadir";
      case "belum_diverifikasi": return !r.a.terverifikasi;
      default: return r.masuk?.status === filter || r.pulang?.status === filter;
    }
  });
  const q = (p: Record<string, string>) => "/absensi?" + new URLSearchParams({ tanggal, ...(sp.brand ? { brand: sp.brand } : {}), status: filter, ...p }).toString();
  const workers = L.users.filter((x) => L.rolesOf(x.id).some((r) => r.startsWith("host_") || r.startsWith("op_")));

  const Photo = ({ l, label }: { l?: (typeof logs)[number]; label: string }) => (
    <div className="w-28 shrink-0">
      <div className="mb-1 text-[11px] text-slate-500">{label}</div>
      {l ? (
        <>
          {l.foto_url ? (
            <a href={l.foto_url} target="_blank"><img src={l.foto_url} alt={label} className="h-28 w-28 rounded-lg object-cover ring-1 ring-slate-200" loading="lazy" /></a>
          ) : (
            <div className="grid h-28 w-28 place-items-center rounded-lg bg-slate-100 text-[11px] text-slate-400">tanpa foto</div>
          )}
          <div className="mt-1 text-xs font-medium">{fmtTime(l.waktu_server)} <StatusBadge status={l.status} /></div>
          {l.is_manual && <Badge tone="violet">manual</Badge>}
          {l.jarak_meter != null && <div className="text-[11px] text-slate-500">{l.jarak_meter} m dari studio</div>}
          {(l.menit_selisih ?? 0) > 0 && <div className="text-[11px] text-amber-700">{l.jenis === "masuk" ? "terlambat" : "awal"} {l.menit_selisih} mnt</div>}
          {l.alasan_manual && <div className="text-[11px] text-slate-600">{l.alasan_manual}</div>}
          {canVerify && l.status === "luar_lokasi" && <ActionButton action={approveOutOfRangeAction} fields={{ id: l.id }}>Setujui lokasi</ActionButton>}
          {canVerify && l.status !== "ditolak" && (
            <details className="text-[11px]">
              <summary className="cursor-pointer text-rose-700">Tolak</summary>
              <Form action={rejectLogAction} className="mt-1 space-y-1">
                <input type="hidden" name="id" value={l.id} />
                <input name="alasan" className={input + " py-1 text-xs"} placeholder="Alasan" required />
                <Submit kind="small">Tolak foto</Submit>
              </Form>
            </details>
          )}
        </>
      ) : (
        <div className="grid h-28 w-28 place-items-center rounded-lg border border-dashed border-slate-300 text-[11px] text-slate-400">belum</div>
      )}
    </div>
  );

  return (
    <div>
      <PageHeader
        title="Absensi"
        desc={`${fmtDate(tanggal, true)} · ${shown.length} penugasan`}
        actions={
          <>
            <Link prefetch={false} className={btn.secondary} href={q({ tanggal: addDays(tanggal, -1) })}>←</Link>
            <Link prefetch={false} className={btn.secondary} href={q({ tanggal: todayWib() })}>Hari ini</Link>
            <Link prefetch={false} className={btn.secondary} href={q({ tanggal: addDays(tanggal, 1) })}>→</Link>
            {canVerify && <Link prefetch={false} className={btn.primary} href="/absensi/manual">+ Absen manual</Link>}
          </>
        }
      />
      <AutoForm action="/absensi" className="mb-4 grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-end">
        <Field label="Tanggal"><input type="date" name="tanggal" defaultValue={tanggal} className={input} /></Field>
        <Field label="Brand">
          <select name="brand" defaultValue={sp.brand ?? ""} className={input}>
            <option value="">Semua brand</option>
            {brands.map((b) => <option key={b.id} value={b.id}>{b.nama}</option>)}
          </select>
        </Field>
        <Field label="Status">
          <select name="status" defaultValue={filter} className={input}>
            {STATUS_FILTER.map((s) => <option key={s} value={s}>{s.replace(/_/g, " ")}</option>)}
          </select>
        </Field>
        <noscript><button className={btn.secondary}>Terapkan</button></noscript>
      </AutoForm>
      <nav className={cx("mb-4", chipRow)} aria-label="Status verifikasi">
        {TABS.map((t) => (
          <Link key={t.key} prefetch={false} href={q({ status: t.key })} aria-current={filter === t.key ? "page" : undefined} className={chip(filter === t.key)}>
            {t.label} · {t.n}
          </Link>
        ))}
      </nav>

      {canVerify && <ApproveManyForm />}
      <div>
        <div className="grid gap-3 xl:grid-cols-2">
          {shown.map(({ s, a, masuk, pulang }) => {
            const prof = L.profile.get(a.user_id);
            const devChanged = !!masuk?.device_id && !!prof?.device_id_terdaftar && masuk.device_id !== prof.device_id_terdaftar;
            return (
              <Card key={a.id} className={cx(a.terverifikasi && "border-emerald-200")}>
                <div className="flex items-start justify-between gap-2">
                  <label className="flex items-start gap-2">
                    {canVerify && !a.terverifikasi && <input type="checkbox" form="approve-many" name="ids" value={a.id} defaultChecked={!flagged({ s, a, masuk, pulang }) && !!masuk && !!pulang} className="mt-1 h-4 w-4" />}
                    <div>
                      <div className="font-semibold">{L.userName(a.user_id)} <span className="text-xs font-normal text-slate-500">{a.peran.toUpperCase()}</span></div>
                      <div className="text-xs text-slate-600">{L.brandName(s.brand_id)} · {L.platformName(s.platform_id)} · {fmtRange(s.mulai_at, s.selesai_at)} · {L.studioName(s.studio_id)}</div>
                    </div>
                  </label>
                  <div className="flex flex-col items-end gap-1">
                    <StatusBadge status={a.status} />
                    {a.terverifikasi ? <Badge tone="green">terverifikasi</Badge> : <Badge>belum diverifikasi</Badge>}
                    {devChanged && <Badge tone="red">ganti perangkat</Badge>}
                  </div>
                </div>
                <div className="mt-3 flex gap-3 overflow-x-auto">
                  <Photo l={masuk} label="Masuk" />
                  <Photo l={pulang} label="Pulang" />
                  <div className="min-w-0 flex-1 text-xs text-slate-600">
                    <div>Durasi jadwal: {sessionMinutes(s)} mnt</div>
                    <div>Durasi dibayar: <b>{a.durasi_bayar_menit ?? 0} mnt</b></div>
                    {(a.menit_terlambat ?? 0) > 0 && <div className="text-amber-700">Terlambat {a.menit_terlambat} mnt</div>}
                    {canVerify && pulang?.status === "pulang_awal" && (
                      <details className="mt-2">
                        <summary className="cursor-pointer text-link">Kecualikan pulang awal</summary>
                        <Form action={exceptEarlyAction} className="mt-1 space-y-1">
                          <input type="hidden" name="assignment_id" value={a.id} />
                          <input name="alasan" className={input + " py-1 text-xs"} placeholder="Alasan pengecualian" required />
                          <Submit kind="small">Simpan</Submit>
                        </Form>
                      </details>
                    )}
                    {canVerify && <Link prefetch={false} className={cx(btn.small, "mt-2")} href={`/absensi/manual?assignment=${a.id}`}>Absen manual</Link>}
                  </div>
                </div>
              </Card>
            );
          })}
        </div>
        {!shown.length && <div className="rounded-xl border border-dashed border-slate-300 p-8 text-center text-sm text-slate-400">Tidak ada data absensi untuk filter ini.</div>}
      </div>

      <Card title="Session Proof (PDF)" className="mt-6">
        <p className="mb-2 text-xs text-slate-500">Bukti sesi per orang untuk lampiran pengajuan pembayaran. Hanya sesi dengan absensi.</p>
        <form method="get" action="/api/attendance/session-proof" target="_blank" className="flex flex-wrap items-end gap-2">
          <Field label="Orang">
            <select name="user" className={input} required>
              {workers.map((w) => <option key={w.id} value={w.id}>{L.userName(w.id)}</option>)}
            </select>
          </Field>
          <Field label="Dari"><input type="date" name="from" defaultValue={mondayOf(addDays(todayWib(), -7))} className={input} required /></Field>
          <Field label="Sampai"><input type="date" name="to" defaultValue={addDays(mondayOf(addDays(todayWib(), -7)), 6)} className={input} required /></Field>
          <Field label="Brand">
            <select name="brand" className={input} defaultValue="">
              <option value="">Semua</option>
              {brands.map((b) => <option key={b.id} value={b.id}>{b.nama}</option>)}
            </select>
          </Field>
          <button className={btn.primary}>Buat PDF</button>
        </form>
      </Card>
    </div>
  );
}
