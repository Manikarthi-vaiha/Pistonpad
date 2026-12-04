import type { Metadata } from "next";
import { Landmark } from "lucide-react";
import { Empty, PageHeader } from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { getCashFloats, getFloatPayments } from "@/lib/cash-floats";
import { listFinanciers } from "@/lib/financiers";
import { rupees } from "@/lib/format";
import { CreateFloatForm, FloatCard } from "./FloatClient";

export const metadata: Metadata = { title: "Cash floats" };

export default async function FloatsPage() {
  const user = await requireUser("owner");
  const branchId = user.branchId ?? 1;

  const [floats, financiers] = await Promise.all([
    getCashFloats(branchId),
    listFinanciers(),
  ]);

  const openFloats = floats.filter((f) => f.status === "open");
  const closedFloats = floats.filter((f) => f.status === "closed");

  const totalOpen = openFloats.reduce((s, f) => s + f.balance, 0);

  // Load payments for each float
  const paymentMap = Object.fromEntries(
    await Promise.all(floats.map(async (f) => [f.id, await getFloatPayments(f.id)]))
  );

  return (
    <>
      <PageHeader
        title="Cash floats"
        sub={openFloats.length > 0 ? `${openFloats.length} open · ${rupees(totalOpen)} outstanding` : "No open floats"}
      />

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,1fr)_380px]">
        <div className="flex flex-col gap-5">
          {openFloats.length > 0 && (
            <section className="flex flex-col gap-3">
              <h2 className="text-sm font-semibold text-ink-2 uppercase tracking-wider">Open floats</h2>
              {openFloats.map((f) => (
                <FloatCard key={f.id} float={f} payments={paymentMap[f.id] ?? []} />
              ))}
            </section>
          )}

          {closedFloats.length > 0 && (
            <section className="flex flex-col gap-3">
              <h2 className="text-sm font-semibold text-ink-2 uppercase tracking-wider">Closed floats</h2>
              {closedFloats.map((f) => (
                <FloatCard key={f.id} float={f} payments={paymentMap[f.id] ?? []} />
              ))}
            </section>
          )}

          {floats.length === 0 && (
            <Empty icon={<Landmark className="h-8 w-8" />} title="No floats yet">
              Create your first float using the form on the right.
            </Empty>
          )}
        </div>

        <CreateFloatForm financiers={financiers} />
      </div>
    </>
  );
}
