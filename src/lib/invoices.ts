import "server-only";
import { z } from "zod";
import type { TransactionSql } from "postgres";
import { sql } from "./db";
import { calcBill, r2 } from "./billing-calc";
import { financialYear, GSTIN_RE } from "./format";

// New bills are paid in full; "Credit" is no longer offered (older credit bills keep their mode).
// "Pay Later" records the full amount as due — customer pays after receiving the goods.
export const PAYMENT_MODES = ["Cash", "UPI", "Card", "Bank", "Pay Later"] as const;

export const invoiceInput = z.object({
  customer: z.object({
    id: z.number().int().positive().optional(),
    name: z.string().trim().max(120).default(""),
    phone: z.string().trim().max(20).default(""),
    gstin: z.string().trim().toUpperCase().max(15).default(""),
  }),
  items: z
    .array(z.object({
      productId: z.number().int().positive(),
      qty: z.number().int().positive().max(100000),
      rate: z.number().nonnegative().max(10_000_000),
      discountPct: z.number().min(0).max(100).default(0),
      // "outside": bought from a showroom / outside market for this sale — doesn't use stock.
      source: z.enum(["stock", "outside"]).default("stock"),
      // What was paid outside, per unit (outside lines only; defaults to the part's showroom cost).
      outsideCost: z.number().nonnegative().max(10_000_000).optional(),
    }))
    .min(1, "Add at least one part to the bill.")
    .max(300),
  interstate: z.boolean().default(false),
  priceType: z.enum(["wholesale", "showroom"]).default("wholesale"),
  paymentMode: z.enum(PAYMENT_MODES),
  amountPaid: z.number().nonnegative(),
  splits: z.array(z.object({ mode: z.string(), amount: z.number().nonnegative() })).optional(),
  notes: z.string().max(500).default(""),
  invoiceDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});
export type InvoiceInput = z.infer<typeof invoiceInput>;

export class BillError extends Error {}

/**
 * Creates an invoice in one transaction:
 * locks the parts, checks stock, numbers the invoice per financial year (gap-free),
 * writes items, reduces stock, records stock movements and the payment.
 */
export async function createInvoice(input: InvoiceInput, userId: number, branchId = 1) {
  const data = invoiceInput.parse(input);
  if (data.customer.gstin && !GSTIN_RE.test(data.customer.gstin)) throw new BillError("The customer GSTIN doesn't look right. It should be 15 characters, like 33ABCDE1234F1Z5.");

  const items = data.items;
  const ids = [...new Set(items.map((i) => i.productId))];

  return sql.begin(async (tx) => {
    const products = await tx<{ id: number; sku: string; name: string; hsn: string; unit: string; gst_rate: number; cost_price: number; showroom_cost: number | null; stock: number; brand: string; active: boolean }[]>`
      select p.id, p.sku, p.name, p.hsn, p.unit, p.gst_rate, p.cost_price, p.showroom_cost, p.stock, p.active, coalesce(b.name::text, '') as brand
      from products p left join brands b on b.id = p.brand_id
      where p.id = any(${ids}::bigint[])
      order by p.id
      for update of p`;
    const byId = new Map(products.map((p) => [p.id, p]));

    // Only lines sold from own stock need (and reduce) stock.
    const need = new Map<number, number>();
    for (const it of items) {
      const p = byId.get(it.productId);
      if (!p || !p.active) throw new BillError("A part on this bill was deleted or disabled. Remove it and try again.");
      if (it.source === "stock") need.set(it.productId, (need.get(it.productId) ?? 0) + it.qty);
    }
    const short: string[] = [];
    for (const [id, q] of need) {
      const p = byId.get(id)!;
      if (p.stock < q) short.push(`${p.name} (${p.sku}): only ${p.stock} in stock — mark it “Bought outside” if you fetched it from a showroom`);
    }
    if (short.length) throw new BillError(`Not enough stock — ${short.join("; ")}.`);

    const lines = items.map((it) => {
      const p = byId.get(it.productId)!;
      const unitCost = it.source === "outside" ? (it.outsideCost ?? p.showroom_cost ?? p.cost_price) : p.cost_price;
      return { it, p, calcIn: { qty: it.qty, rate: it.rate, discountPct: it.discountPct, gstRate: p.gst_rate, cost: unitCost } };
    });
    const bill = calcBill(lines.map((l) => l.calcIn), data.interstate);
    const splitsTotal = (data.splits ?? []).filter((s) => s.amount > 0).reduce((s, r) => s + r.amount, 0);
    const effectivePaid = splitsTotal > 0 ? splitsTotal : data.amountPaid;
    if (data.paymentMode !== "Pay Later" && r2(effectivePaid) < bill.total) throw new BillError(`Collect the full amount of ₹${bill.total} before saving — bills can't be left on credit.`);

    // Customer: existing id, or find/create by phone, or walk-in
    let customerId: number | null = data.customer.id ?? null;
    let customerName = data.customer.name || "Walk-in customer";
    if (customerId) {
      const [c] = await tx<{ name: string }[]>`select name from customers where id = ${customerId}`;
      if (!c) throw new BillError("That customer no longer exists.");
      customerName = data.customer.name || c.name;
    } else if (data.customer.phone) {
      const phone = data.customer.phone.replace(/\s/g, "") || null;
      const [c] = phone
        ? await tx<{ id: number }[]>`
            insert into customers (name, phone, gstin, state_code, branch_id)
            values (${customerName}, ${phone}, ${data.customer.gstin}, ${data.customer.gstin.slice(0, 2)}, ${branchId})
            on conflict (phone) where phone is not null and phone <> '' do update set
              gstin = case when excluded.gstin <> '' then excluded.gstin else customers.gstin end
            returning id`
        : await tx<{ id: number }[]>`
            insert into customers (name, gstin, state_code, branch_id) values (${customerName}, ${data.customer.gstin}, ${data.customer.gstin.slice(0, 2)}, ${branchId})
            returning id`;
      customerId = c.id;
    }

    const validSplits = (data.splits ?? []).filter((s) => s.amount > 0);
    const isPayLater = data.paymentMode === "Pay Later";
    const paid = isPayLater ? 0 : validSplits.length > 0
      ? Math.min(r2(validSplits.reduce((s, r) => s + r.amount, 0)), bill.total)
      : Math.min(r2(data.amountPaid), bill.total);
    const primaryMode = isPayLater ? "Pay Later" : validSplits.length > 1 ? "Multiple" : validSplits[0]?.mode ?? data.paymentMode;
    const status = paid >= bill.total ? "paid" : paid > 0 ? "partial" : "due";
    const fy = financialYear();
    const [{ last_seq: seq }] = await tx<{ last_seq: number }[]>`
      insert into invoice_counters (branch_id, fy, last_seq) values (${branchId}, ${fy}, 1)
      on conflict (branch_id, fy) do update set last_seq = invoice_counters.last_seq + 1
      returning last_seq`;
    const [prefixRow] = await tx<{ invoice_prefix: string }[]>`
      select coalesce(nullif(b.invoice_prefix, ''), s.invoice_prefix) as invoice_prefix
      from settings s, branches b where s.id = 1 and b.id = ${branchId}`;
    const invoice_prefix = prefixRow?.invoice_prefix ?? "INV";
    const invoiceNo = `${invoice_prefix}/${fy}/${String(seq).padStart(5, "0")}`;

    const [inv] = await tx<{ id: number }[]>`
      insert into invoices (branch_id, invoice_no, fy, seq, customer_id, customer_name, customer_phone, customer_gstin, is_interstate,
        subtotal, discount, taxable, cgst, sgst, igst, round_off, total, cost_total, amount_paid, payment_mode, status, notes, user_id, price_type, invoice_date)
      values (${branchId}, ${invoiceNo}, ${fy}, ${seq}, ${customerId}, ${customerName}, ${data.customer.phone}, ${data.customer.gstin}, ${data.interstate},
        ${bill.subtotal}, ${bill.discount}, ${bill.taxable}, ${bill.cgst}, ${bill.sgst}, ${bill.igst}, ${bill.roundOff}, ${bill.total},
        ${bill.cost}, ${paid}, ${primaryMode}, ${status}, ${data.notes}, ${userId}, ${data.priceType},
        ${data.invoiceDate ?? null}::date)
      returning id`;

    await tx`insert into invoice_items ${tx(lines.map((l, i) => ({
      invoice_id: inv.id, product_id: l.p.id, sku: l.p.sku, name: l.p.name, hsn: l.p.hsn, brand: l.p.brand, unit: l.p.unit,
      qty: l.it.qty, rate: l.it.rate, discount_pct: l.it.discountPct, taxable: bill.lines[i].taxable, gst_rate: l.p.gst_rate,
      tax: bill.lines[i].tax, total: bill.lines[i].total, cost: bill.lines[i].cost, source: l.it.source,
    })))}`;

    await applyStock(tx, [...need].map(([id, q]) => ({ id, change: -q })), "sale", inv.id, userId);

    if (paid > 0) {
      if (validSplits.length > 1) {
        for (const s of validSplits) {
          await tx`insert into payments (invoice_id, customer_id, amount, mode, user_id)
                   values (${inv.id}, ${customerId}, ${s.amount}, ${s.mode}, ${userId})`;
        }
      } else {
        await tx`insert into payments (invoice_id, customer_id, amount, mode, user_id)
                 values (${inv.id}, ${customerId}, ${paid}, ${primaryMode}, ${userId})`;
      }
    }
    return { id: inv.id, invoiceNo, total: bill.total };
  });
}

type Tx = TransactionSql<Record<string, unknown>>;

/** Applies stock changes in one statement and writes the stock ledger. */
export async function applyStock(tx: Tx, changes: { id: number; change: number }[], reason: string, refId: number | null, userId: number, note = "", branchId = 1) {
  if (!changes.length) return;
  const rows = await tx<{ id: number; stock: number; branch_id: number }[]>`
    update products p set stock = p.stock + v.change, updated_at = now()
    from (select unnest(${changes.map((c) => c.id)}::bigint[]) as id, unnest(${changes.map((c) => c.change)}::int[]) as change) v
    where p.id = v.id
    returning p.id, p.stock, p.branch_id`;
  const bal = new Map(rows.map((r) => [r.id, r.stock]));
  const bra = new Map(rows.map((r) => [r.id, r.branch_id]));
  await tx`insert into stock_movements ${tx(changes.map((c) => ({
    product_id: c.id, change: c.change, balance: bal.get(c.id) ?? 0, reason, ref_id: refId, note, user_id: userId,
    branch_id: bra.get(c.id) ?? branchId,
  })))}`;
}

export async function receivePayment(invoiceId: number, amount: number, mode: string, note: string, userId: number) {
  return sql.begin(async (tx) => {
    const [inv] = await tx<{ total: number; amount_paid: number; status: string; customer_id: number | null }[]>`
      select total, amount_paid, status, customer_id from invoices where id = ${invoiceId} for update`;
    if (!inv) throw new BillError("Invoice not found.");
    if (inv.status === "cancelled") throw new BillError("This invoice is cancelled.");
    const due = r2(inv.total - inv.amount_paid);
    if (amount <= 0) throw new BillError("Enter an amount greater than zero.");
    if (amount > due + 0.001) throw new BillError(`Only ${due.toFixed(2)} is due on this invoice.`);
    const paid = r2(inv.amount_paid + amount);
    await tx`update invoices set amount_paid = ${paid}, status = ${paid >= inv.total ? "paid" : "partial"} where id = ${invoiceId}`;
    await tx`insert into payments (invoice_id, customer_id, amount, mode, note, user_id)
             values (${invoiceId}, ${inv.customer_id}, ${amount}, ${mode}, ${note}, ${userId})`;
  });
}

export type PendingPartsDue = {
  invoice_id: number; invoice_no: string; invoice_date: string;
  customer_name: string; customer_phone: string;
  due_amount: number;
};

export async function getPendingPartsDues(): Promise<PendingPartsDue[]> {
  return sql<PendingPartsDue[]>`
    select id as invoice_id, invoice_no, to_char(created_at, 'YYYY-MM-DD') as invoice_date,
           customer_name, customer_phone,
           (total - amount_paid) as due_amount
    from invoices
    where status in ('due', 'partial') and total > amount_paid
    order by created_at asc`;
}

export const SPLIT_MODES = ["Cash", "UPI", "Card", "Bank", "Cheque"] as const;

/**
 * Replaces the payment split on an already-paid invoice.
 * The total collected (amount_paid) must not change — only how it was received.
 * Preserves the original paid_on date so historical day books are unaffected.
 */
export async function updatePaymentSplit(invoiceId: number, splits: { mode: string; amount: number }[], userId: number) {
  if (!splits.length) throw new BillError("Add at least one payment row.");
  return sql.begin(async (tx) => {
    const [inv] = await tx<{ status: string; amount_paid: number; customer_id: number | null; invoice_date: string }[]>`
      select status, amount_paid, customer_id,
             to_char(invoice_date, 'YYYY-MM-DD') as invoice_date
      from invoices where id = ${invoiceId} for update`;
    if (!inv) throw new BillError("Invoice not found.");
    if (inv.status === "cancelled") throw new BillError("Cannot edit a cancelled invoice.");

    const splitTotal = splits.reduce((s, r) => s + r.amount, 0);
    if (Math.abs(splitTotal - Number(inv.amount_paid)) > 0.01)
      throw new BillError(`Split total ${splitTotal.toFixed(2)} must equal the amount paid ${Number(inv.amount_paid).toFixed(2)}.`);

    // Preserve the original paid_on date from the first existing payment record,
    // falling back to the invoice date so historical day books stay correct.
    const [firstPay] = await tx<{ paid_on: string }[]>`
      select to_char(paid_on, 'YYYY-MM-DD') as paid_on
      from payments where invoice_id = ${invoiceId} order by id limit 1`;
    const paidOn = firstPay?.paid_on ?? inv.invoice_date;

    await tx`delete from payments where invoice_id = ${invoiceId}`;
    for (const s of splits) {
      await tx`insert into payments (invoice_id, customer_id, amount, mode, user_id, paid_on)
               values (${invoiceId}, ${inv.customer_id}, ${s.amount}, ${s.mode}, ${userId}, ${paidOn}::date)`;
    }

    const newMode = splits.length === 1 ? splits[0].mode : "Multiple";
    await tx`update invoices set payment_mode = ${newMode} where id = ${invoiceId}`;
  });
}

/** Permanently erases an invoice from the database. If it was not cancelled, stock is restored first. */
export async function hardDeleteInvoice(invoiceId: number, userId: number) {
  return sql.begin(async (tx) => {
    const [inv] = await tx<{ status: string; invoice_no: string }[]>`
      select status, invoice_no from invoices where id = ${invoiceId} for update`;
    if (!inv) throw new BillError("Invoice not found.");
    if (inv.status !== "cancelled") {
      const items = await tx<{ product_id: number; qty: number }[]>`
        select product_id, sum(qty)::int as qty from invoice_items
        where invoice_id = ${invoiceId} and source = 'stock' group by product_id order by product_id`;
      if (items.length) {
        await tx`select id from products where id = any(${items.map((i) => i.product_id)}::bigint[]) order by id for update`;
        await applyStock(tx, items.map((i) => ({ id: i.product_id, change: i.qty })), "delete", invoiceId, userId, `Deleted ${inv.invoice_no}`);
      }
    }
    await tx`delete from invoices where id = ${invoiceId}`;
  });
}

export async function cancelInvoice(invoiceId: number, reason: string, userId: number) {
  return sql.begin(async (tx) => {
    const [inv] = await tx<{ status: string; invoice_no: string }[]>`select status, invoice_no from invoices where id = ${invoiceId} for update`;
    if (!inv) throw new BillError("Invoice not found.");
    if (inv.status === "cancelled") return;
    const items = await tx<{ product_id: number; qty: number }[]>`
      select product_id, sum(qty)::int as qty from invoice_items
      where invoice_id = ${invoiceId} and source = 'stock' group by product_id order by product_id`;
    await tx`select id from products where id = any(${items.map((i) => i.product_id)}::bigint[]) order by id for update`;
    await applyStock(tx, items.map((i) => ({ id: i.product_id, change: i.qty })), "cancel", invoiceId, userId, `Cancelled ${inv.invoice_no}`);
    await tx`update invoices set status = 'cancelled', notes = trim(notes || ' ' || ${"Cancelled: " + reason}) where id = ${invoiceId}`;
  });
}
