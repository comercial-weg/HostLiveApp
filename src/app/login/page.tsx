import { redirect } from "next/navigation";
import { currentUser } from "@/lib/auth";
import { needsSetup } from "@/lib/bootstrap";
import { LoginForm } from "./form";

export const dynamic = "force-dynamic";

export default async function LoginPage() {
  // Galat baca (kuota/jaringan) bukan berarti belum setup: tampilkan peringatan, jangan alihkan.
  let busy = "";
  let setup = false;
  try {
    setup = await needsSetup();
  } catch (e) {
    busy = e instanceof Error ? e.message : String(e);
  }
  if (setup) redirect("/setup");
  if (!busy && (await currentUser().catch(() => null))) redirect("/");
  return (
    <div className="grid min-h-screen place-items-center px-4">
      <div className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
        <div className="mb-5 flex items-center gap-2">
          <span className="grid h-9 w-9 place-items-center rounded-lg bg-primary text-sm font-bold text-on-primary">HL</span>
          <div>
            <div className="font-semibold">Host Live</div>
            <div className="text-xs text-slate-500">Sistem Host Live Terintegrasi</div>
          </div>
        </div>
        {busy && (
          <div className="mb-4 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
            Database sedang tidak bisa dibaca ({busy}). Tunggu beberapa detik lalu muat ulang halaman ini.
          </div>
        )}
        <LoginForm />
      </div>
    </div>
  );
}
