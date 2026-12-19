import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { where } from "@/lib/db";
import { loadLookups, sessionLabel } from "@/lib/domain/common";
import { CHECKLIST_GROUPS, HANDOVER_ITEMS, sessionAccess } from "@/lib/domain/tracker";
import { Alert, Card, PageHeader, StatusBadge, input } from "@/components/ui";
import { Form, Submit } from "@/components/form";
import { fmtDateTime } from "@/lib/time";
import { saveChecklistAction } from "./actions";

export const dynamic = "force-dynamic";

export default async function ChecklistPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const u = await requireUser("checklist");
  let access;
  try {
    access = await sessionAccess(u, id);
  } catch (e) {
    return <Alert tone="red">{e instanceof Error ? e.message : String(e)}</Alert>;
  }
  const { session, canFill } = access;
  const L = await loadLookups();
  const lists = await where("prelive_checklists", (c) => c.session_id === id);
  const ringkas = !(session.butuh_op && session.butuh_op > 0);
  const groups = CHECKLIST_GROUPS.map((g) => ({ ...g, items: g.items.filter((i) => !ringkas || i.ringkas) })).filter((g) => g.items.length);

  const section = (jenis: "pra_live" | "serah_terima", title: string, items: { group: string; items: { key: string; label: string }[] }[]) => {
    const cur = lists.find((c) => c.jenis === jenis);
    const checked = (cur?.item ?? {}) as Record<string, boolean>;
    return (
      <Card title={title} actions={cur ? <StatusBadge status={cur.status} /> : <StatusBadge status="belum_diisi" />}>
        {cur && (
          <p className="mb-2 text-xs text-slate-500">
            Terakhir diisi {L.userName(cur.diisi_oleh)} · {fmtDateTime(cur.selesai_at)}
          </p>
        )}
        <Form action={saveChecklistAction} className="space-y-3">
          <input type="hidden" name="session_id" value={id} />
          <input type="hidden" name="jenis" value={jenis} />
          {items.map((g) => (
            <fieldset key={g.group}>
              <legend className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">{g.group}</legend>
              <div className="space-y-1">
                {g.items.map((i) => (
                  <label key={i.key} className="flex items-center gap-3 rounded-lg border border-slate-200 px-3 py-3 text-sm active:bg-slate-50">
                    <input type="checkbox" name="item" value={i.key} defaultChecked={Boolean(checked[i.key])} disabled={!canFill} className="h-5 w-5 accent-indigo-600" />
                    {i.label}
                  </label>
                ))}
              </div>
            </fieldset>
          ))}
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-slate-600">Kendala (alat rusak, host terlambat, dll.)</span>
            <textarea name="kendala" rows={2} className={input} defaultValue={cur?.kendala.replace(/(\. )?Belum siap: .*$/, "") ?? ""} disabled={!canFill} />
          </label>
          {canFill && <Submit className="w-full">Simpan checklist</Submit>}
        </Form>
      </Card>
    );
  };

  return (
    <div className="mx-auto max-w-xl space-y-4">
      <PageHeader
        title="Checklist kesiapan"
        desc={`${sessionLabel(session, L)} · ${L.studioName(session.studio_id)}`}
        actions={<Link prefetch={false} href={`/sesi/${id}/laporan`} className="text-sm text-indigo-700 hover:underline">Laporan sesi →</Link>}
      />
      {ringkas && <Alert tone="blue">Sesi tanpa OP: host mengisi checklist versi ringkas sendiri.</Alert>}
      {section("pra_live", "Sebelum live", groups)}
      {section("serah_terima", "Setelah live: serah terima", [{ group: "Serah terima", items: HANDOVER_ITEMS }])}
    </div>
  );
}
