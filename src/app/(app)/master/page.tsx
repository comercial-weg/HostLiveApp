import Link from "next/link";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { all } from "@/lib/db";
import { driverKind } from "@/lib/db/driver";
import { MASTERS } from "@/lib/domain/master";
import { RoleCode, ROLE_NAMES, can, hasRole } from "@/lib/rbac";
import { Badge, Card, PageHeader, btn } from "@/components/ui";
import { Form, Submit } from "@/components/form";
import { bootstrapAction, initialDataAction } from "./actions";

export const dynamic = "force-dynamic";

type Step = { no: number; title: string; done: boolean; detail: string; links: [string, string][] };

export default async function MasterIndex() {
  const u = await requireUser();
  if (!can(u, "master") && !hasRole(u, "brand_approval")) redirect("/?ditolak=1");
  const [settings, brands, platforms, studios, users, roles, userRoles, profiles, rates, campaigns, templates, products, notifTpl, signatories, sessions, requests, knowledge] =
    await Promise.all([
      all("app_settings"), all("brands"), all("platforms"), all("studios"), all("users"), all("roles"), all("user_roles"),
      all("worker_profiles"), all("rate_cards"), all("campaigns"), all("slot_templates"), all("products"),
      all("notification_templates"), all("signatories"), all("live_sessions"), all("payment_requests"), all("knowledge_articles"),
    ]);
  const roleId = (c: RoleCode) => roles.find((r) => r.kode === c)?.id;
  const countRole = (c: RoleCode) => userRoles.filter((ur) => ur.role_id === roleId(c)).length;
  const pengelola: RoleCode[] = ["manager", "brand_approval", "koordinator", "finance", "hr", "signatory"];
  const missingRoles = pengelola.filter((c) => countRole(c) === 0);
  const workers = (["host_inhouse", "host_freelance", "op_inhouse", "op_freelance"] as RoleCode[]).reduce((a, c) => a + countRole(c), 0);

  const steps: Step[] = [
    { no: 1, title: "Pengaturan umum, kop, dan format nomor dokumen", done: settings.some((s) => s.kunci === "nama_perusahaan"), detail: `${settings.length} pengaturan disimpan (sisanya memakai nilai bawaan)`, links: [["/master/pengaturan", "Pengaturan"]] },
    { no: 2, title: "Brand, platform, dan studio", done: brands.length > 0 && platforms.length > 0 && studios.length > 0, detail: `${brands.length} brand · ${platforms.length} platform · ${studios.length} studio`, links: [["/master/brands", "Brand"], ["/master/platforms", "Platform"], ["/master/studios", "Studio"]] },
    { no: 3, title: "Peran dan akun pengelola", done: missingRoles.length === 0 && signatories.length > 0, detail: missingRoles.length ? `Belum ada: ${missingRoles.map((c) => ROLE_NAMES[c]).join(", ")}` : `Lengkap · ${signatories.length} penandatangan`, links: [["/master/users", "Akun & peran"], ["/master/signatories", "Penandatangan"]] },
    { no: 4, title: "Akun host dan OP beserta profilnya", done: workers > 0 && profiles.length > 0, detail: `${workers} akun host/OP · ${profiles.length} profil`, links: [["/master/import?jenis=akun", "Impor Excel"], ["/master/users", "Akun"]] },
    { no: 5, title: "Rate card dan kalender kampanye", done: rates.length > 0, detail: `${rates.length} tarif · ${campaigns.length} kampanye`, links: [["/master/rate-cards", "Rate card"], ["/master/campaigns", "Kampanye"]] },
    { no: 6, title: "Template slot per brand", done: templates.length > 0, detail: `${templates.length} template untuk ${new Set(templates.map((t) => t.brand_id)).size} brand`, links: [["/master/slot-templates", "Template slot"]] },
    { no: 7, title: "Produk dan knowledge base awal", done: products.length > 0, detail: `${products.length} produk · ${knowledge.length} artikel`, links: [["/master/products", "Produk"], ["/master/import?jenis=produk", "Impor produk"]] },
    { no: 8, title: "Template notifikasi, lalu uji kirim", done: notifTpl.length > 0, detail: notifTpl.length ? `${notifTpl.length} template` : "Belum ada; sistem memakai teks bawaan", links: [["/master/notification-templates", "Template notifikasi"]] },
    { no: 9, title: "Uji coba satu minggu penuh, dari jadwal sampai pengajuan bayar", done: sessions.length > 0 && requests.length > 0, detail: `${sessions.length} sesi · ${requests.length} pengajuan bayar`, links: [["/jadwal", "Jadwal"], ["/pembayaran", "Pembayaran"]] },
  ];
  const doneCount = steps.filter((s) => s.done).length;
  const admin = can(u, "master", "K");
  const visibleMasters = admin || can(u, "master") ? MASTERS : MASTERS.filter((m) => m.table === "products");

  return (
    <div className="space-y-4">
      <PageHeader title="Data Master" desc="Semua data master diisi dari aplikasi, tanpa bantuan developer." />
      {(admin || can(u, "master")) && (
        <Card title={`Checklist deployment · ${doneCount}/${steps.length}`}>
          <ol className="divide-y divide-slate-100">
            {steps.map((s) => (
              <li key={s.no} className="flex flex-wrap items-start justify-between gap-2 py-2.5">
                <div className="flex gap-3">
                  <span className={`mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-full text-xs font-semibold ${s.done ? "bg-emerald-100 text-emerald-700" : "bg-slate-100 text-slate-500"}`}>
                    {s.done ? "✓" : s.no}
                  </span>
                  <div>
                    <div className="text-sm font-medium">{s.title}</div>
                    <div className="text-xs text-slate-500">{s.detail}</div>
                  </div>
                </div>
                <div className="flex flex-wrap gap-1">
                  {s.links.map(([href, label]) => (
                    <Link prefetch={false} key={href} href={href} className={btn.small}>{label}</Link>
                  ))}
                </div>
              </li>
            ))}
          </ol>
        </Card>
      )}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {(admin || can(u, "master")) && (
          <>
            <Link prefetch={false} href="/master/users" className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm hover:border-indigo-300">
              <div className="font-medium">Akun, peran, dan profil</div>
              <div className="mt-1 text-xs text-slate-500">{users.length} akun · akses brand · rekening · kontrak</div>
            </Link>
            <Link prefetch={false} href="/master/import" className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm hover:border-indigo-300">
              <div className="font-medium">Impor Excel</div>
              <div className="mt-1 text-xs text-slate-500">Akun + profil, dan produk; baris salah ditolak tanpa membatalkan yang benar</div>
            </Link>
            <Link prefetch={false} href="/master/pengaturan" className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm hover:border-indigo-300">
              <div className="font-medium">Pengaturan</div>
              <div className="mt-1 text-xs text-slate-500">Toleransi, radius, bobot leaderboard, kop & nomor dokumen</div>
            </Link>
          </>
        )}
        {visibleMasters.map((m) => (
          <Link prefetch={false} key={m.slug} href={`/master/${m.slug}`} className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm hover:border-indigo-300">
            <div className="font-medium">{m.title}</div>
            <div className="mt-1 text-xs text-slate-500">{m.desc}</div>
          </Link>
        ))}
      </div>
      {admin && (
        <Card title="Data awal dari dokumen PRD">
          <p className="mb-3 text-sm text-slate-600">
            Mengisi data master sesuai dokumen PRD: brand Heylocal, Boonaboo, Heymale; platform TikTok Shop dan Shopee; akun dan peran awal
            (Manager, Brand Approval, Koordinator, host in-house dan freelance, OP, penandatangan); tarif berlaku (host freelance Rp75.000/jam,
            OP freelance Rp40.000/jam, lembur Rp30.000 dan Rp55.000/jam, transport Rp50.000/hari); urutan penandatangan Form Pengajuan dan
            Internal Memo; template slot per brand; dan kampanye Ramadan 2027. Aman diklik ulang: data yang sudah ada dilewati.
          </p>
          <Form action={initialDataAction} confirm="Isi data awal sesuai dokumen PRD? Data yang sudah ada tidak diubah.">
            <Submit>Isi data awal dari dokumen PRD</Submit>
          </Form>
        </Card>
      )}
      {admin && (
        <Card title="Struktur database">
          <p className="mb-3 text-sm text-slate-600">
            Database: <Badge tone="blue">{driverKind() === "sheets" ? "Google Sheets" : "Lokal (JSON)"}</Badge>. Tombol ini membuat tab tabel yang belum ada
            dan menambah kolom baru di akhir header setelah aplikasi diperbarui. Data yang ada tidak diubah.
          </p>
          <Form action={bootstrapAction}>
            <Submit kind="secondary">Inisialisasi / perbarui struktur database</Submit>
          </Form>
        </Card>
      )}
    </div>
  );
}
