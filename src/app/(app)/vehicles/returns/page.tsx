import type { Metadata } from "next";
import Link from "next/link";
import { RotateCcw, Search } from "lucide-react";
import { DateRangePicker } from "@/components/DatePicker";
import { NumberPlate } from "@/components/NumberPlate";
import { Badge, Card, cx, Empty, Input, PageHeader, Table, td, th } from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { dateLabel, isoDate, rupees } from "@/lib/format";
import { searchReturnReceipts } from "@/lib/vehicle-returns";

export const metadata: Metadata = { title: "Bike returns" };

const STATUSES = [["", "All"], ["issued", "Issued"], ["cancelled", "Cancelled"]] as const;

export default async function VehicleReturnsPage({ searchParams }: PageProps<"/vehicles/returns">) {
  await requireUser();
  const sp = await searchParams;
  const one = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : "");
  const date = (k: string) => (/^\d{4}-\d{2}-\d{2}$/.test(one(k)) ? one(k) : "");
  const q = one("q").trim(), status = one("status"), from = date("from"), to = date("to");
  const r = await searchReturnReceipts({ q, status, from, to });
  const qs = (patch: Record<string, string>) => {
    const p = new URLSearchParams({ ...(q && { q }), ...(status && { status }), ...(from && { from }), ...(to && { to }), ...patch });
    for (const [k, v] of [...p]) if (!v) p.delete(k);
    return `/vehicles/returns?${p}`;
  };
  const filtered = Boolean(q || status || from || to);

  return (
    <>
      <PageHeader title="Bike returns" sub="All return receipts issued when customers bring back a sold bike." />

      <Card className="mb-5">
        <form action="/vehicles/returns" className="flex flex-col gap-3 p-4 lg:flex-row lg:items-center">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-ink-3" />
            <Input name="q" defaultValue={q} autoFocus placeholder="Name, phone, receipt no. (BR/…) or vehicle no." className="pl-9" aria-label="Search returns" />
          </div>
          {status ? <input type="hidden" name="status" value={status} /> : null}
          <DateRangePicker from={from} to={to} max={isoDate()} allowAll autoSubmit className="w-full lg:w-72" />
        </form>
        <div className="flex flex-wrap items-center gap-2 border-t border-line px-4 py-3">
          {STATUSES.map(([k, label]) => (
            <Link key={label} href={qs({ status: k })} aria-current={status === k ? "true" : undefined}
              className={cx("rounded-lg px-3 py-1.5 text-[13px] font-semibold", status === k ? "bg-primary text-primary-ink" : "text-ink-2 hover:bg-surface-2")}>{label}</Link>
          ))}
          {filtered ? <Link href="/vehicles/returns" className="ml-auto text-[13px] font-semibold text-primary hover:underline">Clear</Link> : null}
        </div>
      </Card>

      <Card>
        {r.rows.length ? (
          <>
            <p className="border-b border-line px-5 py-3 text-sm text-ink-2">
              {r.rows.length} return{r.rows.length === 1 ? "" : "s"}
              {!filtered && (
                <> · total refunded{" "}
                  <b className="text-ink">{rupees(r.rows.filter(x => x.status === "issued").reduce((s, x) => s + x.net_refund, 0))}</b>
                </>
              )}
            </p>
            <Table>
              <thead>
                <tr>
                  <th className={th}>Receipt</th>
                  <th className={th}>Customer</th>
                  <th className={th}>Bike</th>
                  <th className={th}>Original invoice</th>
                  <th className={`${th} text-right`}>Return value</th>
                  <th className={`${th} text-right`}>Net refund</th>
                </tr>
              </thead>
              <tbody>
                {r.rows.map((row) => (
                  <tr key={row.id} className="hover:bg-surface-2">
                    <td className={td}>
                      <p className="font-mono text-[13px] font-semibold text-ink">{row.doc_no}</p>
                      <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-ink-3">
                        {row.status === "cancelled"
                          ? <Badge tone="bad">Cancelled</Badge>
                          : <Badge tone="warn">Returned</Badge>}
                        {row.refund_mode ? <span>{row.refund_mode}</span> : null}
                        {dateLabel(row.doc_date)}
                      </p>
                    </td>
                    <td className={td}>
                      <p className="max-w-[200px] truncate font-medium">{row.party_name}</p>
                      {row.party_phone ? <p className="text-xs text-ink-3">{row.party_phone}</p> : null}
                    </td>
                    <td className={td}>
                      <Link href={`/vehicles/${row.vehicle_id}`} className="flex flex-col gap-1">
                        <NumberPlate reg={row.reg_no} size="sm" className="self-start" />
                        <span className="max-w-[180px] truncate text-xs text-ink-3">{row.bike_name}</span>
                      </Link>
                    </td>
                    <td className={td}>
                      <Link href={`/vehicles/${row.vehicle_id}/documents/${row.original_invoice_id}?from=list`}
                        className="font-mono text-[13px] font-semibold text-primary hover:underline">
                        {row.original_doc_no}
                      </Link>
                    </td>
                    <td className={cx(td, "text-right tabular-nums", row.status === "cancelled" && "text-ink-3 line-through")}>
                      {rupees(row.return_value)}
                    </td>
                    <td className={cx(td, "text-right font-semibold tabular-nums", row.status === "cancelled" && "text-ink-3 line-through")}>
                      {rupees(row.net_refund)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </Table>
            {r.more ? <p className="px-5 py-3 text-sm text-ink-3">Showing the newest 200. Search a name or pick dates to narrow down.</p> : null}
          </>
        ) : (
          <Empty icon={<RotateCcw className="h-8 w-8" />} title={filtered ? "No returns match" : "No returns yet"}>
            {filtered ? "Try part of the name, phone or vehicle number." : "Return receipts appear here when a customer brings back a sold bike."}
          </Empty>
        )}
      </Card>
    </>
  );
}
