import { requireUser } from "@/lib/auth";
import { find } from "@/lib/db";
import { normalizeTheme } from "@/lib/theme";
import { LinkBtn, PageHeader } from "@/components/ui";
import { ThemePicker } from "./picker";

export const dynamic = "force-dynamic";

export default async function TampilanPage() {
  const u = await requireUser();
  const row = await find("users", u.id);
  return (
    <div className="mx-auto max-w-md">
      <PageHeader title="Tampilan" desc="Pilih tema aplikasi. Warna status (Live, kosong, lengkap) tetap sama di semua tema, dan tema tidak memengaruhi PDF, Excel, maupun cetak." actions={<LinkBtn href="/saya/profil">← Profil</LinkBtn>} />
      <ThemePicker current={normalizeTheme(row?.tema)} />
    </div>
  );
}
