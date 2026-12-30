import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { all } from "@/lib/db";
import { FieldDef, MasterConfig, canManage, canView, masterBySlug, resolveOptions } from "@/lib/domain/master";
import { canSeeBrand } from "@/lib/rbac";
import { namaHari } from "@/lib/time";
import { Badge, Card, Field, LinkBtn, PageHeader, Table, Td, btn, input, rupiah } from "@/components/ui";
import { AutoForm } from "@/components/auto-form";
import { ActionButton, Form, Submit } from "@/components/form";
import { removeMasterAction, saveMasterAction, toggleActiveAction } from "./actions";
import { LocateButton } from "./locate";

export const dynamic = "force-dynamic";

type Opts = Record<string, [string, string][]>;
type Rec = Record<string, unknown>;

function display(f: FieldDef, v: unknown, opts: Opts) {
  if (f.type === "bool") return v ? <Badge tone="green">Ya</Badge> : <Badge>Tidak</Badge>;
  if (f.type === "list") return Array.isArray(v) ? v.join(", ") : String(v ?? "");
  if (f.type === "select") {
    if (v === "" || v === null || v === undefined) return f.emptyLabel ? <span className="text-slate-400">{f.emptyLabel}</span> : "-";
    if (f.key === "hari") return namaHari(Number(v));
    return opts[f.key]?.find(([k]) => k === String(v))?.[1] ?? String(v);
  }
  if (f.type === "number" && /nilai|harga/.test(f.key)) return rupiah(v as number);
  const s = String(v ?? "");
  return s.length > 80 ? s.slice(0, 80) + "…" : s || "-";
}

function Input({ f, value, opts }: { f: FieldDef; value: unknown; opts: Opts }) {
  const v = value === undefined || value === null ? (f.default ?? "") : value;
  switch (f.type) {
    case "bool":
      return (
        <label className="flex items-center gap-2 pt-6 text-sm">
          <input type="checkbox" name={f.key} defaultChecked={Boolean(v)} className="h-4 w-4" /> {f.label}
        </label>
      );
    case "select":
      return (
        <Field label={f.label + (f.required ? " *" : "")} hint={f.hint}>
          <select name={f.key} defaultValue={String(v)} className={input} required={f.required}>
            <option value="">{f.emptyLabel ?? "— pilih —"}</option>
            {(opts[f.key] ?? []).map(([k, l]) => (
              <option key={k} value={k}>{l}</option>
            ))}
          </select>
        </Field>
      );
    case "textarea":
      return (
        <Field label={f.label + (f.required ? " *" : "")} hint={f.hint}>
          <textarea name={f.key} defaultValue={String(v)} rows={3} className={input} required={f.required} />
        </Field>
      );
    case "list":
      return (
        <Field label={f.label} hint={f.hint}>
          <input name={f.key} defaultValue={Array.isArray(v) ? v.join(", ") : String(v)} className={input} />
        </Field>
      );
    default:
      return (
        <Field label={f.label + (f.required ? " *" : "")} hint={f.hint}>
          <input
            name={f.key}
            type={f.type === "number" ? "number" : f.type}
            step={f.step ?? (f.type === "number" ? "1" : undefined)}
            defaultValue={String(v)}
            className={input}
            required={f.required}
          />
        </Field>
      );
  }
}

function EditForm({ cfg, row, opts }: { cfg: MasterConfig; row: Rec | null; opts: Opts }) {
  return (
    <Form action={saveMasterAction} className="space-y-3">
      <input type="hidden" name="_slug" value={cfg.slug} />
      <input type="hidden" name="_id" value={(row?.id as string) ?? ""} />
      <div className="grid gap-3 sm:grid-cols-2">
        {cfg.fields.map((f) => (
          <div key={f.key} className={f.type === "textarea" ? "sm:col-span-2" : ""}>
            <Input f={f} value={row?.[f.key]} opts={opts} />
          </div>
        ))}
      </div>
      {cfg.table === "studios" && <LocateButton />}
      {cfg.table === "studios" && Boolean(row?.lat) && (
        <a className={btn.ghost} target="_blank" rel="noreferrer" href={`https://www.google.com/maps?q=${row?.lat},${row?.lng}`}>
          Lihat titik di Google Maps ↗
        </a>
      )}
      <div className="flex gap-2">
        <Submit>{row ? "Simpan perubahan" : "Tambah"}</Submit>
        <Link prefetch={false} href={`/master/${cfg.slug}`} className={btn.secondary}>Batal</Link>
      </div>
    </Form>
  );
}

export default async function MasterPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ edit?: string; baru?: string; brand?: string }>;
}) {
  const { slug } = await params;
  const sp = await searchParams;
  const cfg = masterBySlug(slug);
  if (!cfg) notFound();
  const u = await requireUser();
  if (!canView(u, cfg)) redirect("/?ditolak=1");

  const opts: Opts = {};
  for (const f of cfg.fields) if (f.options) opts[f.key] = await resolveOptions(f.options);
  if (cfg.table === "products" && u.brandIds !== "all") {
    opts.brand_id = opts.brand_id.filter(([id]) => canSeeBrand(u, id));
  }

  let rows = (await all(cfg.table)) as unknown as Rec[];
  if (cfg.fields.some((f) => f.key === "brand_id") && u.brandIds !== "all") {
    rows = rows.filter((r) => !r.brand_id || canSeeBrand(u, String(r.brand_id)));
  }
  if (sp.brand) rows = rows.filter((r) => r.brand_id === sp.brand);
  rows = cfg.sort ? [...rows].sort(cfg.sort) : [...rows].sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));

  const editing = sp.edit ? rows.find((r) => r.id === sp.edit) ?? null : null;
  const showForm = sp.baru === "1" || Boolean(editing);
  const manage = canManage(u, cfg);
  const hasAktif = cfg.fields.some((f) => f.key === "aktif");
  const listFields = cfg.list.map((k) => cfg.fields.find((f) => f.key === k)!).filter(Boolean);
  const hasBrand = cfg.fields.some((f) => f.key === "brand_id");

  return (
    <div className="space-y-4">
      <PageHeader
        title={cfg.title}
        desc={cfg.desc}
        actions={
          <>
            <LinkBtn href="/master">← Data Master</LinkBtn>
            {cfg.table === "products" && manage && <LinkBtn href="/master/import?jenis=produk">Impor Excel</LinkBtn>}
            {manage && !showForm && <LinkBtn href={`/master/${cfg.slug}?baru=1`} kind="primary">+ Tambah</LinkBtn>}
          </>
        }
      />
      {showForm && manage && (
        <Card title={editing ? `Ubah ${cfg.title.toLowerCase()}` : `Tambah ${cfg.title.toLowerCase()}`}>
          <EditForm cfg={cfg} row={editing} opts={opts} />
        </Card>
      )}
      <Card
        title={`${rows.length} data`}
        actions={
          hasBrand && (
            <AutoForm action={`/master/${slug}`} className="flex items-center gap-2 text-sm">
              <select name="brand" defaultValue={sp.brand ?? ""} className={input + " py-1"} aria-label="Filter brand">
                <option value="">Semua brand</option>
                {(opts.brand_id ?? []).map(([k, l]) => (
                  <option key={k} value={k}>{l}</option>
                ))}
              </select>
              <noscript><button className={btn.small}>Filter</button></noscript>
            </AutoForm>
          )
        }
      >
        <Table head={[...listFields.map((f) => f.label), manage ? "Aksi" : ""]} empty={!rows.length}>
          {rows.map((r) => (
            <tr key={String(r.id)} className={hasAktif && !r.aktif ? "opacity-60" : ""}>
              {listFields.map((f) => (
                <Td key={f.key}>{display(f, r[f.key], opts)}</Td>
              ))}
              <Td className="whitespace-nowrap">
                {manage && (
                  <div className="flex flex-wrap gap-1">
                    <Link prefetch={false} className={btn.small} href={`/master/${cfg.slug}?edit=${r.id}`}>Ubah</Link>
                    {hasAktif && (
                      <ActionButton action={toggleActiveAction} fields={{ _slug: cfg.slug, _id: String(r.id) }}>
                        {r.aktif ? "Nonaktifkan" : "Aktifkan"}
                      </ActionButton>
                    )}
                    <ActionButton
                      action={removeMasterAction}
                      fields={{ _slug: cfg.slug, _id: String(r.id) }}
                      confirm="Hapus data ini? Data yang sudah dipakai tidak bisa dihapus."
                    >
                      Hapus
                    </ActionButton>
                  </div>
                )}
              </Td>
            </tr>
          ))}
        </Table>
      </Card>
    </div>
  );
}
