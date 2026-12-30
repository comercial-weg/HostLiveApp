import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { all, find } from "@/lib/db";
import { decrypt } from "@/lib/crypto";
import { ROLE_NAMES, canSeeBrand, hasRole, isHostOrOp } from "@/lib/rbac";
import { loadLookups } from "@/lib/domain/common";
import { isActiveAssignment } from "@/lib/domain/schedule";
import { tierAt } from "@/lib/domain/payment";
import { addDays, fmtDate, fmtRange, todayWib } from "@/lib/time";
import { Avatar, PlatformTag } from "@/components/icons";
import { Alert, Badge, Card, PageHeader, StatusBadge } from "@/components/ui";

export const dynamic = "force-dynamic";

const STATUS_AKUN: Record<string, [string, "green" | "amber" | "gray" | "red"]> = {
  onboarding: ["Onboarding", "amber"], aktif: ["Aktif", "green"], nonaktif: ["Nonaktif", "gray"], keluar: ["Keluar", "red"],
};

/**
 * Revisi poin 14: detail Host/OP dari klik nama. Pengelola melihat kontrak dan
 * tier; data sensitif (rekening, kontak darurat, tanggal lahir) hanya Super
 * Admin dan HR. Host/OP lain hanya melihat info tugas yang relevan.
 */
export default async function OrangPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const u = await requireUser();
  const L = await loadLookups();
  const person = L.user.get(id);
  if (!person) return <Alert tone="red">Orang tidak ditemukan.</Alert>;
  const brands = L.brandsOf(id);
  const self = u.id === id;
  const manager = hasRole(u, "super_admin", "manager", "koordinator", "hr", "finance") || (hasRole(u, "brand_approval") && brands.some((b) => canSeeBrand(u, b)));
  const sensitive = hasRole(u, "super_admin", "hr");
  const today = todayWib();
  const [profiles, contracts, tiers, sessions, assignments] = await Promise.all([
    all("worker_profiles"), all("contracts"), all("worker_tiers"), all("live_sessions"), all("session_assignments"),
  ]);
  const sMap = new Map(sessions.map((s) => [s.id, s]));
  // Host/OP lain hanya boleh membuka orang yang bertugas bersamanya (sesi yang sama, ±14 hari).
  const myIds = new Set(assignments.filter((a) => a.user_id === u.id && isActiveAssignment(a)).map((a) => a.session_id));
  const shared = assignments
    .filter((a) => a.user_id === id && isActiveAssignment(a) && myIds.has(a.session_id))
    .map((a) => ({ a, s: sMap.get(a.session_id)! }))
    .filter((x) => x.s && x.s.status !== "batal" && x.s.tanggal >= addDays(today, -14) && x.s.tanggal <= addDays(today, 14))
    .sort((x, y) => x.s.mulai_at.localeCompare(y.s.mulai_at));
  const peer = !self && !manager && isHostOrOp(u);
  if (!self && !manager && !(peer && shared.length)) return <Alert tone="red">Detail orang ini hanya bisa dibuka pengelola atau rekan yang bertugas bersama.</Alert>;

  const p = profiles.find((x) => x.user_id === id);
  const roles = L.rolesOf(id).map((r) => ROLE_NAMES[r as keyof typeof ROLE_NAMES] ?? r);
  const contract = contracts.filter((c) => c.user_id === id && !c.deleted_at).sort((a, b) => (b.mulai || "").localeCompare(a.mulai || ""))[0];
  // Spesifikasi P2: tanggal kontrak hanya untuk orang itu sendiri, Koordinator, dan Admin/HR.
  // Dibatasi di server: data kontrak tidak dirender (tidak terkirim) untuk peran lain.
  const showContract = (self || hasRole(u, "super_admin", "manager", "koordinator", "hr")) && contract && p?.status_kerja !== "freelance";
  const sisaHari = contract?.selesai ? Math.round((new Date(contract.selesai + "T00:00:00Z").getTime() - new Date(today + "T00:00:00Z").getTime()) / 86_400_000) : null;
  const tier = p?.jenis === "host" && p?.status_kerja === "freelance" ? tierAt(tiers, id, today) : "";
  const [statusLabel, statusTone] = STATUS_AKUN[person.status] ?? [person.status, "gray"];
  const rek = sensitive && p?.no_rekening ? decrypt(p.no_rekening) : "";
  const fullUser = hasRole(u, "super_admin", "hr") ? await find("users", id) : null;

  return (
    <div className="mx-auto max-w-lg space-y-4">
      <PageHeader title="Detail orang" />
      <Card>
        <div className="flex items-center gap-4">
          <Avatar nama={person.nama_lengkap} size="lg" seed={id} foto={p?.foto_profil || undefined} />
          <div className="min-w-0">
            <div className="text-lg font-bold">{person.nama_lengkap}</div>
            {person.nama_panggilan && <div className="text-sm text-slate-500">Panggilan: {person.nama_panggilan}</div>}
            <div className="mt-1 flex flex-wrap gap-1">
              <Badge tone={statusTone}>{statusLabel}</Badge>
              {p?.status_kerja && <Badge tone="blue">{p.status_kerja === "inhouse" ? "In-house" : "Freelance"}</Badge>}
              {manager && tier && <Badge tone="violet">Tier {tier}</Badge>}
            </div>
          </div>
        </div>
        <dl className="mt-4 grid grid-cols-[110px_1fr] gap-x-3 gap-y-2 text-sm">
          <dt className="text-slate-500">Peran</dt><dd>{roles.join(", ") || "-"}</dd>
          <dt className="text-slate-500">Brand</dt><dd>{brands.map((b) => L.brandName(b)).join(", ") || "-"}</dd>
          {showContract && (
            <>
              <dt className="text-slate-500">Masa kontrak</dt>
              <dd>
                {fmtDate(contract.mulai)} – {contract.selesai ? fmtDate(contract.selesai) : "tanpa batas"}
                {sisaHari !== null && sisaHari < 0 && <Badge tone="red">Sudah berakhir</Badge>}
                {sisaHari !== null && sisaHari >= 0 && sisaHari <= 30 && <> <Badge tone="amber">Berakhir {sisaHari} hari lagi</Badge></>}
              </dd>
            </>
          )}
          {(self || manager) && <><dt className="text-slate-500">WhatsApp</dt><dd>{person.no_wa || "-"}</dd></>}
          {sensitive && (
            <>
              <dt className="text-slate-500">Tanggal lahir</dt><dd>{p?.tanggal_lahir ? fmtDate(p.tanggal_lahir) : "-"}</dd>
              <dt className="text-slate-500">Kontak darurat</dt><dd>{p?.kontak_darurat || "-"}</dd>
              <dt className="text-slate-500">Rekening</dt><dd>{p?.bank ? `${p.bank} · ${rek ? "••••" + rek.slice(-4) : "-"} · ${p.nama_rekening}` : "-"}</dd>
            </>
          )}
        </dl>
        {fullUser && <Link prefetch={false} href={`/master/users/${id}`} className="mt-3 inline-block text-sm text-link hover:underline">Buka data akun lengkap →</Link>}
      </Card>
      {shared.length > 0 && !self && (
        <Card title="Bertugas bersama Anda">
          <ul className="divide-y divide-slate-100">
            {shared.map(({ a, s }) => (
              <li key={a.id} className="flex items-center justify-between gap-2 py-2 text-sm">
                <span>
                  <span className="block font-medium">{fmtDate(s.tanggal)} · {fmtRange(s.mulai_at, s.selesai_at)}</span>
                  <span className="flex items-center gap-1 text-xs text-slate-500">{L.brandName(s.brand_id)} <PlatformTag nama={L.platformName(s.platform_id)} kode={L.platform.get(s.platform_id)?.kode} /> · {a.peran.toUpperCase()}</span>
                </span>
                <StatusBadge status={a.status} />
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}
