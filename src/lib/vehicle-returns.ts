import "server-only";
import type { TransactionSql } from "postgres";
import { sql } from "./db";
import { financialYear } from "./format";

type Tx = TransactionSql<Record<string, unknown>>;

export type ReturnDeduction = { reason: string; amount: number };

export type ReturnReceiptInput = {
  originalInvoiceId: number;
  vehicleId: number;
  date: string;
  partyName: string;
  partyPhone: string;
  returnValue: number;
  deductions: ReturnDeduction[];
  netRefund: number;
  refundMode: string;
  notes: string;
  branchId: number | null;
  userId: number;
};

export async function issueReturnReceipt(tx: Tx, input: ReturnReceiptInput) {
  const fy = financialYear(new Date(input.date + "T00:00:00"));
  const [{ last_seq }] = await tx<{ last_seq: number }[]>`
    insert into vehicle_doc_counters (series, fy, last_seq) values ('BR', ${fy}, 1)
    on conflict (series, fy) do update set last_seq = vehicle_doc_counters.last_seq + 1
    returning last_seq`;
  const docNo = `BR/${fy}/${String(last_seq).padStart(4, "0")}`;
  const [receipt] = await tx<{ id: number; doc_no: string }[]>`
    insert into vehicle_return_receipts ${tx({
      doc_no: docNo, fy, seq: last_seq, doc_date: input.date,
      original_invoice_id: input.originalInvoiceId, vehicle_id: input.vehicleId,
      party_name: input.partyName, party_phone: input.partyPhone,
      return_value: input.returnValue, deductions: tx.json(input.deductions),
      net_refund: input.netRefund, refund_mode: input.refundMode,
      notes: input.notes, branch_id: input.branchId, user_id: input.userId,
    })}
    returning id, doc_no`;
  return receipt;
}

export type ReturnReceipt = {
  id: number; doc_no: string; doc_date: string;
  original_invoice_id: number; vehicle_id: number;
  party_name: string; party_phone: string;
  return_value: number; deductions: ReturnDeduction[];
  net_refund: number; refund_mode: string;
  notes: string; status: string; cancel_reason: string;
  created_at: string;
};

export type ReturnRow = {
  id: number; doc_no: string; doc_date: string;
  party_name: string; party_phone: string;
  return_value: number; net_refund: number; refund_mode: string;
  status: string; vehicle_id: number; reg_no: string; bike_name: string;
  original_invoice_id: number; original_doc_no: string;
};

export async function searchReturnReceipts({ q = "", from = "", to = "", status = "" }: { q?: string; from?: string; to?: string; status?: string } = {}): Promise<{ rows: ReturnRow[]; more: boolean }> {
  const rows = await sql<ReturnRow[]>`
    select
      r.id, r.doc_no, to_char(r.doc_date, 'YYYY-MM-DD') as doc_date,
      r.party_name, r.party_phone,
      r.return_value::float as return_value,
      r.net_refund::float as net_refund,
      r.refund_mode, r.status,
      v.id as vehicle_id, v.reg_no,
      concat_ws(' ', v.make, v.model, v.variant) as bike_name,
      vi.id as original_invoice_id, vi.doc_no as original_doc_no
    from vehicle_return_receipts r
    join vehicles v on v.id = r.vehicle_id
    join vehicle_invoices vi on vi.id = r.original_invoice_id
    where (
      ${q ? sql`(r.party_name ilike ${'%' + q + '%'} or r.party_phone ilike ${'%' + q + '%'} or r.doc_no ilike ${'%' + q + '%'} or v.reg_no ilike ${'%' + q + '%'})` : sql`true`}
    )
    and (${from ? sql`r.doc_date >= ${from}::date` : sql`true`})
    and (${to ? sql`r.doc_date <= ${to}::date` : sql`true`})
    and (${status ? sql`r.status = ${status}` : sql`true`})
    order by r.id desc
    limit 201`;
  const more = rows.length > 200;
  return { rows: rows.slice(0, 200), more };
}

export async function getReturnForInvoice(invoiceId: number): Promise<ReturnReceipt | null> {
  const [row] = await sql<ReturnReceipt[]>`
    select id, doc_no, to_char(doc_date, 'YYYY-MM-DD') as doc_date,
           original_invoice_id, vehicle_id, party_name, party_phone,
           return_value::float as return_value, deductions,
           net_refund::float as net_refund, refund_mode, notes, status, cancel_reason,
           to_char(created_at, 'YYYY-MM-DD') as created_at
    from vehicle_return_receipts
    where original_invoice_id = ${invoiceId} and status = 'issued'
    order by id desc limit 1`;
  return row ?? null;
}
