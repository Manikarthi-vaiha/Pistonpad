import "server-only";
import { sql } from "./db";
import { getFloatsOpenedOn, getFloatPaymentsOn, getOpenFloatsAsOf } from "./cash-floats";

export type DailyReportRow = {
  no: number;
  label: string;
  section: string;
  debit: number;
  credit: number;
};

export type OpenFloat = {
  id: number;
  given_by: string;
  amount: number;
  float_date: string;
  balance: number;
};

export type DailyReport = {
  date: string;
  opening: number;
  rows: DailyReportRow[];
  totalDebit: number;
  totalCredit: number;
  closing: number;
  openFloats: OpenFloat[];
};

export async function getDailyOpening(date: string, branchId: number): Promise<number> {
  const [row] = await sql<{ opening: number }[]>`
    select opening from daily_cash_balance where balance_date = ${date}::date and branch_id = ${branchId}`;
  return row ? Number(row.opening) : 0;
}

export async function saveDailyOpening(date: string, branchId: number, opening: number, userId: number) {
  await sql`
    insert into daily_cash_balance (balance_date, branch_id, opening, created_by, updated_at)
    values (${date}::date, ${branchId}, ${opening}, ${userId}, now())
    on conflict (balance_date, branch_id) do update set opening = excluded.opening, updated_at = now()`;
}

export async function getDailyReport(date: string, branchId: number): Promise<DailyReport> {
  const bf = sql`and branch_id = ${branchId}`;

  const [opening, spareParts, sameDayPayLater, creditCollections, bikeActivity, bikeFinanceDownPayments, bikeDueCollections, expenses, stockIn, floatsIn, floatsOut, openFloats, bikeReturns, bikePurchasePayments] = await Promise.all([
    getDailyOpening(date, branchId),

    // Spare parts: Cash payments received on invoices billed today (excludes Pay Later).
    // Uses the payments table so split-payment edits are reflected correctly.
    sql<{ mode: string; total: number }[]>`
      select p.mode, coalesce(sum(p.amount), 0) as total
      from payments p
      join invoices i on i.id = p.invoice_id
      where i.invoice_date = ${date}::date and i.status <> 'cancelled'
        and i.payment_mode <> 'Pay Later' and i.branch_id = ${branchId}
        and p.mode = 'Cash'
      group by p.mode order by total desc`,

    // Same-day Pay Later collections: Cash received today on Pay Later invoices created today
    sql<{ mode: string; total: number }[]>`
      select p.mode, coalesce(sum(p.amount), 0) as total
      from payments p
      join invoices i on i.id = p.invoice_id
      where p.paid_on::date = ${date}::date and i.invoice_date = ${date}::date
        and i.payment_mode = 'Pay Later' and i.branch_id = ${branchId}
        and p.mode = 'Cash'
      group by p.mode order by total desc`,

    // Credit collections: Cash payments received today on previously due invoices
    sql<{ total: number }[]>`
      select coalesce(sum(p.amount), 0) as total
      from payments p
      join invoices i on i.id = p.invoice_id
      where p.paid_on::date = ${date}::date and i.invoice_date < ${date}::date
        and i.branch_id = ${branchId} and p.mode = 'Cash'`,

    // Bike sales and purchases on this date — Cash portion only.
    // Uses vehicle_invoice_payments splits when present; falls back to
    // payment_mode + amount_paid_now/price for invoices without splits.
    sql<{ kind: string; mode: string; total: number }[]>`
      select kind, mode, sum(amount) as total
      from (
        select d.kind,
          case when vip.id is null then d.payment_mode else vip.mode end as mode,
          case when vip.id is null then coalesce(d.amount_paid_now, d.price) else vip.amount end as amount
        from vehicle_invoices d
        join vehicles v on v.id = d.vehicle_id
        left join vehicle_invoice_payments vip on vip.invoice_id = d.id
        where d.doc_date = ${date}::date and d.status = 'issued' and v.branch_id = ${branchId}
      ) sub
      where mode = 'Cash'
      group by kind, mode
      order by kind, total desc`,

    // Finance cash down payments received on bike sales today — Cash portion only.
    // When buyer_down_payment_splits is set, sum only the Cash splits; otherwise use the single mode column.
    sql<{ mode: string; total: number }[]>`
      select 'Cash' as mode, coalesce(sum(cash_amount), 0) as total
      from (
        select
          case
            when d.buyer_down_payment_splits is not null and jsonb_array_length(d.buyer_down_payment_splits) > 0
              then (select coalesce(sum((s->>'amount')::numeric), 0)
                    from jsonb_array_elements(d.buyer_down_payment_splits) s
                    where s->>'mode' = 'Cash')
            when coalesce(nullif(d.buyer_down_payment_mode, ''), 'Cash') = 'Cash'
              then d.buyer_down_payment::numeric
            else 0
          end as cash_amount
        from vehicle_invoices d
        join vehicles v on v.id = d.vehicle_id
        where d.doc_date = ${date}::date and d.status = 'issued' and d.kind = 'sale'
          and v.branch_id = ${branchId}
          and d.buyer_down_payment is not null and d.buyer_down_payment > 0
      ) sub
      where cash_amount > 0`,

    // Bike sale balances collected on this date — from vehicle_due_payments, Cash only
    sql<{ mode: string; total: number }[]>`
      select p.mode, coalesce(sum(p.amount), 0) as total
      from vehicle_due_payments p
      join vehicle_invoices d on d.id = p.invoice_id
      join vehicles v on v.id = d.vehicle_id
      where p.collected_on = ${date}::date and d.kind = 'sale'
        and d.status = 'issued' and v.branch_id = ${branchId}
        and p.mode = 'Cash'
      group by p.mode order by total desc`,

    // Expenses paid today
    sql<{ category: string; total: number }[]>`
      select category, coalesce(sum(amount), 0) as total
      from expenses
      where expense_date = ${date}::date ${bf}
      group by category order by total desc`,

    // Stock purchases today
    sql<{ supplier: string; total: number }[]>`
      select coalesce(nullif(trim(supplier_name), ''), 'Supplier') as supplier, coalesce(sum(total), 0) as total
      from purchases
      where purchase_date = ${date}::date ${bf}
      group by supplier_name order by total desc`,

    // Float received today (credits)
    getFloatsOpenedOn(date, branchId),

    // Float returned today (debits)
    getFloatPaymentsOn(date, branchId),

    // Floats still open as of this date (warning)
    getOpenFloatsAsOf(date, branchId),

    // Bike returns paid in cash today (debit)
    sql<{ total: number }[]>`
      select coalesce(sum(r.net_refund), 0) as total
      from vehicle_return_receipts r
      join vehicles v on v.id = r.vehicle_id
      where r.doc_date = ${date}::date and r.status = 'issued'
        and r.refund_mode = 'Cash' and v.branch_id = ${branchId}`,

    // Subsequent purchase payments to seller recorded today (debit)
    sql<{ mode: string; total: number }[]>`
      select p.mode, coalesce(sum(p.amount), 0) as total
      from purchase_payments p
      join vehicle_invoices i on i.id = p.invoice_id
      join vehicles v on v.id = i.vehicle_id
      where p.paid_on = ${date}::date and i.status = 'issued' and v.branch_id = ${branchId}
        and p.is_initial = false
      group by p.mode order by total desc`,
  ]);

  const rows: DailyReportRow[] = [];
  let no = 1;

  // Spare parts collections (credit)
  for (const r of spareParts) {
    if (Number(r.total) > 0) {
      rows.push({ no: no++, label: `Spare parts — ${r.mode}`, section: "Spare parts collections", debit: 0, credit: Number(r.total) });
    }
  }
  // Same-day Pay Later collections (credit) — cash/UPI paid today on bills raised today as Pay Later
  for (const r of sameDayPayLater) {
    if (Number(r.total) > 0) {
      rows.push({ no: no++, label: `Spare parts — ${r.mode} (Pay Later bill)`, section: "Spare parts collections", debit: 0, credit: Number(r.total) });
    }
  }

  // Credit collections (credit)
  if (Number(creditCollections[0]?.total ?? 0) > 0) {
    rows.push({ no: no++, label: "Due collected (credit sales)", section: "Spare parts collections", debit: 0, credit: Number(creditCollections[0].total) });
  }

  // Bike sales (credit) and purchases (debit) — only the amount actually received today
  for (const r of bikeActivity) {
    if (Number(r.total) > 0) {
      if (r.kind === "sale") {
        rows.push({ no: no++, label: `Bike sale — ${r.mode}`, section: "Bike sales & purchases", debit: 0, credit: Number(r.total) });
      } else {
        rows.push({ no: no++, label: `Bike purchased — ${r.mode}`, section: "Bike sales & purchases", debit: Number(r.total), credit: 0 });
      }
    }
  }

  // Finance cash down payments received today (credit)
  for (const r of bikeFinanceDownPayments) {
    if (Number(r.total) > 0) {
      rows.push({ no: no++, label: `Finance down payment — ${r.mode}`, section: "Bike sales & purchases", debit: 0, credit: Number(r.total) });
    }
  }

  // Bike sale balance collected today (due marked as received)
  for (const r of bikeDueCollections) {
    if (Number(r.total) > 0) {
      rows.push({ no: no++, label: `Bike sale balance collected — ${r.mode}`, section: "Bike sales & purchases", debit: 0, credit: Number(r.total) });
    }
  }

  // Bike returns refunded in cash today (debit)
  if (Number(bikeReturns[0]?.total ?? 0) > 0) {
    rows.push({ no: no++, label: "Bike return refund — Cash", section: "Bike sales & purchases", debit: Number(bikeReturns[0].total), credit: 0 });
  }

  // Subsequent seller payments recorded today (debit)
  for (const r of bikePurchasePayments) {
    if (Number(r.total) > 0) {
      rows.push({ no: no++, label: `Bike purchase payment to seller — ${r.mode}`, section: "Bike sales & purchases", debit: Number(r.total), credit: 0 });
    }
  }

  // Expenses (debit)
  for (const e of expenses) {
    if (Number(e.total) > 0) {
      rows.push({ no: no++, label: e.category, section: "Expenses paid", debit: Number(e.total), credit: 0 });
    }
  }

  // Stock purchases (debit)
  for (const s of stockIn) {
    if (Number(s.total) > 0) {
      rows.push({ no: no++, label: `Stock — ${s.supplier}`, section: "Stock purchases", debit: Number(s.total), credit: 0 });
    }
  }

  // Float received (credit)
  for (const f of floatsIn) {
    if (Number(f.amount) > 0) {
      rows.push({ no: no++, label: `Float received — ${f.given_by}`, section: "Cash floats", debit: 0, credit: Number(f.amount) });
    }
  }

  // Float returned (debit)
  for (const p of floatsOut) {
    if (Number(p.amount_returned) > 0) {
      rows.push({ no: no++, label: `Float returned — ${p.given_by}`, section: "Cash floats", debit: Number(p.amount_returned), credit: 0 });
    }
  }

  const totalCredit = rows.reduce((s, r) => s + r.credit, 0);
  const totalDebit = rows.reduce((s, r) => s + r.debit, 0);
  const closing = opening + totalCredit - totalDebit;

  return { date, opening, rows, totalDebit, totalCredit, closing, openFloats };
}
