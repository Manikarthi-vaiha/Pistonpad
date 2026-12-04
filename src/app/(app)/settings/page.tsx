import type { Metadata } from "next";
import { Card, CardHeader, PageHeader } from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { getCatalog } from "@/lib/products";
import { getShop } from "@/lib/shop";
import { CatalogSettings, PasswordForm, ShopForm, UsersSettings } from "./SettingsForms";

export const metadata: Metadata = { title: "Settings" };

export default async function SettingsPage() {
  const me = await requireUser("owner");
  const [shop, catalog, allModels, users, branches] = await Promise.all([
    getShop(),
    getCatalog(),
    sql<{ id: number; brand_id: number; name: string; active: boolean; parts: number }[]>`
      select m.id, m.brand_id, m.name, m.active, coalesce(c.n, 0)::int as parts
      from bike_models m
      left join (select model_id, count(*) as n from product_models group by model_id) c on c.model_id = m.id
      order by m.brand_id, m.name`,
    sql<{ id: number; name: string; username: string; role: string; active: boolean; branch_name: string | null }[]>`
      select u.id, u.name, u.username::text, u.role, u.active,
             b.name as branch_name
      from users u
      left join user_branches ub on ub.user_id = u.id
      left join branches b on b.id = ub.branch_id
      order by u.id`,
    sql<{ id: number; name: string }[]>`select id, name from branches where active order by id`,
  ]);
  return (
    <>
      <PageHeader title="Settings" />
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
        <Card><CardHeader title="Shop details" sub="Printed at the top of every invoice" /><ShopForm shop={shop} /></Card>
        <div className="flex flex-col gap-5">
          <Card><CardHeader title="Staff logins" sub="Staff can bill and manage stock. Only owners see costs, profit, reports and settings." /><UsersSettings users={users} me={me.uid} branches={branches} /></Card>
          <Card><CardHeader title="Change my password" /><PasswordForm /></Card>
        </div>
      </div>
      <Card className="mt-5">
        <CardHeader title="Brands, bike models and categories" sub="Models appear when you add a part and in the bike filter at billing" />
        <CatalogSettings brands={catalog.brands} models={allModels} categories={catalog.categories} />
      </Card>
      <Card className="mt-5">
        <CardHeader title="Data backup" sub="Download a full backup of all your data. Keep it safe — it can be used to restore the database." />
        <div className="p-4">
          <a
            href="/api/db-backup"
            download
            className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-white hover:bg-primary/90"
          >
            Download backup (.sql)
          </a>
          <p className="mt-2 text-[12px] text-ink-3">Generates a full SQL dump of the database. File size depends on your data volume.</p>
        </div>
      </Card>
    </>
  );
}
