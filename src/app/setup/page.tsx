import { redirect } from "next/navigation";
import { needsSetup } from "@/lib/bootstrap";
import { driverKind } from "@/lib/db/driver";
import { SetupForm } from "./form";

export const dynamic = "force-dynamic";

export default async function SetupPage() {
  let error = "";
  let setup = true;
  try {
    setup = await needsSetup();
  } catch (e) {
    error = e instanceof Error ? e.message : String(e);
  }
  if (!setup && !error) redirect("/login");
  return (
    <div className="grid min-h-screen place-items-center px-4">
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
        <h1 className="text-lg font-semibold">Setup awal</h1>
        {driverKind() === "local" && process.env.VERCEL && (
          <div className="mt-3 rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">
            Env Google belum terbaca di deployment ini (GOOGLE_SHEET_ID kosong). Di Vercel: Settings → Environment Variables, pastikan
            semua variabel dicentang untuk <b>Production</b> dan <b>Preview</b>, lalu Redeploy.
          </div>
        )}
        <p className="mt-1 text-sm text-slate-500">
          Database: <b>{driverKind() === "sheets" ? "Google Sheets" : "lokal (file JSON, untuk uji coba)"}</b>. Langkah ini membuat semua tab tabel di spreadsheet dan akun Super Admin pertama. Setelah itu semua data master diisi dari menu Data Master.
        </p>
        {error && (
          <div className="mt-3 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
            Spreadsheet belum siap atau belum bisa dibaca: {error}. Tekan tombol di bawah untuk membuat tab tabel.
          </div>
        )}
        <SetupForm />
      </div>
    </div>
  );
}
