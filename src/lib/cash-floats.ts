import "server-only";
import { sql } from "./db";

export type CashFloat = {
  id: number;
  given_by: string;
  financier_id: number | null;
  amount: number;
  float_date: string;
  status: "open" | "closed";
  notes: string | null;
  created_at: string;
  total_returned: number;
  balance: number;
};

export type CashFloatPayment = {
  id: number;
  float_id: number;
  payment_date: string;
  amount_returned: number;
  notes: string | null;
};

export async function getCashFloats(branchId: number): Promise<CashFloat[]> {
  return sql<CashFloat[]>`
    select
      f.id, f.given_by, f.financier_id, f.amount::float as amount,
      to_char(f.float_date, 'YYYY-MM-DD') as float_date,
      f.status, f.notes, f.created_at,
      coalesce(sum(p.amount_returned), 0)::float as total_returned,
      (f.amount - coalesce(sum(p.amount_returned), 0))::float as balance
    from cash_floats f
    left join cash_float_payments p on p.float_id = f.id
    where f.branch_id = ${branchId}
    group by f.id
    order by f.float_date desc, f.id desc`;
}

export async function getCashFloat(id: number, branchId: number): Promise<CashFloat | null> {
  const [row] = await sql<CashFloat[]>`
    select
      f.id, f.given_by, f.financier_id, f.amount::float as amount,
      to_char(f.float_date, 'YYYY-MM-DD') as float_date,
      f.status, f.notes, f.created_at,
      coalesce(sum(p.amount_returned), 0)::float as total_returned,
      (f.amount - coalesce(sum(p.amount_returned), 0))::float as balance
    from cash_floats f
    left join cash_float_payments p on p.float_id = f.id
    where f.id = ${id} and f.branch_id = ${branchId}
    group by f.id`;
  return row ?? null;
}

export async function getFloatPayments(floatId: number): Promise<CashFloatPayment[]> {
  return sql<CashFloatPayment[]>`
    select id, float_id, to_char(payment_date, 'YYYY-MM-DD') as payment_date,
           amount_returned::float, notes
    from cash_float_payments
    where float_id = ${floatId}
    order by payment_date, id`;
}

// For daily report: floats opened on this date (credits)
export async function getFloatsOpenedOn(date: string, branchId: number) {
  return sql<{ id: number; given_by: string; amount: number }[]>`
    select id, given_by, amount::float as amount
    from cash_floats
    where float_date = ${date}::date and branch_id = ${branchId}`;
}

// For daily report: payments made on this date (debits)
export async function getFloatPaymentsOn(date: string, branchId: number) {
  return sql<{ float_id: number; given_by: string; amount_returned: number }[]>`
    select p.float_id, f.given_by, p.amount_returned::float
    from cash_float_payments p
    join cash_floats f on f.id = p.float_id
    where p.payment_date = ${date}::date and f.branch_id = ${branchId}`;
}

// For daily report: floats still open on a given date (warning)
export async function getOpenFloatsAsOf(date: string, branchId: number) {
  return sql<{ id: number; given_by: string; amount: number; float_date: string; balance: number }[]>`
    select
      f.id, f.given_by, f.amount::float as amount,
      to_char(f.float_date, 'YYYY-MM-DD') as float_date,
      (f.amount - coalesce(sum(p.amount_returned), 0))::float as balance
    from cash_floats f
    left join cash_float_payments p on p.float_id = f.id
    where f.branch_id = ${branchId}
      and f.float_date <= ${date}::date
      and (f.status = 'open' or exists (
        select 1 from cash_float_payments p2
        where p2.float_id = f.id and p2.payment_date > ${date}::date
      ))
    group by f.id
    having (f.amount - coalesce(sum(p.amount_returned), 0)) > 0`;
}
