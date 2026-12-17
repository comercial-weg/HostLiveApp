import { all } from "@/lib/db";
import { fmtDateTime } from "@/lib/time";

export const dynamic = "force-dynamic";

const JENIS: Record<string, string> = {
  form_pembayaran: "Form Pengajuan Pembayaran",
  internal_memo: "Internal Memo",
  slip: "Slip Fee",
  rekap_lembur: "Rekap Lembur In-house",
  form_transport: "Form Transport Kampanye",
  berita_acara_penyesuaian: "Berita Acara Penyesuaian",
  session_proof: "Session Proof",
};

/** Halaman publik cek keaslian dokumen dari kode QR. Tidak menampilkan data sensitif. */
export default async function Verifikasi({ params }: { params: Promise<{ kode: string }> }) {
  const { kode } = await params;
  const doc = (await all("generated_documents")).find((d) => d.kode_verifikasi === kode.toUpperCase());
  return (
    <div className="grid min-h-screen place-items-center px-4">
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
        <h1 className="text-lg font-semibold">Verifikasi dokumen</h1>
        {doc ? (
          <div className="mt-4 space-y-2 text-sm">
            <div className="rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-emerald-900">Dokumen asli, diterbitkan oleh sistem.</div>
            <div><span className="text-slate-500">Jenis:</span> <b>{JENIS[doc.jenis] ?? doc.jenis}</b></div>
            <div><span className="text-slate-500">Nomor:</span> <b>{doc.nomor}</b></div>
            <div><span className="text-slate-500">Dibuat:</span> {fmtDateTime(doc.dibuat_at)}</div>
            <div><span className="text-slate-500">Kode:</span> {doc.kode_verifikasi}</div>
          </div>
        ) : (
          <div className="mt-4 rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-900">Kode {kode} tidak ditemukan. Dokumen mungkin bukan buatan sistem.</div>
        )}
      </div>
    </div>
  );
}
