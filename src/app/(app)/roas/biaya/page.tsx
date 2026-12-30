import Link from "next/link";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { all } from "@/lib/db";
import { KOMPONEN_OPERASIONAL, canEditRoasCosts, parseItemTambahan } from "@/lib/domain/roas";
import { hasRole } from "@/lib/rbac";
import { getSettings } from "@/lib/settings";
import { fmtDate, todayWib } from "@/lib/time";
import { Card, Field, PageHeader, Table, Td, input, rupiah } from "@/components/ui";
import { ActionButton, Form, Submit } from "@/components/form";
import { addBiayaAction, addItemTambahanAction, addOperasionalAction, deleteBiayaAction, removeItemTambahanAction, saveTarifLemburAction } from "../actions";

export const dynamic = "force-dynamic";

const JENIS_LABEL: Record<string, string> = { operasional: "Operasional studio", iklan: "Iklan live", diskon: "Diskon & voucher (info)", tambahan: "Item tambahan" };

/** Brief ROAS bagian 2: biaya yang diisi manual (operasional studio, iklan, diskon, item tambahan). */
export default async function RoasBiayaPage() {
  const u = await requireUser();
  if (!canEditRoasCosts(u)) redirect("/roas");
  const [costs, brands, platforms, studios, settings] = await Promise.all([all("roas_costs"), all("brands"), all("platforms"), all("studios"), getSettings()]);
  const tambahan = parseItemTambahan(settings.roas_item_tambahan);
  const atur = hasRole(u, "super_admin", "koordinator");
  const name = (list: { id: string; nama: string }[], id: string) => list.find((x) => x.id === id)?.nama ?? "";
  const rows = costs.filter((c) => !c.deleted_at).sort((a, b) => b.mulai.localeCompare(a.mulai) || b.created_at.localeCompare(a.created_at)).slice(0, 200);
  const bulanIni = todayWib().slice(0, 7);
  const brandSel = (
    <Field label="Brand"><select name="brand_id" className={input}><option value="">Semua brand</option>{brands.map((b) => <option key={b.id} value={b.id}>{b.nama}</option>)}</select></Field>
  );
  const platformSel = (
    <Field label="Platform"><select name="platform_id" className={input}><option value="">Semua</option>{platforms.map((p) => <option key={p.id} value={p.id}>{p.nama}</option>)}</select></Field>
  );
  return (
    <div className="space-y-4">
      <PageHeader title="Biaya ROAS" desc="Biaya yang diisi manual. Nilainya dibagi rata per hari sesuai periode yang dipilih di halaman ROAS." actions={<Link prefetch={false} className="text-sm text-link hover:underline" href="/roas">← Kembali ke ROAS</Link>} />

      <Card title="Operasional studio (per bulan)">
        <Form action={addOperasionalAction} resetOnSuccess className="grid gap-3 sm:grid-cols-3">
          <Field label="Studio"><select name="studio_id" required className={input}><option value="">Pilih studio</option>{studios.map((s) => <option key={s.id} value={s.id}>{s.nama}</option>)}</select></Field>
          <Field label="Bulan"><input type="month" name="bulan" defaultValue={bulanIni} required className={input} /></Field>
          {Object.entries(KOMPONEN_OPERASIONAL).map(([k, l]) => (
            <Field key={k} label={`${l} (Rp)`}><input type="number" name={k} min={0} inputMode="numeric" className={input} /></Field>
          ))}
          <Field label="Keterangan"><input name="keterangan" className={input} /></Field>
          <div className="sm:col-span-3"><Submit>Simpan biaya operasional</Submit></div>
        </Form>
      </Card>

      <Card title="Iklan live, diskon, atau item tambahan">
        <Form action={addBiayaAction} resetOnSuccess className="grid gap-3 sm:grid-cols-3">
          <Field label="Jenis">
            <select name="jenis" className={input}>
              <option value="iklan">Iklan live</option>
              <option value="diskon">Diskon & voucher (info saja)</option>
              {tambahan.length > 0 && <option value="tambahan">Item tambahan</option>}
            </select>
          </Field>
          {tambahan.length > 0 && (
            <Field label="Item tambahan (jika jenis item tambahan)"><select name="kode" className={input}><option value="">-</option>{tambahan.map((t) => <option key={t.kode} value={t.kode}>{t.label}</option>)}</select></Field>
          )}
          {brandSel}
          {platformSel}
          <Field label="Mulai"><input type="date" name="mulai" required className={input} /></Field>
          <Field label="Selesai"><input type="date" name="selesai" className={input} /></Field>
          <Field label="Total nominal (Rp)"><input type="number" name="nominal" min={0} required inputMode="numeric" className={input} /></Field>
          <Field label="Keterangan"><input name="keterangan" className={input} /></Field>
          <div className="sm:col-span-3"><Submit>Simpan</Submit></div>
        </Form>
        <p className="mt-2 text-xs text-slate-500">Biaya iklan yang sudah tercatat di laporan sesi ikut dihitung otomatis; isi di sini hanya biaya iklan di luar laporan.</p>
      </Card>

      {atur && (
        <Card title="Item biaya tambahan & tarif lembur">
          <div className="grid gap-4 lg:grid-cols-2">
            <div className="space-y-3">
              <ul className="divide-y divide-slate-100 text-sm">
                {tambahan.map((t) => (
                  <li key={t.kode} className="flex min-h-11 items-center justify-between gap-2">
                    <span>{t.label} <span className="text-xs text-slate-500">· awal {t.awal ? "dicentang" : "tidak dicentang"}</span></span>
                    <ActionButton action={removeItemTambahanAction} fields={{ kode: t.kode }} confirm={`Hapus item "${t.label}" dari daftar?`} kind="danger">Hapus</ActionButton>
                  </li>
                ))}
                {!tambahan.length && <li className="py-2 text-slate-500">Belum ada item tambahan.</li>}
              </ul>
              <Form action={addItemTambahanAction} resetOnSuccess className="flex flex-wrap items-end gap-2">
                <div className="min-w-[180px] flex-1"><Field label="Nama item baru"><input name="label" required className={input} /></Field></div>
                <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" name="awal" value="1" className="h-5 w-5" /> Dicentang di awal</label>
                <Submit>Tambah item</Submit>
              </Form>
            </div>
            <Form action={saveTarifLemburAction} className="flex flex-wrap items-end gap-2">
              <div className="min-w-[180px] flex-1"><Field label="Tarif lembur estimasi (Rp/jam)"><input type="number" name="tarif" min={0} defaultValue={settings.tarif_lembur_estimasi} className={input} /></Field></div>
              <Submit>Simpan tarif</Submit>
            </Form>
          </div>
        </Card>
      )}

      <Card title="Biaya yang sudah diisi">
        <Table head={["Jenis", "Untuk", "Periode", "Nominal", "Keterangan", ""]} empty={!rows.length}>
          {rows.map((c) => (
            <tr key={c.id}>
              <Td>{JENIS_LABEL[c.jenis] ?? c.jenis}{c.kode && <div className="text-xs text-slate-500">{KOMPONEN_OPERASIONAL[c.kode] ?? tambahan.find((t) => t.kode === c.kode)?.label ?? c.kode}</div>}</Td>
              <Td className="text-xs">{[name(studios, c.studio_id), name(brands, c.brand_id), name(platforms, c.platform_id)].filter(Boolean).join(" · ") || "Semua"}</Td>
              <Td className="text-xs">{c.jenis === "operasional" ? c.mulai.slice(0, 7) : `${fmtDate(c.mulai)}${c.selesai && c.selesai !== c.mulai ? ` – ${fmtDate(c.selesai)}` : ""}`}</Td>
              <Td className="tabular-nums">{rupiah(c.nominal)}</Td>
              <Td className="text-xs">{c.keterangan || "-"}</Td>
              <Td><ActionButton action={deleteBiayaAction} fields={{ id: c.id }} confirm="Hapus biaya ini?" kind="danger">Hapus</ActionButton></Td>
            </tr>
          ))}
        </Table>
      </Card>
    </div>
  );
}
