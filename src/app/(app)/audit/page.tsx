import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { all, find } from "@/lib/db";
import { canSeeGaji } from "@/lib/domain/roas";
import { getSettings } from "@/lib/settings";
import { TABLES } from "@/lib/db/schema";
import { loadLookups } from "@/lib/domain/common";
import { fmtDateTime, wibToIso } from "@/lib/time";
import { Badge, Card, PageHeader, Table, Td, btn, input } from "@/components/ui";
import { AutoForm } from "@/components/auto-form";

export const dynamic = "force-dynamic";
const PAGE = 100;
const SKIP = new Set(["updated_at", "created_at"]);

function short(v: unknown) {
  if (v === null || v === undefined || v === "") return "∅";
  if (typeof v === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(v)) return fmtDateTime(v);
  const s = typeof v === "string" ? v : JSON.stringify(v);
  return s.length > 60 ? s.slice(0, 60) + "…" : s;
}

function diff(before: unknown, after: unknown): [string, unknown, unknown][] {
  const b = (before && typeof before === "object" ? before : {}) as Record<string, unknown>;
  const a = (after && typeof after === "object" ? after : {}) as Record<string, unknown>;
  const keys = [...new Set([...Object.keys(b), ...Object.keys(a)])].filter((k) => !SKIP.has(k));
  return keys.filter((k) => JSON.stringify(b[k] ?? "") !== JSON.stringify(a[k] ?? "")).map((k) => [k, b[k], a[k]]);
}

const AKSI_TONE: Record<string, "green" | "blue" | "red" | "amber" | "gray"> = { buat: "green", ubah: "blue", hapus: "red", login: "gray", nonaktifkan: "amber" };

export default async function AuditPage({ searchParams }: { searchParams: Promise<{ entitas?: string; aktor?: string; dari?: string; sampai?: string; id?: string; aksi?: string; hal?: string }> }) {
  const u = await requireUser("audit");
  const sp = await searchParams;
  const L = await loadLookups();
  // Brief ROAS bagian 6: nominal gaji per orang hanya untuk Finance, HR, dan yang diberi izin.
  const gajiOk = canSeeGaji(u, await getSettings(), (await find("users", u.id)) ?? undefined);
  const from = sp.dari ? wibToIso(sp.dari, "00:00") : "";
  const to = sp.sampai ? wibToIso(sp.sampai, "23:59") : "";
  const logs = (await all("audit_logs"))
    .filter((l) => gajiOk || l.entitas !== "worker_salaries")
    .filter((l) => !sp.entitas || l.entitas === sp.entitas)
    .filter((l) => !sp.aktor || l.aktor_id === sp.aktor)
    .filter((l) => !sp.aksi || l.aksi === sp.aksi)
    .filter((l) => !sp.id || l.entitas_id === sp.id)
    .filter((l) => !from || l.waktu >= from)
    .filter((l) => !to || l.waktu <= to)
    .sort((a, b) => b.waktu.localeCompare(a.waktu));
  const page = Math.max(1, Number(sp.hal ?? 1));
  const shown = logs.slice((page - 1) * PAGE, page * PAGE);
  const pages = Math.max(1, Math.ceil(logs.length / PAGE));
  const qs = (p: number) => {
    const q = new URLSearchParams(Object.entries(sp).filter(([k, v]) => v && k !== "hal") as [string, string][]);
    q.set("hal", String(p));
    return `/audit?${q}`;
  };

  return (
    <div className="space-y-4">
      <PageHeader title="Log audit" desc="Semua perubahan data tercatat dan tidak bisa diubah atau dihapus." />
      <Card>
        <AutoForm action="/audit" className="grid gap-2 sm:grid-cols-6">
          <select name="entitas" defaultValue={sp.entitas ?? ""} className={input}>
            <option value="">Semua tabel</option>
            {Object.keys(TABLES).filter((t) => t !== "audit_logs").map((t) => <option key={t}>{t}</option>)}
          </select>
          <select name="aktor" defaultValue={sp.aktor ?? ""} className={input}>
            <option value="">Semua aktor</option>
            <option value="system">system</option>
            {L.users.map((x) => <option key={x.id} value={x.id}>{x.nama_lengkap}</option>)}
          </select>
          <select name="aksi" defaultValue={sp.aksi ?? ""} className={input}>
            <option value="">Semua aksi</option>
            {[...new Set(logs.map((l) => l.aksi))].sort().map((a) => <option key={a}>{a}</option>)}
          </select>
          <input type="date" name="dari" defaultValue={sp.dari} className={input} />
          <input type="date" name="sampai" defaultValue={sp.sampai} className={input} />
          <div className="flex gap-2">
            <noscript><button className={btn.secondary}>Filter</button></noscript>
            <Link prefetch={false} href="/audit" className={btn.secondary}>Reset</Link>
          </div>
        </AutoForm>
      </Card>
      <Card title={`${logs.length} catatan${sp.id ? ` untuk ${sp.id}` : ""}`}>
        <Table head={["Waktu", "Aktor", "Aksi", "Tabel / id", "Perubahan"]} empty={!shown.length}>
          {shown.map((l) => {
            const d = diff(l.data_sebelum, l.data_sesudah);
            return (
              <tr key={l.id}>
                <Td className="whitespace-nowrap text-xs">{fmtDateTime(l.waktu)}{l.ip && <div className="text-slate-400">{l.ip}</div>}</Td>
                <Td className="text-xs">{l.aktor_id === "system" ? "system" : L.userName(l.aktor_id)}</Td>
                <Td><Badge tone={AKSI_TONE[l.aksi] ?? "violet"}>{l.aksi}</Badge></Td>
                <Td className="text-xs">
                  {l.entitas}
                  <br />
                  <Link prefetch={false} href={`/audit?id=${l.entitas_id}`} className="font-mono text-link hover:underline">{l.entitas_id}</Link>
                </Td>
                <Td className="text-xs">
                  {l.aksi === "buat" ? (
                    <span className="text-slate-500">Data baru ({Object.keys((l.data_sesudah as object) ?? {}).length} kolom)</span>
                  ) : d.length ? (
                    <ul className="space-y-0.5">
                      {d.slice(0, 12).map(([k, b, a]) => (
                        <li key={k}>
                          <b>{k}</b>: <span className="text-rose-700 line-through">{short(b)}</span> → <span className="text-emerald-700">{short(a)}</span>
                        </li>
                      ))}
                      {d.length > 12 && <li className="text-slate-400">+{d.length - 12} kolom lain</li>}
                    </ul>
                  ) : (
                    <span className="text-slate-400">-</span>
                  )}
                </Td>
              </tr>
            );
          })}
        </Table>
        {pages > 1 && (
          <div className="mt-3 flex items-center gap-2 text-sm">
            {page > 1 && <Link prefetch={false} className={btn.small} href={qs(page - 1)}>← Sebelumnya</Link>}
            <span className="text-slate-500">Halaman {page} dari {pages}</span>
            {page < pages && <Link prefetch={false} className={btn.small} href={qs(page + 1)}>Berikutnya →</Link>}
          </div>
        )}
      </Card>
    </div>
  );
}
