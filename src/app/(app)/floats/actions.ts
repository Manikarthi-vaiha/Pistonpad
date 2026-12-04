"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { sql } from "@/lib/db";

export type FloatState = { error?: string; ok?: string; key?: number };

const floatSchema = z.object({
  givenBy: z.string().trim().min(1, "Enter who gave this float.").max(120),
  financierId: z.coerce.number().int().optional(),
  amount: z.coerce.number().positive("Enter an amount above zero.").max(100_000_000),
  floatDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose a date."),
  notes: z.string().trim().max(300).optional(),
});

export async function createFloat(_: FloatState, f: FormData): Promise<FloatState> {
  const user = await requireUser("owner");
  const r = floatSchema.safeParse({
    givenBy: f.get("givenBy"),
    financierId: f.get("financierId") || undefined,
    amount: String(f.get("amount") ?? "").replace(/[₹,\s]/g, ""),
    floatDate: f.get("floatDate"),
    notes: f.get("notes") ?? "",
  });
  if (!r.success) return { error: r.error.issues[0]?.message ?? "Check the details." };
  const d = r.data;
  await sql`
    insert into cash_floats (branch_id, given_by, financier_id, amount, float_date, notes, created_by)
    values (${user.branchId ?? 1}, ${d.givenBy}, ${d.financierId ?? null}, ${d.amount}, ${d.floatDate}::date, ${d.notes ?? null}, ${user.uid})`;
  audit("cash_float", "create", `Float created: ₹${d.amount.toLocaleString("en-IN")} from ${d.givenBy} on ${d.floatDate}`,
    { userId: user.uid, userName: user.name });
  revalidatePath("/floats");
  revalidatePath("/reports/daily");
  return { ok: `Float of ₹${d.amount.toLocaleString("en-IN")} from ${d.givenBy} created.`, key: Date.now() };
}

const paymentSchema = z.object({
  floatId: z.coerce.number().int().positive(),
  amountReturned: z.coerce.number().positive("Enter amount returned.").max(100_000_000),
  paymentDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose a date."),
  notes: z.string().trim().max(300).optional(),
});

export async function addFloatPayment(_: FloatState, f: FormData): Promise<FloatState> {
  const user = await requireUser("owner");
  const r = paymentSchema.safeParse({
    floatId: f.get("floatId"),
    amountReturned: String(f.get("amountReturned") ?? "").replace(/[₹,\s]/g, ""),
    paymentDate: f.get("paymentDate"),
    notes: f.get("notes") ?? "",
  });
  if (!r.success) return { error: r.error.issues[0]?.message ?? "Check the details." };
  const d = r.data;

  // Check the float belongs to this branch and get balance
  const [fl] = await sql<{ amount: number; total_returned: number; branch_id: number }[]>`
    select f.amount::float, coalesce(sum(p.amount_returned), 0)::float as total_returned, f.branch_id
    from cash_floats f left join cash_float_payments p on p.float_id = f.id
    where f.id = ${d.floatId} group by f.id`;
  if (!fl || fl.branch_id !== (user.branchId ?? 1)) return { error: "Float not found." };

  const balance = fl.amount - fl.total_returned;
  if (d.amountReturned > balance + 0.01) return { error: `Amount returned (₹${d.amountReturned.toLocaleString("en-IN")}) exceeds remaining balance (₹${balance.toLocaleString("en-IN")}).` };

  await sql`
    insert into cash_float_payments (float_id, payment_date, amount_returned, notes, created_by)
    values (${d.floatId}, ${d.paymentDate}::date, ${d.amountReturned}, ${d.notes ?? null}, ${user.uid})`;

  // Auto-close if fully returned
  const newBalance = balance - d.amountReturned;
  const fullyClosed = newBalance <= 0.01;
  if (fullyClosed) {
    await sql`update cash_floats set status = 'closed' where id = ${d.floatId}`;
  }

  const [fl2] = await sql<{ given_by: string }[]>`select given_by from cash_floats where id = ${d.floatId}`;
  audit("cash_float", fullyClosed ? "close" : "partial_return",
    `Float ${fullyClosed ? "closed" : "partial return"}: ₹${d.amountReturned.toLocaleString("en-IN")} returned to ${fl2?.given_by ?? "?"}${fullyClosed ? " (fully closed)" : `, ₹${newBalance.toLocaleString("en-IN")} remaining`}`,
    { entityId: d.floatId, userId: user.uid, userName: user.name });
  revalidatePath("/floats");
  revalidatePath("/reports/daily");
  return { ok: `₹${d.amountReturned.toLocaleString("en-IN")} returned. ${newBalance > 0.01 ? `Remaining: ₹${newBalance.toLocaleString("en-IN")}.` : "Float fully closed."}`, key: Date.now() };
}

export async function reopenFloat(id: number): Promise<FloatState> {
  const user = await requireUser("owner");
  const [fl] = await sql<{ branch_id: number }[]>`select branch_id from cash_floats where id = ${id}`;
  if (!fl || fl.branch_id !== (user.branchId ?? 1)) return { error: "Float not found." };
  const [fl2] = await sql<{ given_by: string; amount: number }[]>`select given_by, amount::float from cash_floats where id = ${id}`;
  await sql`update cash_floats set status = 'open' where id = ${id}`;
  audit("cash_float", "reopen", `Float reopened: ₹${Number(fl2?.amount ?? 0).toLocaleString("en-IN")} from ${fl2?.given_by ?? "?"}`,
    { entityId: id, userId: user.uid, userName: user.name });
  revalidatePath("/floats");
  revalidatePath("/reports/daily");
  return { ok: "Float reopened." };
}

export async function deleteFloat(id: number): Promise<FloatState> {
  const user = await requireUser("owner");
  const [fl] = await sql<{ branch_id: number; given_by: string }[]>`select branch_id, given_by from cash_floats where id = ${id}`;
  if (!fl || fl.branch_id !== (user.branchId ?? 1)) return { error: "Float not found." };
  await sql`delete from cash_floats where id = ${id}`;
  audit("cash_float", "delete", `Float deleted: from ${fl.given_by}`,
    { entityId: id, userId: user.uid, userName: user.name });
  revalidatePath("/floats");
  revalidatePath("/reports/daily");
  return { ok: `Float from ${fl.given_by} deleted.` };
}
