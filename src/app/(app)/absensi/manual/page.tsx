import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { all } from "@/lib/db";
import { loadLookups, scopeByBrand, sessionLabel } from "@/lib/domain/common";
import { isActiveAssignment } from "@/lib/domain/schedule";
import { addDays, todayWib } from "@/lib/time";
import { Alert, Card, Field, PageHeader, btn, input } from "@/components/ui";
import { Form, Submit } from "@/components/form";
import { manualAction } from "../actions";

export const dynamic = "force-dynamic";

export default async function AbsenManualPage({ searchParams }: { searchParams: Promise<{ assignment?: string }> }) {
  const u = await requireUser("absensi", "V");
  const sp = await searchParams;
  const [L, sessions, assignments] = await Promise.all([loadLookups(), all("live_sessions"), all("session_assignments")]);
  const today = todayWib();
  const recent = scopeByBrand(u, sessions).filter((s) => s.status !== "batal" && s.tanggal >= addDays(today, -7) && s.tanggal <= today);
  const sMap = new Map(recent.map((s) => [s.id, s]));
  const options = assignments
    .filter((a) => isActiveAssignment(a) && sMap.has(a.session_id))
    .map((a) => ({ a, s: sMap.get(a.session_id)! }))
    .sort((x, y) => y.s.mulai_at.localeCompare(x.s.mulai_at));
  return (
    <div className="mx-auto max-w-xl">
      <PageHeader title="Absen manual" desc="Untuk HP rusak, kamera atau GPS gagal, atau sinyal hilang." actions={<Link prefetch={false} className={btn.secondary} href="/absensi">← Absensi</Link>} />
      <Alert>Absen manual wajib diisi alasan dan bukti pengganti (foto dari HP OP atau screenshot live), ditandai &quot;manual&quot; di laporan, dan tercatat di jejak audit. Frekuensinya dipantau per orang dan per Koordinator.</Alert>
      <Card className="mt-4">
        <Form action={manualAction} className="space-y-3">
          <Field label="Penugasan (7 hari terakhir)">
            <select name="assignment_id" className={input} defaultValue={sp.assignment ?? ""} required>
              <option value="" disabled>— Pilih —</option>
              {options.map(({ a, s }) => <option key={a.id} value={a.id}>{L.userName(a.user_id)} ({a.peran.toUpperCase()}) · {sessionLabel(s, L)}</option>)}
            </select>
          </Field>
          <div className="grid grid-cols-2 gap-2">
            <Field label="Jenis">
              <select name="jenis" className={input}><option value="masuk">Masuk</option><option value="pulang">Pulang</option></select>
            </Field>
            <Field label="Jam (WIB)"><input type="time" name="jam" className={input} required /></Field>
          </div>
          <Field label="Alasan"><textarea name="alasan" className={input} rows={2} required /></Field>
          <Field label="Bukti pengganti"><input type="file" name="bukti" accept="image/*,application/pdf" required className="text-sm" /></Field>
          <Submit>Simpan absen manual</Submit>
        </Form>
      </Card>
    </div>
  );
}
