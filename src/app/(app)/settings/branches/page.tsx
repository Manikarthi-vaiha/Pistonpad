import type { Metadata } from "next";
import { Building2 } from "lucide-react";
import { Badge, Card, CardHeader, Empty, PageHeader, Table, td, th } from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { BranchForm, BranchLogoForm } from "./BranchForm";
import { setBranchActive, assignUserToBranch, removeUserFromBranch } from "./actions";

export const metadata: Metadata = { title: "Branches" };

export default async function BranchesPage() {
  await requireUser("owner");

  const [branches, users] = await Promise.all([
    sql<{ id: number; name: string; address: string; phone: string; email: string; invoice_prefix: string | null; has_logo: boolean; active: boolean }[]>`
      select id, name, address, phone, email, invoice_prefix, logo is not null as has_logo, active from branches order by id`,
    sql<{ id: number; name: string; role: string; branches: number[] }[]>`
      select u.id, u.name, u.role,
             coalesce(array_agg(ub.branch_id) filter (where ub.branch_id is not null), '{}') as branches
      from users u
      left join user_branches ub on ub.user_id = u.id
      where u.active
      group by u.id, u.name, u.role
      order by u.role, u.name`,
  ]);

  const staffUsers = users.filter((u) => u.role === "staff");

  return (
    <>
      <PageHeader title="Branches" sub="Manage physical shop locations and staff assignments" />

      {/* Branch list with per-branch settings */}
      <div className="flex flex-col gap-6">
        {branches.map((b) => (
          <Card key={b.id}>
            <CardHeader
              title={b.name}
              sub={b.address || undefined}
              action={
                <div className="flex items-center gap-3">
                  <Badge tone={b.active ? "good" : "neutral"}>{b.active ? "Active" : "Inactive"}</Badge>
                  <form action={async () => { "use server"; await setBranchActive(b.id, !b.active); }}>
                    <button type="submit" className="text-xs font-medium text-primary hover:underline">
                      {b.active ? "Deactivate" : "Activate"}
                    </button>
                  </form>
                </div>
              }
            />
            <div className="grid gap-6 px-5 pb-5 sm:grid-cols-2">
              <div>
                <p className="mb-3 text-[11.5px] font-semibold tracking-wider text-ink-3 uppercase">Branch details</p>
                <BranchForm id={b.id} defaults={{ name: b.name, address: b.address, phone: b.phone, email: b.email, invoice_prefix: b.invoice_prefix ?? "" }} />
              </div>
              <div>
                <p className="mb-3 text-[11.5px] font-semibold tracking-wider text-ink-3 uppercase">Branch logo</p>
                {b.has_logo && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={`/api/shop-logo?branch=${b.id}`} alt="" className="mb-3 h-16 w-16 rounded-full object-cover" />
                )}
                <BranchLogoForm branchId={b.id} hasLogo={b.has_logo} />
              </div>
            </div>
          </Card>
        ))}

        {/* Add new branch */}
        <Card>
          <CardHeader title="Add branch" />
          <div className="p-5">
            <BranchForm />
          </div>
        </Card>
      </div>

      {/* Staff assignment */}
      {staffUsers.length > 0 && (
        <Card className="mt-6">
          <CardHeader title="Staff branch assignments" sub="Assign staff members to branches. Staff see only their assigned branch." />
          <Table>
            <thead>
              <tr>
                <th className={th}>Staff member</th>
                {branches.filter((b) => b.active).map((b) => (
                  <th key={b.id} className={th}>{b.name}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {staffUsers.map((u) => (
                <tr key={u.id} className="hover:bg-surface-2">
                  <td className={`${td} font-medium`}>{u.name}</td>
                  {branches.filter((b) => b.active).map((b) => {
                    const assigned = u.branches.includes(b.id);
                    return (
                      <td key={b.id} className={td}>
                        <form action={async () => {
                          "use server";
                          if (assigned) await removeUserFromBranch(u.id, b.id);
                          else await assignUserToBranch(u.id, b.id);
                        }}>
                          <button type="submit"
                            className={`text-xs font-semibold px-2 py-1 rounded ${assigned ? "bg-good/10 text-good hover:bg-good/20" : "bg-surface-2 text-ink-3 hover:bg-surface-3"}`}>
                            {assigned ? "Assigned" : "Assign"}
                          </button>
                        </form>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </Table>
        </Card>
      )}

      {!branches.length && (
        <Card className="mt-6">
          <Empty icon={<Building2 className="h-8 w-8" />} title="No branches yet">
            Add your first branch above.
          </Empty>
        </Card>
      )}
    </>
  );
}
