import Link from "next/link";
import { AlertTriangle, ArrowRight, Bike, Boxes, IndianRupee, ReceiptIndianRupee, Wallet } from "lucide-react";
import { AreaChart } from "@/components/charts";
import { Badge, Card, CardHeader, Empty, InvoiceStatus, LinkButton, Notice, PageHeader, StockBadge, Table, td, th } from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { sql } from "@/lib/db";
import { count, dateLabel, isoDate, rupees, rupeesShort, timeLabel } from "@/lib/format";
import { estimatedProductCount } from "@/lib/products";
import { collectionsReport, combinedReport } from "@/lib/reports";
import { vehicleSummary } from "@/lib/vehicles";

export default async function Dashboard({ searchParams }: PageProps<"/">) {
  const user = await requireUser();
  const { denied } = await searchParams;
  const owner = user.role === "owner";
  const now = new Date();
  const today = isoDate(now);
  const monthStart = isoDate(new Date(now.getFullYear(), now.getMonth(), 1));
  const from30 = isoDate(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 29));

  const bf = user.branchId != null ? sql`and branch_id = ${user.branchId}` : sql``;
  const bfWhere = user.branchId != null ? sql`where branch_id = ${user.branchId}` : sql``;

  const [[kpi], series, recent, low, [lowCount], top, parts, collected, bikes, [bikeAlerts], month] = await Promise.all([
    sql<{ today: number; today_n: number; month: number; month_n: number; month_profit: number; dues: number; due_n: number; month_expenses: number }[]>`
      select
        coalesce(sum(total) filter (where invoice_date = ${today}), 0) as today,
        count(*) filter (where invoice_date = ${today})::int as today_n,
        coalesce(sum(total) filter (where invoice_date >= ${monthStart}), 0) as month,
        count(*) filter (where invoice_date >= ${monthStart})::int as month_n,
        coalesce(sum(taxable - cost_total) filter (where invoice_date >= ${monthStart}), 0) as month_profit,
        (select coalesce(sum(total - amount_paid), 0) from invoices where status in ('due','partial') ${bf}) as dues,
        (select count(*)::int from invoices where status in ('due','partial') ${bf}) as due_n,
        (select coalesce(sum(amount), 0) from expenses where expense_date >= ${monthStart} and business = 'parts' ${bf}) as month_expenses
      from invoices where invoice_date >= least(${monthStart}::date, ${today}::date) and status <> 'cancelled' ${bf}`,
    sql<{ date: string; value: number }[]>`
      select to_char(d, 'YYYY-MM-DD') as date, coalesce(sum(i.total), 0) as value
      from generate_series(${from30}::date, ${today}::date, '1 day') d
      left join invoices i on i.invoice_date = d::date and i.status <> 'cancelled' ${bf}
      group by d order by d`,
    sql<{ id: number; invoice_no: string; customer_name: string; total: number; status: string; created_at: Date; payment_mode: string }[]>`
      select id, invoice_no, customer_name, total, status, created_at, payment_mode
      from invoices ${bfWhere} order by invoice_date desc, id desc limit 7`,
    sql<{ id: number; sku: string; name: string; stock: number; reorder_level: number }[]>`
      select id, sku, name, stock, reorder_level from products
      where active and stock <= reorder_level ${bf} order by stock, id limit 7`,
    sql<{ n: number }[]>`select count(*)::int as n from (select 1 from products where active and stock <= reorder_level ${bf} limit 10001) x`,
    sql<{ product_id: number; name: string; sku: string; qty: number; amount: number }[]>`
      select it.product_id, min(it.name) as name, min(it.sku) as sku, sum(it.qty)::int as qty, sum(it.taxable) as amount
      from invoice_items it join invoices i on i.id = it.invoice_id
      where i.invoice_date >= ${monthStart} and i.status <> 'cancelled' ${bf}
      group by it.product_id order by amount desc limit 6`,
    estimatedProductCount(user.branchId),
    collectionsReport(today, today, user.branchId),
    vehicleSummary(user.branchId),
    sql<{ loans: number; fines: number }[]>`
      select count(*) filter (where loan_status in ('active', 'closed'))::int as loans,
             (select count(distinct vehicle_id)::int from vehicle_fines f join vehicles x on x.id = f.vehicle_id where f.status = 'pending' and x.status <> 'sold' ${bf}) as fines
      from vehicles where status <> 'sold' ${bf}`,
    owner ? combinedReport(monthStart, today, user.branchId) : null,
  ]);
  const todayMethods = collected.methods.filter((m) => m.received || m.expenses || m.mode === "Cash" || m.mode === "UPI");
  const cashNet = collected.methods.find((m) => m.mode === "Cash")?.net ?? 0;

  const greeting = now.getHours() < 12 ? "Good morning" : now.getHours() < 17 ? "Good afternoon" : "Good evening";
  const monthName = now.toLocaleDateString("en-IN", { month: "long" });

  return (
    <>
      <PageHeader
        title={`${greeting}, ${user.name.split(" ")[0]}`}
        sub={now.toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long", year: "numeric" })}
        actions={
          <>
            <LinkButton href="/vehicles/new" size="lg"><Bike className="h-5 w-5" /> Add bike</LinkButton>
            <LinkButton href="/billing" variant="primary" size="lg">
              <ReceiptIndianRupee className="h-5 w-5" /> New bill
            </LinkButton>
          </>
        }
      />
      {denied ? <div className="mb-6"><Notice tone="warn">That page is only for the shop owner.</Notice></div> : null}

      {month ? (
        <Card className="mb-5">
          <div className="grid grid-cols-2 divide-line sm:grid-cols-4 sm:divide-x">
            {[
              ["Spare parts profit", month.parts.net, "/reports/parts?range=month"],
              ["Used bikes profit", month.bikes.net, "/reports/vehicles?range=month"],
              ["Shared costs", -month.shared.expenseTotal, "/expenses?business=shared"],
              [`${monthName} net profit`, month.net, "/reports?range=month"],
            ].map(([label, value, href], i) => (
              <Link key={String(label)} href={String(href)} className="px-5 py-4 hover:bg-surface-2">
                <p className="text-[12.5px] text-ink-2">{label}</p>
                <p className={`num mt-1 text-xl font-bold tracking-tight ${Number(value) < 0 ? "text-bad" : i === 3 ? "text-good" : ""}`}>{rupees(Number(value))}</p>
              </Link>
            ))}
          </div>
        </Card>
      ) : null}

      <Card>
        <div className="flex flex-wrap items-center gap-x-8 gap-y-4 px-5 py-4">
          <div>
            <p className="text-[13px] font-medium text-ink-2">Received today <span className="font-normal text-ink-3">· parts and bikes</span></p>
            <p className="num text-2xl font-bold tracking-tight">{rupees(collected.total)}</p>
          </div>
          {todayMethods.map((m) => (
            <div key={m.mode} className="min-w-[90px]">
              <p className="text-[12.5px] text-ink-3">{m.mode}</p>
              <p className="num text-lg font-semibold">{rupees(m.received)}</p>
            </div>
          ))}
          <div className="ml-auto rounded-lg bg-surface-2 px-4 py-2.5">
            <p className="text-[12.5px] text-ink-3">Cash in hand today <span className="text-ink-3">(cash received − cash expenses)</span></p>
            <p className={`num text-lg font-bold ${cashNet < 0 ? "text-bad" : ""}`}>{rupees(cashNet)}</p>
          </div>
          {owner ? <Link href="/collections" className="flex items-center gap-1 text-sm font-semibold text-primary hover:underline">Details <ArrowRight className="h-4 w-4" /></Link> : null}
        </div>
      </Card>

      <ModuleHeading dot="bg-primary" title="Spare parts" href="/products" />
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Kpi icon={IndianRupee} label="Today's sales" value={rupees(kpi.today)} sub={`${kpi.today_n} bill${kpi.today_n === 1 ? "" : "s"}`} accent />
        <Kpi icon={ReceiptIndianRupee} label={`${monthName} sales`} value={rupeesShort(kpi.month)}
          sub={owner ? `${count(kpi.month_n)} bills · parts profit ${rupeesShort(kpi.month_profit - kpi.month_expenses)}` : `${count(kpi.month_n)} bills`}
          href={owner ? "/reports/parts?range=month" : undefined} />
        <Kpi icon={Wallet} label="Credit to collect" value={rupeesShort(kpi.dues)} sub={`${kpi.due_n} unpaid bill${kpi.due_n === 1 ? "" : "s"}`} href="/invoices?status=unpaid" tone={kpi.dues > 0 ? "warn" : undefined} />
        <Kpi icon={Boxes} label="Parts in catalogue" value={count(parts)} sub={`${lowCount.n > 10000 ? "10,000+" : count(lowCount.n)} need reordering`} href="/products?stock=low" tone={lowCount.n > 0 ? "warn" : undefined} />
      </div>

      <ModuleHeading dot="bg-info" title="Used bikes" href="/vehicles" />
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Kpi icon={Bike} label="Bikes in stock" value={count(bikes.available)} sub={`${bikes.reserved} reserved · ${bikes.in_service} in service`} href="/vehicles" />
        <Kpi icon={IndianRupee} label="Money in bikes" value={rupeesShort(Number(bikes.invested))} sub={`Asking ${rupeesShort(Number(bikes.asking))} in total`} href="/vehicles" />
        <Kpi icon={ReceiptIndianRupee} label={`Bikes sold in ${monthName}`} value={count(bikes.sold_month)}
          sub={owner ? `Profit ${rupeesShort(Number(bikes.profit_month))} before bike expenses` : "This month"} href={owner ? "/reports/vehicles?range=month" : "/vehicles?status=sold"} />
        <Kpi icon={AlertTriangle} label="Need attention" value={count(bikes.docs_due + bikeAlerts.loans + bikeAlerts.fines)}
          sub={[`${bikes.docs_due} papers expiring`, `${bikeAlerts.loans} loans open`, `${bikeAlerts.fines} with fines`].join(" · ")}
          href="/vehicles" tone={bikes.docs_due + bikeAlerts.loans + bikeAlerts.fines ? "warn" : undefined} />
      </div>


      <div className="mt-4 grid grid-cols-1 gap-4 xl:grid-cols-[1.6fr_1fr]">
        <Card>
          <CardHeader title="Sales, last 30 days" sub={`${rupees(series.reduce((s, d) => s + d.value, 0))} in total`} />
          <div className="px-3 pt-3 pb-2">
            <AreaChart data={series} />
          </div>
        </Card>
        <Card>
          <CardHeader title={`Best sellers in ${monthName}`} sub="By sales value before GST" />
          {top.length ? (
            <ol className="divide-y divide-line">
              {top.map((t, i) => (
                <li key={t.product_id} className="flex items-center gap-3 px-5 py-3">
                  <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-primary-soft text-xs font-bold text-primary">{i + 1}</span>
                  <Link href={`/products/${t.product_id}`} className="min-w-0 flex-1 hover:underline">
                    <p className="truncate text-sm font-medium">{t.name}</p>
                    <p className="font-mono text-xs text-ink-3">{t.sku}</p>
                  </Link>
                  <div className="num text-right">
                    <p className="text-sm font-semibold">{rupees(t.amount)}</p>
                    <p className="text-xs text-ink-3">{count(t.qty)} sold</p>
                  </div>
                </li>
              ))}
            </ol>
          ) : (
            <Empty title="No sales yet this month" />
          )}
        </Card>
      </div>

      <div className="mt-4 grid grid-cols-1 gap-4 xl:grid-cols-2">
        <Card>
          <CardHeader title="Recent bills" action={<Link href="/invoices" className="flex items-center gap-1 text-sm font-semibold text-primary hover:underline">All invoices <ArrowRight className="h-4 w-4" /></Link>} />
          {recent.length ? (
            <Table>
              <tbody>
                {recent.map((r) => (
                  <tr key={r.id} className="hover:bg-surface-2">
                    <td className={td}>
                      <Link href={`/invoices/${r.id}`} className="font-mono text-[13px] font-medium text-primary hover:underline">{r.invoice_no}</Link>
                      <p className="text-xs text-ink-3">{dateLabel(r.created_at)} · {timeLabel(r.created_at)}</p>
                    </td>
                    <td className={td}><p className="max-w-[220px] truncate">{r.customer_name}</p></td>
                    <td className={td}><InvoiceStatus status={r.status} /></td>
                    <td className={`${td} text-right font-semibold`}>{rupees(r.total)}</td>
                  </tr>
                ))}
              </tbody>
            </Table>
          ) : (
            <Empty title="No bills yet">Press <b>F2</b> or click New bill to make your first sale.</Empty>
          )}
        </Card>
        <Card>
          <CardHeader
            title={<span className="flex items-center gap-2"><AlertTriangle className="h-4 w-4 text-warn" /> Reorder soon</span>}
            sub={`${lowCount.n > 10000 ? "10,000+" : count(lowCount.n)} parts at or below their reorder level`}
            action={<Link href="/products?stock=low" className="flex items-center gap-1 text-sm font-semibold text-primary hover:underline">See all <ArrowRight className="h-4 w-4" /></Link>}
          />
          {low.length ? (
            <Table>
              <thead>
                <tr><th className={th}>Part</th><th className={`${th} text-right`}>Reorder at</th><th className={th}>Stock</th></tr>
              </thead>
              <tbody>
                {low.map((p) => (
                  <tr key={p.id} className="hover:bg-surface-2">
                    <td className={td}>
                      <Link href={`/products/${p.id}`} className="hover:underline"><p className="max-w-[300px] truncate">{p.name}</p></Link>
                      <p className="font-mono text-xs text-ink-3">{p.sku}</p>
                    </td>
                    <td className={`${td} text-right text-ink-2`}>{p.reorder_level}</td>
                    <td className={td}><StockBadge stock={p.stock} reorder={p.reorder_level} /></td>
                  </tr>
                ))}
              </tbody>
            </Table>
          ) : (
            <Empty title="All parts are well stocked" />
          )}
        </Card>
      </div>
      <p className="mt-6 text-center text-xs text-ink-3">
        <Badge tone="neutral">Tip</Badge> Press <b>F2</b> anywhere to start a new bill.
      </p>
    </>
  );
}

function Kpi({ icon: Icon, label, value, sub, href, accent, tone }: { icon: React.ElementType; label: string; value: string; sub: string; href?: string; accent?: boolean; tone?: "warn" }) {
  const body = (
    <div className={`h-full rounded-xl border p-5 transition-colors ${accent ? "border-transparent bg-primary text-primary-ink" : "border-line bg-surface hover:border-line-2"}`}>
      <div className="flex items-center justify-between">
        <p className={`text-[13px] font-medium ${accent ? "opacity-85" : "text-ink-2"}`}>{label}</p>
        <span className={`grid h-8 w-8 place-items-center rounded-lg ${accent ? "bg-white/15" : tone === "warn" ? "bg-warn-soft text-warn" : "bg-primary-soft text-primary"}`}>
          <Icon className="h-4 w-4" />
        </span>
      </div>
      <p className="num mt-3 text-[28px] leading-none font-bold tracking-tight">{value}</p>
      <p className={`mt-2 text-[13px] ${accent ? "opacity-85" : tone === "warn" ? "text-warn" : "text-ink-3"}`}>{sub}</p>
    </div>
  );
  return href ? <Link href={href} className="block">{body}</Link> : body;
}

function ModuleHeading({ dot, title, href }: { dot: string; title: string; href: string }) {
  return (
    <div className="mt-6 mb-3 flex items-center justify-between">
      <h2 className="flex items-center gap-2 text-[15px] font-semibold"><span className={`h-2 w-2 rounded-full ${dot}`} aria-hidden /> {title}</h2>
      <Link href={href} className="flex items-center gap-1 text-sm font-semibold text-primary hover:underline">Open <ArrowRight className="h-4 w-4" /></Link>
    </div>
  );
}
