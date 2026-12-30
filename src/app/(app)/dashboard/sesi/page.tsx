import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { EventBadge } from "@/components/event-badge";
import { emptySlots, filterQuery, loadRaw, parseFilters, sessionRows, slotStats, summarize, viewMode } from "@/lib/domain/analytics";
import { sessionLabel } from "@/lib/domain/common";
import { Card, PageHeader, StatusBadge, Table, Td, num, pct, rupiah, cx } from "@/components/ui";
import { FilterBar } from "../_filters";

export const dynamic = "force-dynamic";

const STATUS = [
  { key: "", label: "Semua sesi" },
  { key: "verified", label: "Terverifikasi" },
  { key: "tanpa_laporan", label: "Selesai tanpa laporan terverifikasi" },
  { key: "kosong", label: "Slot kosong" },
  { key: "checklist", label: "Checklist tidak lengkap" },
];

export default async function DrillDown({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const u = await requireUser("dashboard");
  const f = parseFilters(sp);
  const personal = viewMode(u) === "personal";
  if (personal) f.user = u.id; // host/OP hanya melihat sesi miliknya
  const status = typeof sp.status === "string" ? sp.status : "";
  const raw = await loadRaw();
  const L = raw.L;
  const avg = slotStats(raw);
  let rows = sessionRows(u, raw, f, avg);
  const now = new Date().toISOString();
  if (status === "verified") rows = rows.filter((x) => x.verified);
  if (status === "tanpa_laporan") rows = rows.filter((x) => x.s.selesai_at < now && x.asg.length && !x.verified && !["batal", "kosong"].includes(x.s.status));
  if (status === "kosong") {
    const ids = new Set(emptySlots(raw, rows, avg).list.map((e) => e.x.s.id));
    rows = rows.filter((x) => ids.has(x.s.id));
  }
  if (status === "checklist") {
    rows = rows.filter((x) => x.s.selesai_at < now && x.asg.length && !["batal", "kosong"].includes(x.s.status) && raw.checklists.find((c) => c.session_id === x.s.id && c.jenis === "pra_live")?.status !== "lengkap");
  }
  const sum = summarize(rows);
  const base = { ...f, ...(personal ? { user: "" } : {}) };
  return (
    <div>
      <PageHeader title="Daftar sesi pembentuk angka" desc={`${rows.length} sesi · GMV ${rupiah(sum.gmv)} · ${num(sum.jam, 1)} jam live terverifikasi`} actions={<Link prefetch={false} href={`/dashboard?${filterQuery(base)}`} className="text-sm text-link hover:underline">← Dashboard</Link>} />
      <FilterBar f={f} L={L} brandIds={u.brandIds} action="/dashboard/sesi" showPeople={!personal} extra={status ? { status } : {}} />
      <div className="mb-3 flex flex-wrap gap-1">
        {STATUS.map((s) => (
          <Link prefetch={false} key={s.key} href={`/dashboard/sesi?${filterQuery(base, s.key ? { status: s.key } : {})}`} className={cx("rounded-full border px-3 py-1 text-xs", status === s.key ? "border-link bg-soft text-link" : "border-slate-200 bg-white text-slate-600")}>{s.label}</Link>
        ))}
      </div>
      <Card>
        <Table head={["Sesi", "Host / OP", "Status sesi", "Laporan", "GMV", "Views", "Pesanan", "GMV/jam", "Indeks slot", "Konversi"]} empty={!rows.length}>
          {rows.map((x) => (
            <tr key={x.s.id}>
              <Td>
                <Link prefetch={false} className="text-link hover:underline" href={personal ? `/sesi/${x.s.id}/laporan` : `/tracker/${x.s.id}`}>{sessionLabel(x.s, L)}</Link>
                {x.event && <EventBadge label={x.event} />}
              </Td>
              <Td className="text-xs">{x.asg.map((a) => `${L.userName(a.user_id)}${a.peran === "op" ? " (OP)" : ""}`).join(", ") || "-"}</Td>
              <Td><StatusBadge status={x.s.status} /></Td>
              <Td><StatusBadge status={x.r?.status ?? "belum_diisi"} /></Td>
              <Td className="tabular-nums">{x.verified ? rupiah(x.r?.gmv) : "-"}</Td>
              <Td className="tabular-nums">{x.verified ? num(x.r?.views) : "-"}</Td>
              <Td className="tabular-nums">{x.verified ? num(x.r?.pesanan) : "-"}</Td>
              <Td className="tabular-nums">{rupiah(x.m?.gmv_jam)}</Td>
              <Td className="tabular-nums">{num(x.m?.indeks_slot, 0)}</Td>
              <Td className="tabular-nums">{pct(x.m?.konversi, 2)}</Td>
            </tr>
          ))}
        </Table>
      </Card>
    </div>
  );
}
