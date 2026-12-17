import { requireUser } from "@/lib/auth";
import { PageHeader } from "@/components/ui";

export default async function Home() {
  const u = await requireUser();
  return <PageHeader title={`Halo, ${u.nama}`} desc="Beranda" />;
}
