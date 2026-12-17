import { redirect } from "next/navigation";
import { currentUser } from "@/lib/auth";
import { needsSetup } from "@/lib/bootstrap";
import { LoginForm } from "./form";

export const dynamic = "force-dynamic";

export default async function LoginPage() {
  let setup = false;
  try {
    setup = await needsSetup();
  } catch {
    setup = true;
  }
  if (setup) redirect("/setup");
  if (await currentUser()) redirect("/");
  return (
    <div className="grid min-h-screen place-items-center px-4">
      <div className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
        <div className="mb-5 flex items-center gap-2">
          <span className="grid h-9 w-9 place-items-center rounded-lg bg-indigo-600 text-sm font-bold text-white">HL</span>
          <div>
            <div className="font-semibold">Host Live</div>
            <div className="text-xs text-slate-500">Sistem Host Live Terintegrasi</div>
          </div>
        </div>
        <LoginForm />
      </div>
    </div>
  );
}
