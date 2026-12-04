import { AppShell } from "@/components/AppShell";
import { requireUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { getShop } from "@/lib/shop";

export default async function AppLayout({ children }: LayoutProps<"/">) {
  const user = await requireUser();
  const shop = await getShop(user.branchId);
  const branches = user.role === "owner"
    ? await sql<{ id: number; name: string }[]>`select id, name from branches where active order by id`
    : [];
  return (
    <AppShell user={user} shopName={shop.shop_name} logoUrl={shop.logo_url} branches={branches}>
      {children}
    </AppShell>
  );
}
