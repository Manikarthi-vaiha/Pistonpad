"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { TransactionSql } from "postgres";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { BIKE_PAYMENT_MODES } from "@/lib/expenses";
import { dateLabel } from "@/lib/format";
import { sql } from "@/lib/db";
import { addDueNote, DocError, getDueNotes, hardDeleteVehicleDoc, issueVehicleDoc, markDueReceived, recordDuePayment, updateVehiclePaymentSplit, type VehicleDocKind } from "@/lib/vehicle-docs";
import { issueReturnReceipt } from "@/lib/vehicle-returns";
import { DOC_CHECKLIST, EVENT_KINDS, INSURANCE_TYPES, normalizeReg, parseReg, PHOTO_KINDS } from "@/lib/regno";
import { audit } from "@/lib/audit";

type Tx = TransactionSql<Record<string, unknown>>;

export type VehicleState = { error?: string; ok?: string; id?: number; key?: number };

const text = (max: number) => z.string().trim().max(max).default("");
const money = z.coerce.number().min(0, "Amounts can't be negative.").max(100_000_000).nullable();
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable();
const int = (min: number, max: number) => z.coerce.number().int().min(min).max(max).nullable();

const vehicleSchema = z.object({
  regNo: z.string().min(4, "Enter the vehicle number."),
  status: z.enum(["in_stock", "reserved", "in_service", "sold"]),
  brandId: z.coerce.number().int().positive().nullable(),
  make: text(60), model: z.string().trim().min(1, "Enter the bike model.").max(80), variant: text(80),
  mfgYear: int(1950, new Date().getFullYear() + 1), regDate: date, colour: text(40), fuel: text(20),
  engineCc: int(0, 5000), chassisNo: text(40), engineNo: text(40), odometerKm: int(0, 2_000_000), condition: text(20),
  ownerCount: z.coerce.number().int().min(0, "Owners can't be negative.").max(20),
  currentOwner: text(120), ownerPhone: text(20), ownerAddress: text(300),
  rcValidTill: date, insuranceCompany: text(80), insurancePolicyNo: text(60), insuranceValidTill: date, pucValidTill: date,
  hypothecation: text(120),
  rcStatus: z.enum(["original", "duplicate", "with_financier", "missing"]), rcType: z.enum(["smart_card", "paper"]),
  rcOwnerName: text(120), rtoOffice: text(80),
  insuranceType: z.string().refine((t) => t === "" || t in INSURANCE_TYPES, "Choose the insurance type."), insuranceIdv: money,
  pucCertNo: text(40),
  loanStatus: z.enum(["none", "active", "closed", "noc_received", "removed"]),
  loanBranch: text(120), loanAccountNo: text(40), loanAmount: money, loanEmi: money, loanTenureMonths: int(1, 120),
  loanStart: date, loanEnd: date, loanEmisPending: int(0, 120), loanClosureAmount: money,
  loanPaidBy: z.enum(["", "owner", "shop", "buyer"]), loanClosedOn: date, nocNumber: text(60), nocDate: date,
  form35Submitted: z.boolean(), loanNotes: text(500),
  docsInHand: z.array(z.string().refine((k) => DOC_CHECKLIST.some((d) => d.key === k))).max(DOC_CHECKLIST.length),
  purchasePrice: money, purchaseDate: date, purchasedFrom: text(120),
  marketPrice: money, ourPrice: money, minPrice: money,
  notes: text(2000),
});

const strOrNull = (f: FormData, k: string) => { const v = String(f.get(k) ?? "").replace(/[₹,\s]/g, ""); return v === "" ? null : v; };
const str = (f: FormData, k: string) => String(f.get(k) ?? "");

export async function saveVehicle(id: number | null, _: VehicleState, f: FormData): Promise<VehicleState> {
  const user = await requireUser();
  const r = vehicleSchema.safeParse({
    regNo: normalizeReg(str(f, "regNo")), status: str(f, "status") || "in_stock", brandId: strOrNull(f, "brandId"),
    make: str(f, "make"), model: str(f, "model"), variant: str(f, "variant"),
    mfgYear: strOrNull(f, "mfgYear"), regDate: strOrNull(f, "regDate"), colour: str(f, "colour"), fuel: str(f, "fuel") || "Petrol",
    engineCc: strOrNull(f, "engineCc"), chassisNo: str(f, "chassisNo").toUpperCase(), engineNo: str(f, "engineNo").toUpperCase(),
    odometerKm: strOrNull(f, "odometerKm"), condition: str(f, "condition") || "good",
    ownerCount: strOrNull(f, "ownerCount") ?? 1, currentOwner: str(f, "currentOwner"), ownerPhone: str(f, "ownerPhone"), ownerAddress: str(f, "ownerAddress"),
    rcValidTill: strOrNull(f, "rcValidTill"), insuranceCompany: str(f, "insuranceCompany"), insurancePolicyNo: str(f, "insurancePolicyNo"),
    insuranceValidTill: strOrNull(f, "insuranceValidTill"), pucValidTill: strOrNull(f, "pucValidTill"),
    hypothecation: str(f, "hypothecation"),
    rcStatus: str(f, "rcStatus") || "original", rcType: str(f, "rcType") || "smart_card",
    rcOwnerName: str(f, "rcOwnerName"), rtoOffice: str(f, "rtoOffice"),
    insuranceType: str(f, "insuranceType"), insuranceIdv: strOrNull(f, "insuranceIdv"), pucCertNo: str(f, "pucCertNo").toUpperCase(),
    docsInHand: [...new Set(f.getAll("docs").map(String))],
    loanStatus: str(f, "loanStatus") || "none", loanBranch: str(f, "loanBranch"), loanAccountNo: str(f, "loanAccountNo"),
    loanAmount: strOrNull(f, "loanAmount"), loanEmi: strOrNull(f, "loanEmi"), loanTenureMonths: strOrNull(f, "loanTenureMonths"),
    loanStart: strOrNull(f, "loanStart"), loanEnd: strOrNull(f, "loanEnd"), loanEmisPending: strOrNull(f, "loanEmisPending"),
    loanClosureAmount: strOrNull(f, "loanClosureAmount"), loanPaidBy: str(f, "loanPaidBy"), loanClosedOn: strOrNull(f, "loanClosedOn"),
    nocNumber: str(f, "nocNumber"), nocDate: strOrNull(f, "nocDate"), form35Submitted: f.get("form35Submitted") === "yes",
    loanNotes: str(f, "loanNotes"),
    purchasePrice: strOrNull(f, "purchasePrice"), purchaseDate: strOrNull(f, "purchaseDate"), purchasedFrom: str(f, "purchasedFrom"),
    marketPrice: strOrNull(f, "marketPrice"), ourPrice: strOrNull(f, "ourPrice"), minPrice: strOrNull(f, "minPrice"),
    notes: str(f, "notes"),
  });
  if (!r.success) return { error: r.error.issues[0]?.message ?? "Check the vehicle details." };
  const d = r.data;
  if (!parseReg(d.regNo).valid) return { error: `“${d.regNo}” doesn't look like an Indian vehicle number (e.g. TN 76 AB 1234 or 22 BH 1234 AA).` };
  if (d.minPrice != null && d.ourPrice != null && d.minPrice > d.ourPrice) return { error: "The lowest price can't be above our selling price." };
  const hasLoan = d.loanStatus !== "none";
  if (hasLoan && !d.hypothecation.trim()) return { error: "Enter the financier's name for the loan." };
  if (d.loanStart && d.loanEnd && d.loanEnd < d.loanStart) return { error: "The loan end date is before its start date." };
  if (d.loanClosedOn && d.loanStart && d.loanClosedOn < d.loanStart) return { error: "The loan closed date is before the loan started." };

  const values = {
    reg_no: d.regNo, status: d.status, brand_id: d.brandId, make: d.make, model: d.model, variant: d.variant,
    mfg_year: d.mfgYear, reg_date: d.regDate, colour: d.colour, fuel: d.fuel, engine_cc: d.engineCc,
    chassis_no: d.chassisNo, engine_no: d.engineNo, odometer_km: d.odometerKm, condition: d.condition,
    owner_count: d.ownerCount, current_owner: d.currentOwner, owner_phone: d.ownerPhone, owner_address: d.ownerAddress,
    rc_valid_till: d.rcValidTill, insurance_company: d.insuranceCompany, insurance_policy_no: d.insurancePolicyNo,
    insurance_valid_till: d.insuranceValidTill, puc_valid_till: d.pucValidTill, hypothecation: hasLoan ? d.hypothecation : "",
    noc_received: d.loanStatus === "noc_received" || d.loanStatus === "removed",
    rc_status: d.rcStatus, rc_type: d.rcType, rc_owner_name: d.rcOwnerName, rto_office: d.rtoOffice,
    insurance_type: d.insuranceType, insurance_idv: d.insuranceIdv, puc_cert_no: d.pucCertNo, docs_in_hand: d.docsInHand,
    // Loan details are cleared when the bike has no loan, so stale numbers never show up.
    loan_status: d.loanStatus,
    loan_branch: hasLoan ? d.loanBranch : "", loan_account_no: hasLoan ? d.loanAccountNo : "",
    loan_amount: hasLoan ? d.loanAmount : null, loan_emi: hasLoan ? d.loanEmi : null, loan_tenure_months: hasLoan ? d.loanTenureMonths : null,
    loan_start: hasLoan ? d.loanStart : null, loan_end: hasLoan ? d.loanEnd : null,
    loan_emis_pending: d.loanStatus === "active" ? d.loanEmisPending : null,
    loan_closure_amount: hasLoan ? d.loanClosureAmount : null, loan_paid_by: hasLoan ? d.loanPaidBy : "",
    loan_closed_on: hasLoan && d.loanStatus !== "active" ? d.loanClosedOn : null,
    noc_number: hasLoan ? d.nocNumber : "", noc_date: hasLoan ? d.nocDate : null,
    form35_submitted: hasLoan && d.form35Submitted, loan_notes: hasLoan ? d.loanNotes : "",
    purchase_price: d.purchasePrice, purchase_date: d.purchaseDate, purchased_from: d.purchasedFrom,
    market_price: d.marketPrice, our_price: d.ourPrice, min_price: d.minPrice, notes: d.notes,
  };
  try {
    const vid = await sql.begin(async (tx) => {
      if (id) {
        await tx`update vehicles set ${tx(values)}, updated_at = now() where id = ${id}`;
        return id;
      }
      const [row] = await tx<{ id: number }[]>`insert into vehicles ${tx({ ...values, created_by: user.uid, branch_id: user.branchId ?? 1 })} returning id`;
      await tx`insert into vehicle_events ${tx({
        vehicle_id: row.id, event_date: d.purchaseDate ?? new Date().toISOString().slice(0, 10), kind: "purchase",
        title: d.purchasedFrom ? `Bought from ${d.purchasedFrom}` : "Added to stock", odometer_km: d.odometerKm, cost: 0, user_id: user.uid,
      })}`;
      return row.id;
    });
    audit("vehicle", id ? "update" : "create",
      id ? `Updated vehicle ${d.regNo} (${[d.make, d.model].filter(Boolean).join(" ")})` : `Added vehicle ${d.regNo} (${[d.make, d.model].filter(Boolean).join(" ")})`,
      { entityId: vid, userId: user.uid, userName: user.name });
    revalidatePath("/vehicles");
    return { ok: "Saved.", id: vid };
  } catch (e) {
    if (e && typeof e === "object" && "code" in e && e.code === "23505") {
      const [dup] = await sql<{ id: number }[]>`select id from vehicles where reg_no = ${d.regNo}`;
      return { error: `${parseReg(d.regNo).display} is already in your records.`, id: dup?.id };
    }
    console.error(e);
    return { error: "Could not save the vehicle. Please try again." };
  }
}

const touch = (id: number) => { revalidatePath(`/vehicles/${id}`); revalidatePath("/vehicles"); };

/* ---------- Fines ---------- */
const fineSchema = z.object({
  challanNo: text(40), challanDate: date, offence: z.string().trim().min(2, "Enter the offence, e.g. No helmet.").max(200),
  place: text(120), amount: z.coerce.number().positive("Enter the fine amount.").max(10_000_000), status: z.enum(["pending", "paid"]),
});
export async function addFine(vehicleId: number, _: VehicleState, f: FormData): Promise<VehicleState> {
  await requireUser();
  const r = fineSchema.safeParse({
    challanNo: str(f, "challanNo"), challanDate: strOrNull(f, "challanDate"), offence: str(f, "offence"),
    place: str(f, "place"), amount: strOrNull(f, "amount"), status: str(f, "status") || "pending",
  });
  if (!r.success) return { error: r.error.issues[0]?.message ?? "Check the fine details." };
  const d = r.data;
  await sql`insert into vehicle_fines ${sql({
    vehicle_id: vehicleId, challan_no: d.challanNo, challan_date: d.challanDate, offence: d.offence, place: d.place,
    amount: d.amount, status: d.status, paid_on: d.status === "paid" ? new Date().toISOString().slice(0, 10) : null,
  })}`;
  touch(vehicleId);
  return { ok: "Fine added.", key: Date.now() };
}
export async function setFineStatus(vehicleId: number, fineId: number, paid: boolean) {
  await requireUser();
  await sql`update vehicle_fines set status = ${paid ? "paid" : "pending"}, paid_on = ${paid ? sql`current_date` : null}
            where id = ${fineId} and vehicle_id = ${vehicleId}`;
  touch(vehicleId);
}
export async function deleteFine(vehicleId: number, fineId: number) {
  await requireUser();
  await sql`delete from vehicle_fines where id = ${fineId} and vehicle_id = ${vehicleId}`;
  touch(vehicleId);
}

/* ---------- History ---------- */
const eventSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose a date."),
  kind: z.string().refine((k) => k in EVENT_KINDS, "Choose what happened."),
  title: z.string().trim().min(2, "Describe what was done.").max(300),
  odometerKm: int(0, 2_000_000), cost: z.coerce.number().min(0).max(10_000_000),
});
export async function addEvent(vehicleId: number, _: VehicleState, f: FormData): Promise<VehicleState> {
  const user = await requireUser();
  const r = eventSchema.safeParse({
    date: str(f, "date"), kind: str(f, "kind"), title: str(f, "title"), odometerKm: strOrNull(f, "odometerKm"), cost: strOrNull(f, "cost") ?? 0,
  });
  if (!r.success) return { error: r.error.issues[0]?.message ?? "Check the details." };
  const d = r.data;
  await sql.begin(async (tx) => {
    await tx`insert into vehicle_events ${tx({ vehicle_id: vehicleId, event_date: d.date, kind: d.kind, title: d.title, odometer_km: d.odometerKm, cost: d.cost, user_id: user.uid })}`;
    // Keep the bike's reading current when a newer one is recorded.
    if (d.odometerKm != null) await tx`update vehicles set odometer_km = ${d.odometerKm}, updated_at = now() where id = ${vehicleId} and coalesce(odometer_km, 0) < ${d.odometerKm}`;
  });
  touch(vehicleId);
  return { ok: "Added to history.", key: Date.now() };
}
export async function deleteEvent(vehicleId: number, eventId: number) {
  await requireUser();
  await sql`delete from vehicle_events where id = ${eventId} and vehicle_id = ${vehicleId}`;
  touch(vehicleId);
}

/* ---------- Previous owners ---------- */
const ownerSchema = z.object({
  ownerNo: z.coerce.number().int().min(1).max(20), name: z.string().trim().min(2, "Enter the owner's name.").max(120),
  phone: text(20), fromDate: date, toDate: date, note: text(200),
});
export async function addOwner(vehicleId: number, _: VehicleState, f: FormData): Promise<VehicleState> {
  await requireUser();
  const r = ownerSchema.safeParse({
    ownerNo: strOrNull(f, "ownerNo"), name: str(f, "name"), phone: str(f, "phone"),
    fromDate: strOrNull(f, "fromDate"), toDate: strOrNull(f, "toDate"), note: str(f, "note"),
  });
  if (!r.success) return { error: r.error.issues[0]?.message ?? "Check the owner details." };
  const d = r.data;
  if (d.fromDate && d.toDate && d.toDate < d.fromDate) return { error: "The “till” date is before the “from” date." };
  await sql`insert into vehicle_owners ${sql({ vehicle_id: vehicleId, owner_no: d.ownerNo, name: d.name, phone: d.phone, from_date: d.fromDate, to_date: d.toDate, note: d.note })}`;
  touch(vehicleId);
  return { ok: "Owner added.", key: Date.now() };
}
export async function deleteOwner(vehicleId: number, ownerId: number) {
  await requireUser();
  await sql`delete from vehicle_owners where id = ${ownerId} and vehicle_id = ${vehicleId}`;
  touch(vehicleId);
}

/* ---------- Status & sale ---------- */
export async function setVehicleStatus(vehicleId: number, status: "in_stock" | "reserved" | "in_service") {
  await requireUser();
  await sql.begin(async (tx) => {
    const [v] = await tx<{ status: string }[]>`select status from vehicles where id = ${vehicleId} for update`;
    await tx`update vehicles set status = ${status}, sold_price = null, sold_on = null, sold_to = '', sold_phone = '', sold_payment_mode = '',
             sold_address = '', sold_id_proof = '',
             exchange_reg_no = '', exchange_make = '', exchange_model = '', exchange_year = null,
             exchange_value = null, exchange_vehicle_id = null, exchange_balance_mode = '', updated_at = now()
             where id = ${vehicleId}`;
    // Undoing a sale cancels its invoice; the number stays used so the series has no gaps.
    if (v?.status === "sold") {
      await tx`update vehicle_invoices set status = 'cancelled', cancel_reason = 'Sale undone'
               where vehicle_id = ${vehicleId} and kind = 'sale' and status = 'issued'`;
    }
  });
  touch(vehicleId);
}

/** Fields printed on a sale invoice or purchase receipt, besides the names and money. */
const docFields = {
  time: z.string().regex(/^\d{2}:\d{2}$/, "Choose the time."),
  address: text(300), idProof: text(60),
  odometerKm: int(0, 2_000_000),
  papers: z.array(z.string().refine((k) => DOC_CHECKLIST.some((x) => x.key === k))).max(DOC_CHECKLIST.length),
  notes: text(300),
};
const optNum = () => z.union([z.literal(""), z.coerce.number().min(0)]).transform((v) => (v === "" ? null : Number(v))).nullable().optional();
const financeFields = {
  buyerFinanceId: z.union([z.literal(""), z.coerce.number().int().positive()]).transform((v) => (v === "" ? null : Number(v))).nullable().optional(),
  buyerFinanceName: text(120),
  buyerDownPayment: optNum(),
  buyerDownPaymentMode: text(30),
  buyerDownPaymentSplits: z.array(z.object({ mode: z.string(), amount: z.number().nonnegative() })).nullable().optional(),
  buyerTenureMonths: z.union([z.literal(""), z.coerce.number().int().min(1).max(120)]).transform((v) => (v === "" ? null : Number(v))).nullable().optional(),
  buyerEmiAmount: optNum(),
  buyerDocCharge: optNum(),
  buyerProcessingFee: optNum(),
  buyerInterestRate: optNum(),
  buyerRateType: z.enum(["reducing", "flat"]).optional().default("reducing"),
  buyerRoundTo: z.union([z.literal(""), z.coerce.number().int().min(0).max(10000)]).transform((v) => (v === "" ? 0 : Number(v))).optional(),
};
const docFieldValues = (f: FormData) => ({
  time: str(f, "time"), address: str(f, "address"), idProof: str(f, "idProof"), odometerKm: strOrNull(f, "odometerKm"),
  papers: [...new Set(f.getAll("papers").map(String))], notes: str(f, "docNotes"),
  buyerFinanceId: str(f, "buyerFinanceId"), buyerFinanceName: str(f, "buyerFinanceName"),
  buyerDownPayment: str(f, "buyerDownPayment"),
  buyerDownPaymentMode: str(f, "buyerDownPaymentMode") || "Cash",
  buyerDownPaymentSplits: (() => {
    const modes = f.getAll("downPayMode").map(String);
    const amounts = f.getAll("downPayAmount").map(Number);
    const pairs = modes.map((mode, i) => ({ mode, amount: amounts[i] ?? 0 })).filter((s) => s.amount > 0);
    return pairs.length > 0 ? pairs : null;
  })(),
  buyerTenureMonths: str(f, "buyerTenureMonths"),
  buyerEmiAmount: str(f, "buyerEmiAmount"),
  buyerDocCharge: str(f, "buyerDocCharge"), buyerProcessingFee: str(f, "buyerProcessingFee"),
  buyerInterestRate: str(f, "buyerInterestRate"),
  buyerRateType: str(f, "buyerRateType") || "reducing",
  buyerRoundTo: str(f, "buyerRoundTo") || "0",
});

const saleSchema = z.object({
  price: z.coerce.number().positive("Enter the selling price.").max(100_000_000),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose the sale date."),
  buyer: z.string().trim().min(2, "Enter the buyer's name.").max(120), phone: text(20),
  mode: z.string().refine((m) => BIKE_PAYMENT_MODES.includes(m), "Choose how the buyer paid."),
  exchangeRegNo: text(20), exchangeMake: text(60), exchangeModel: text(80),
  exchangeYear: z.union([z.literal(""), z.coerce.number().int().min(1950).max(new Date().getFullYear() + 1)])
    .transform((v) => (v === "" ? null : Number(v))).nullable().optional(),
  exchangeValue: z.union([z.literal(""), z.coerce.number().min(0)])
    .transform((v) => (v === "" ? null : Number(v))).nullable().optional(),
  exchangeBalanceMode: text(20),
  amountPaidNow: z.union([z.literal(""), z.coerce.number().min(0)])
    .transform((v) => (v === "" ? null : Number(v))).nullable().optional(),
  dueDate: date,
  returnCredit: z.union([z.literal(""), z.coerce.number().min(0)])
    .transform((v) => (v === "" ? null : Number(v))).nullable().optional(),
  returnReceiptId: z.union([z.literal(""), z.coerce.number().int().positive()])
    .transform((v) => (v === "" ? null : Number(v))).nullable().optional(),
  ...docFields, ...financeFields,
});
/** Marks the bike sold and issues its numbered sale invoice in the same step. */
export async function markSold(vehicleId: number, _: VehicleState, f: FormData): Promise<VehicleState> {
  const user = await requireUser();
  const r = saleSchema.safeParse({
    price: strOrNull(f, "price"), date: str(f, "date"), buyer: str(f, "buyer"), phone: str(f, "phone"), mode: str(f, "mode"),
    exchangeRegNo: str(f, "exchangeRegNo"), exchangeMake: str(f, "exchangeMake"), exchangeModel: str(f, "exchangeModel"),
    exchangeYear: strOrNull(f, "exchangeYear"), exchangeValue: strOrNull(f, "exchangeValue"),
    exchangeBalanceMode: str(f, "exchangeBalanceMode"),
    amountPaidNow: strOrNull(f, "amountPaidNow"), dueDate: strOrNull(f, "dueDate"),
    returnCredit: strOrNull(f, "returnCredit"), returnReceiptId: strOrNull(f, "returnReceiptId"),
    ...docFieldValues(f),
  });
  if (!r.success) return { error: r.error.issues[0]?.message ?? "Check the sale details." };
  const d = r.data;
  const payModes = f.getAll("payMode").map(String).filter(Boolean);
  const payAmounts = f.getAll("payAmount").map((a) => parseFloat(String(a)) || 0);
  const validSplits = payModes.map((mode, i) => ({ mode, amount: payAmounts[i] ?? 0 })).filter((s) => s.amount > 0);
  let doc: { id: number; doc_no: string };
  try {
    const isExchange = d.mode === "Exchange" && d.exchangeRegNo && d.exchangeValue != null;
    const exchBalanceMode = isExchange && payModes.length > 0 ? payModes[0] : d.exchangeBalanceMode;
    doc = await sql.begin(async (tx) => {
      // If exchange deal, create the received bike as a new inventory record.
      let exchangeVehicleId: number | null = null;
      if (isExchange) {
        const reg = normalizeReg(d.exchangeRegNo);
        const [exv] = await tx<{ id: number }[]>`
          insert into vehicles (reg_no, make, model, status, purchase_price, purchase_date, purchased_from, branch_id, updated_at)
          values (${reg}, ${d.exchangeMake}, ${d.exchangeModel}, 'in_stock',
                  ${d.exchangeValue ?? null}, ${d.date}, ${d.buyer}, ${user.branchId ?? 1}, now())
          on conflict (reg_no) do update set make = excluded.make, model = excluded.model,
            status = 'in_stock', purchase_price = excluded.purchase_price,
            purchase_date = excluded.purchase_date, purchased_from = excluded.purchased_from, updated_at = now()
          returning id`;
        exchangeVehicleId = exv.id;
        await tx`insert into vehicle_events ${tx({ vehicle_id: exv.id, event_date: d.date, kind: "purchase", title: `Received in exchange for bike sold to ${d.buyer}`, cost: 0, user_id: user.uid })}`;
      }
      await tx`update vehicles set status = 'sold', sold_price = ${d.price}, sold_on = ${d.date}, sold_to = ${d.buyer}, sold_phone = ${d.phone},
               sold_payment_mode = ${d.mode}, sold_address = ${d.address}, sold_id_proof = ${d.idProof},
               exchange_reg_no = ${isExchange ? normalizeReg(d.exchangeRegNo) : ""},
               exchange_make = ${isExchange ? d.exchangeMake : ""},
               exchange_model = ${isExchange ? d.exchangeModel : ""},
               exchange_year = ${(isExchange && d.exchangeYear) ? d.exchangeYear : null},
               exchange_value = ${isExchange ? (d.exchangeValue ?? null) : null},
               exchange_vehicle_id = ${exchangeVehicleId},
               exchange_balance_mode = ${isExchange ? exchBalanceMode : ""},
               odometer_km = greatest(coalesce(odometer_km, 0), coalesce(${d.odometerKm}::int, 0)), updated_at = now()
               where id = ${vehicleId}`;
      await tx`insert into vehicle_events ${tx({ vehicle_id: vehicleId, event_date: d.date, kind: "sale", title: isExchange ? `Sold to ${d.buyer} · exchange + ${exchBalanceMode || "cash"}` : `Sold to ${d.buyer} · paid by ${d.mode}`, cost: 0, user_id: user.uid })}`;
      const exchangeMakeModel = isExchange ? [d.exchangeMake, d.exchangeModel].filter(Boolean).join(" ") : "";
      const newDoc = await issueVehicleDoc(tx, {
        vehicleId, kind: "sale", date: d.date, time: d.time, partyName: d.buyer, partyPhone: d.phone, partyAddress: d.address,
        partyIdProof: d.idProof, paymentMode: d.mode, odometerKm: d.odometerKm, papers: d.papers, notes: d.notes, userId: user.uid,
        buyerFinanceId: d.buyerFinanceId, buyerFinanceName: d.buyerFinanceName,
        buyerDownPayment: d.buyerDownPayment,
        buyerDownPaymentMode: d.buyerDownPaymentSplits && d.buyerDownPaymentSplits.length > 1 ? "Multiple" : (d.buyerDownPaymentSplits?.[0]?.mode ?? d.buyerDownPaymentMode),
        buyerDownPaymentSplits: d.buyerDownPaymentSplits,
        buyerTenureMonths: d.buyerTenureMonths, buyerEmiAmount: d.buyerEmiAmount,
        buyerDocCharge: d.buyerDocCharge, buyerProcessingFee: d.buyerProcessingFee,
        buyerInterestRate: d.buyerInterestRate, buyerRateType: d.buyerRateType, buyerRoundTo: d.buyerRoundTo,
        exchangeRegNo: isExchange ? normalizeReg(d.exchangeRegNo) : "",
        exchangeMakeModel, exchangeYear: isExchange ? d.exchangeYear : null,
        exchangeValue: isExchange ? d.exchangeValue : null, exchangeBalanceMode: isExchange ? exchBalanceMode : "",
        amountPaidNow: (() => {
          if (isExchange) {
            const splitTotal = validSplits.reduce((s, v) => s + v.amount, 0);
            return splitTotal > 0 ? splitTotal : null;
          }
          return d.amountPaidNow ?? null;
        })(),
        dueAmount: (() => {
          if (isExchange) {
            const cashBalance = d.price - (d.exchangeValue ?? 0);
            const splitTotal = validSplits.reduce((s, v) => s + v.amount, 0);
            return splitTotal > 0 && splitTotal < cashBalance ? cashBalance - splitTotal : null;
          }
          if (d.amountPaidNow == null) return null;
          return d.amountPaidNow < d.price ? d.price - d.amountPaidNow : null;
        })(),
        dueDate: d.dueDate ?? null,
        returnCredit: d.returnCredit ?? null,
        returnReceiptId: d.returnReceiptId ?? null,
      });
      if (validSplits.length > 0) {
        await tx`insert into vehicle_invoice_payments ${tx(
          validSplits.map((s, i) => ({ invoice_id: newDoc.id, mode: s.mode, amount: s.amount, sort_order: i }))
        )}`;
      }
      return newDoc;
    });
  } catch (e) {
    if (e instanceof DocError) return { error: e.message };
    console.error(e);
    return { error: "Could not save the sale. Please try again." };
  }
  audit("vehicle", "sell", `Sold vehicle ${vehicleId} to ${d.buyer} for ₹${d.price.toLocaleString("en-IN")}`,
    { entityId: vehicleId, userId: user.uid, userName: user.name });
  touch(vehicleId);
  // Straight to the new invoice, ready to print or share. (redirect() must run outside the try.)
  redirect(`/vehicles/${vehicleId}/documents/${doc.id}?new=1`);
}

/* ---------- Sale invoices and purchase receipts ---------- */
const docSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose the date."),
  party: z.string().trim().min(2, "Enter the name.").max(120), phone: text(20),
  mode: text(20),
  ...docFields, ...financeFields,
});

/** Issues a sale invoice (for a bike sold before invoices existed) or a purchase receipt from the previous owner. */
export async function createVehicleDoc(vehicleId: number, kind: VehicleDocKind, _: VehicleState, f: FormData): Promise<VehicleState> {
  const user = await requireUser();
  const r = docSchema.safeParse({ date: str(f, "date"), party: str(f, "party"), phone: str(f, "phone"), mode: str(f, "mode"), ...docFieldValues(f) });
  if (!r.success) return { error: r.error.issues[0]?.message ?? "Check the details." };
  const d = r.data;

  // Sale invoice: payment mode splits (same-day, multiple modes)
  const payModes = f.getAll("payMode").map(String).filter(Boolean);
  const payAmounts = f.getAll("payAmount").map((a) => parseFloat(String(a)) || 0);
  const validSplits = payModes.map((mode, i) => ({ mode, amount: payAmounts[i] ?? 0 })).filter((s) => s.amount > 0);

  // Purchase receipt: installment payments to seller (each with its own date)
  const purModes = f.getAll("purMode").map(String).filter(Boolean);
  const purAmounts = f.getAll("purAmount").map((a) => parseFloat(String(a)) || 0);
  const purDates = f.getAll("purDate").map(String);
  const validPurPayments = purModes
    .map((mode, i) => ({ mode, amount: purAmounts[i] ?? 0, paid_on: purDates[i] || d.date }))
    .filter((p) => p.amount > 0);
  const initialPaid = validPurPayments.reduce((s, p) => s + p.amount, 0);

  let doc: { id: number; doc_no: string };
  try {
    doc = await sql.begin(async (tx) => {
      const [open] = await tx<{ doc_no: string }[]>`
        select doc_no from vehicle_invoices where vehicle_id = ${vehicleId} and kind = ${kind} and status = 'issued' limit 1`;
      if (open) throw new DocError(`${open.doc_no} is already issued for this bike. Cancel it first to issue a new one.`);
      if (kind === "purchase") {
        // Remember the seller's details on the bike too.
        await tx`update vehicles set owner_id_proof = ${d.idProof},
                 owner_address = case when owner_address = '' then ${d.address} else owner_address end, updated_at = now()
                 where id = ${vehicleId}`;
      } else {
        await tx`update vehicles set sold_address = ${d.address}, sold_id_proof = ${d.idProof}, updated_at = now() where id = ${vehicleId}`;
      }
      const newDoc = await issueVehicleDoc(tx, {
        vehicleId, kind, date: d.date, time: d.time, partyName: d.party, partyPhone: d.phone, partyAddress: d.address,
        partyIdProof: d.idProof, paymentMode: d.mode, odometerKm: d.odometerKm, papers: d.papers, notes: d.notes, userId: user.uid,
        // Pass initial paid amount for purchase receipts so paid_amount reflects partial payment.
        amountPaidNow: kind === "purchase" && initialPaid > 0 ? initialPaid : undefined,
        buyerFinanceId: d.buyerFinanceId, buyerFinanceName: d.buyerFinanceName,
        buyerDownPayment: d.buyerDownPayment,
        buyerDownPaymentMode: d.buyerDownPaymentSplits && d.buyerDownPaymentSplits.length > 1 ? "Multiple" : (d.buyerDownPaymentSplits?.[0]?.mode ?? d.buyerDownPaymentMode),
        buyerDownPaymentSplits: d.buyerDownPaymentSplits,
        buyerTenureMonths: d.buyerTenureMonths, buyerEmiAmount: d.buyerEmiAmount,
        buyerDocCharge: d.buyerDocCharge, buyerProcessingFee: d.buyerProcessingFee,
        buyerInterestRate: d.buyerInterestRate, buyerRateType: d.buyerRateType, buyerRoundTo: d.buyerRoundTo,
      });
      if (validSplits.length > 0) {
        await tx`insert into vehicle_invoice_payments ${tx(
          validSplits.map((s, i) => ({ invoice_id: newDoc.id, mode: s.mode, amount: s.amount, sort_order: i }))
        )}`;
      }
      if (kind === "purchase" && validPurPayments.length > 0) {
        await tx`insert into purchase_payments ${tx(
          validPurPayments.map((p) => ({ invoice_id: newDoc.id, mode: p.mode, amount: p.amount, paid_on: p.paid_on, user_id: user.uid, is_initial: true }))
        )}`;
      }
      return newDoc;
    });
  } catch (e) {
    if (e instanceof DocError) return { error: e.message };
    console.error(e);
    return { error: "Could not issue the document. Please try again." };
  }
  audit("invoice", "create", `Issued ${kind} document ${doc.doc_no} for vehicle ${vehicleId}`,
    { entityId: doc.id, userId: user.uid, userName: user.name });
  touch(vehicleId);
  redirect(`/vehicles/${vehicleId}/documents/${doc.id}?new=1`);
}

/** Owner only. The document keeps its number and shows CANCELLED. */
export async function editVehiclePaymentSplit(vehicleId: number, docId: number, splits: { mode: string; amount: number }[]): Promise<VehicleState> {
  const user = await requireUser("owner");
  try {
    await updateVehiclePaymentSplit(docId, splits);
    audit("invoice", "edit_payment", `Updated payment split for invoice ${docId} (vehicle ${vehicleId})`,
      { entityId: docId, userId: user.uid, userName: user.name });
    revalidatePath(`/vehicles/${vehicleId}/documents/${docId}`);
    return { ok: "Payment updated." };
  } catch (e) {
    if (e instanceof DocError) return { error: e.message };
    console.error(e);
    return { error: "Could not save. Please try again." };
  }
}

export async function cancelVehicleDoc(vehicleId: number, docId: number, reason: string): Promise<VehicleState> {
  const user = await requireUser("owner");
  await sql`update vehicle_invoices set status = 'cancelled', cancel_reason = ${reason.trim().slice(0, 200) || "Cancelled"}
            where id = ${docId} and vehicle_id = ${vehicleId} and status = 'issued'`;
  audit("invoice", "cancel", `Cancelled invoice ${docId} for vehicle ${vehicleId}${reason ? `: ${reason.trim().slice(0, 80)}` : ""}`,
    { entityId: docId, userId: user.uid, userName: user.name });
  touch(vehicleId);
  revalidatePath(`/vehicles/${vehicleId}/documents/${docId}`);
  return { ok: "Cancelled." };
}

/** Super admin only. Permanently removes a vehicle document from the database. */
export async function deleteVehicleDocAction(vehicleId: number, docId: number): Promise<VehicleState> {
  const user = await requireUser("super_admin");
  try {
    await hardDeleteVehicleDoc(docId);
    audit("invoice", "delete", `Permanently deleted vehicle doc ${docId} for vehicle ${vehicleId}`,
      { entityId: docId, userId: user.uid, userName: user.name });
    revalidatePath("/", "layout");
    redirect(`/vehicles/${vehicleId}`);
  } catch (e) {
    if (e instanceof Error && e.message === "NEXT_REDIRECT") throw e;
    return { error: "Could not delete the document. Please try again." };
  }
}

export async function deleteVehicle(vehicleId: number): Promise<VehicleState> {
  const user = await requireUser("owner");
  const [doc] = await sql<{ doc_no: string }[]>`select doc_no from vehicle_invoices where vehicle_id = ${vehicleId} limit 1`;
  if (doc) return { error: `This bike has invoices or receipts (${doc.doc_no}), so it can't be deleted. Issued documents are kept for your records.` };
  const [v] = await sql<{ reg_no: string }[]>`select reg_no from vehicles where id = ${vehicleId}`;
  await sql`delete from vehicles where id = ${vehicleId}`;
  audit("vehicle", "delete", `Deleted vehicle ${v?.reg_no ?? vehicleId}`,
    { entityId: vehicleId, userId: user.uid, userName: user.name });
  revalidatePath("/vehicles");
  redirect("/vehicles?deleted=1");
}

/* ---------- Photos ---------- */
const PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp"];
/** One photo per call (the browser resizes it first), so uploads stay well under the request size limit. */
export async function uploadPhoto(vehicleId: number, f: FormData): Promise<VehicleState> {
  const user = await requireUser();
  const photo = f.get("photo"), thumb = f.get("thumb");
  const kind = str(f, "kind");
  if (!(photo instanceof File) || !(thumb instanceof File) || !photo.size) return { error: "Choose a photo." };
  if (!(kind in PHOTO_KINDS)) return { error: "Choose what the photo shows." };
  if (!PHOTO_TYPES.includes(photo.type)) return { error: "Only JPG, PNG or WebP photos." };
  if (photo.size > 2_000_000 || thumb.size > 200_000) return { error: "That photo is too large even after shrinking. Try another." };
  if (kind === "owner") await sql`delete from vehicle_photos where vehicle_id = ${vehicleId} and kind = 'owner'`; // one owner photo
  await sql`insert into vehicle_photos ${sql({
    vehicle_id: vehicleId, kind, caption: str(f, "caption").trim().slice(0, 120), mime: photo.type,
    data: Buffer.from(await photo.arrayBuffer()), thumb: Buffer.from(await thumb.arrayBuffer()), user_id: user.uid,
  })}`;
  touch(vehicleId);
  return { ok: "Photo added." };
}
export async function deletePhoto(vehicleId: number, photoId: number) {
  await requireUser();
  await sql`delete from vehicle_photos where id = ${photoId} and vehicle_id = ${vehicleId}`;
  touch(vehicleId);
}

/* ---------- Parts condition & warranty ---------- */
const partSchema = z.object({
  part: z.string().trim().min(2, "Choose or type the part.").max(80),
  status: z.enum(["ok", "damaged", "repaired", "replaced"]),
  detail: text(200), changedOn: date, odometerKm: int(0, 2_000_000),
  cost: z.coerce.number().min(0).max(10_000_000), warrantyTill: date,
});
const partValues = (f: FormData) => ({
  part: str(f, "part"), status: str(f, "status") || "ok", detail: str(f, "detail"), changedOn: strOrNull(f, "changedOn"),
  odometerKm: strOrNull(f, "odometerKm"), cost: strOrNull(f, "cost") ?? 0, warrantyTill: strOrNull(f, "warrantyTill"),
});

/** Repaired/replaced parts go into the history too, which is where their cost is counted. */
async function partEvent(tx: Tx, vehicleId: number, userId: number, d: z.infer<typeof partSchema>) {
  if (d.status !== "repaired" && d.status !== "replaced") return null;
  const [e] = await tx<{ id: number }[]>`insert into vehicle_events ${tx({
    vehicle_id: vehicleId, event_date: d.changedOn ?? new Date().toISOString().slice(0, 10), kind: d.status === "replaced" ? "parts" : "repair",
    title: `${d.part} ${d.status}${d.detail ? ` – ${d.detail}` : ""}${d.warrantyTill ? ` (warranty till ${dateLabel(d.warrantyTill)})` : ""}`,
    odometer_km: d.odometerKm, cost: d.cost, user_id: userId,
  })} returning id`;
  return e.id;
}

export async function addPart(vehicleId: number, _: VehicleState, f: FormData): Promise<VehicleState> {
  const user = await requireUser();
  const r = partSchema.safeParse(partValues(f));
  if (!r.success) return { error: r.error.issues[0]?.message ?? "Check the part details." };
  const d = r.data;
  await sql.begin(async (tx) => {
    const eventId = await partEvent(tx, vehicleId, user.uid, d);
    await tx`insert into vehicle_parts ${tx({
      vehicle_id: vehicleId, part: d.part, status: d.status, detail: d.detail, changed_on: d.changedOn, odometer_km: d.odometerKm,
      cost: d.cost, warranty_till: d.warrantyTill, event_id: eventId,
    })}`;
  });
  touch(vehicleId);
  return { ok: `${d.part} saved.`, key: Date.now() };
}

/** A damaged part that has now been repaired or replaced. */
export async function fixPart(vehicleId: number, partId: number, _: VehicleState, f: FormData): Promise<VehicleState> {
  const user = await requireUser();
  const [cur] = await sql<{ part: string }[]>`select part from vehicle_parts where id = ${partId} and vehicle_id = ${vehicleId}`;
  if (!cur) return { error: "This part was removed." };
  const r = partSchema.safeParse({ ...partValues(f), part: cur.part });
  if (!r.success) return { error: r.error.issues[0]?.message ?? "Check the details." };
  const d = r.data;
  await sql.begin(async (tx) => {
    const eventId = await partEvent(tx, vehicleId, user.uid, d);
    await tx`update vehicle_parts set status = ${d.status}, detail = ${d.detail}, changed_on = ${d.changedOn}, odometer_km = ${d.odometerKm},
             cost = ${d.cost}, warranty_till = ${d.warrantyTill}, event_id = coalesce(${eventId}, event_id), updated_at = now()
             where id = ${partId}`;
  });
  touch(vehicleId);
  return { ok: "Updated." };
}

export async function deletePart(vehicleId: number, partId: number) {
  await requireUser();
  await sql.begin(async (tx) => {
    const [p] = await tx<{ event_id: number | null }[]>`delete from vehicle_parts where id = ${partId} and vehicle_id = ${vehicleId} returning event_id`;
    if (p?.event_id) await tx`delete from vehicle_events where id = ${p.event_id}`;
  });
  touch(vehicleId);
}

/* ---------- Pending dues ---------- */

export async function addDueNoteAction(vehicleId: number, invoiceId: number, _: VehicleState, f: FormData): Promise<VehicleState> {
  const user = await requireUser();
  const note = String(f.get("note") ?? "").trim().slice(0, 500);
  if (!note) return { error: "Enter a note." };
  await addDueNote(invoiceId, note, user.uid);
  audit("invoice", "note", `Added follow-up note on invoice ${invoiceId}`,
    { entityId: invoiceId, userId: user.uid, userName: user.name });
  touch(vehicleId);
  revalidatePath(`/vehicles/${vehicleId}/documents/${invoiceId}`);
  return { ok: "Note added.", key: Date.now() };
}

export async function markDueReceivedAction(vehicleId: number, invoiceId: number) {
  const user = await requireUser();
  await markDueReceived(invoiceId);
  audit("invoice", "due_received", `Marked due amount received for invoice ${invoiceId}`,
    { entityId: invoiceId, userId: user.uid, userName: user.name });
  touch(vehicleId);
  revalidatePath(`/vehicles/${vehicleId}/documents/${invoiceId}`);
  revalidatePath("/collections");
}

export async function recordDuePaymentAction(vehicleId: number, invoiceId: number, _: VehicleState, f: FormData): Promise<VehicleState> {
  const user = await requireUser();
  const collectedOn = String(f.get("collectedOn") ?? "").trim();
  if (!collectedOn || !/^\d{4}-\d{2}-\d{2}$/.test(collectedOn)) return { error: "Select a payment date." };

  const modes = f.getAll("duePayMode").map(String);
  const amounts = f.getAll("duePayAmount").map(Number);
  const splits = modes.map((mode, i) => ({ mode, amount: amounts[i] ?? 0 })).filter((s) => s.amount > 0);
  if (!splits.length) return { error: "Enter at least one payment amount." };

  await recordDuePayment(invoiceId, splits, collectedOn, user.uid);
  audit("invoice", "due_payment", `Recorded due payment on invoice ${invoiceId}`,
    { entityId: invoiceId, userId: user.uid, userName: user.name });
  touch(vehicleId);
  revalidatePath(`/vehicles/${vehicleId}/documents/${invoiceId}`);
  revalidatePath("/collections");
  return { ok: "Payment recorded.", key: Date.now() };
}

/* ---------- Bike return ---------- */

const returnSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose the return date."),
  returnValue: z.coerce.number().positive("Enter the return value.").max(100_000_000),
  refundMode: text(30),
  notes: text(300),
});

export async function processReturnAction(
  vehicleId: number,
  originalInvoiceId: number,
  _: VehicleState,
  f: FormData,
): Promise<VehicleState & { docNo?: string; receiptId?: number }> {
  const user = await requireUser("owner");
  const r = returnSchema.safeParse({
    date: str(f, "returnDate"),
    returnValue: strOrNull(f, "returnValue"),
    refundMode: str(f, "refundMode") || "Cash",
    notes: str(f, "returnNotes"),
  });
  if (!r.success) return { error: r.error.issues[0]?.message ?? "Check the return details." };
  const d = r.data;

  const deductionReasons = f.getAll("dedReason").map(String);
  const deductionAmounts = f.getAll("dedAmount").map((a) => parseFloat(String(a)) || 0);
  const deductions = deductionReasons
    .map((reason, i) => ({ reason: reason.trim(), amount: deductionAmounts[i] ?? 0 }))
    .filter((x) => x.reason && x.amount > 0);
  const totalDeductions = deductions.reduce((s, x) => s + x.amount, 0);
  const netRefund = d.returnValue - totalDeductions;
  if (netRefund < 0) return { error: "Deductions can't exceed the return value." };

  try {
    const [inv] = await sql<{ id: number; status: string; kind: string; party_name: string; party_phone: string }[]>`
      select id, status, kind, party_name, party_phone from vehicle_invoices where id = ${originalInvoiceId} and vehicle_id = ${vehicleId}`;
    if (!inv) return { error: "Invoice not found." };
    if (inv.status !== "issued") return { error: "Only an active (issued) sale invoice can be returned." };
    if (inv.kind !== "sale") return { error: "Only sale invoices can be returned." };

    const [existingReturn] = await sql<{ id: number }[]>`
      select id from vehicle_return_receipts where original_invoice_id = ${originalInvoiceId} and status = 'issued' limit 1`;
    if (existingReturn) return { error: "A return receipt already exists for this invoice." };

    const [vehicle] = await sql<{ branch_id: number | null }[]>`select branch_id from vehicles where id = ${vehicleId}`;

    const receipt = await sql.begin(async (tx) => {
      const rec = await issueReturnReceipt(tx, {
        originalInvoiceId, vehicleId,
        date: d.date, partyName: inv.party_name, partyPhone: inv.party_phone,
        returnValue: d.returnValue, deductions, netRefund,
        refundMode: d.refundMode, notes: d.notes,
        branchId: vehicle?.branch_id ?? null, userId: user.uid,
      });
      await tx`update vehicles set status = 'in_stock', updated_at = now() where id = ${vehicleId}`;
      await tx`insert into vehicle_events ${tx({
        vehicle_id: vehicleId, event_date: d.date, kind: "purchase",
        title: `Returned by ${inv.party_name} · ${rec.doc_no}`,
        cost: 0, user_id: user.uid,
      })}`;
      return rec;
    });
    audit("invoice", "return", `Return receipt ${receipt.doc_no} issued for invoice ${originalInvoiceId}`,
      { entityId: originalInvoiceId, userId: user.uid, userName: user.name });
    touch(vehicleId);
    revalidatePath(`/vehicles/${vehicleId}/documents/${originalInvoiceId}`);
    return { ok: `Return receipt ${receipt.doc_no} issued. Vehicle is back in stock.`, docNo: receipt.doc_no, receiptId: receipt.id };
  } catch (e) {
    console.error(e);
    return { error: "Could not process the return. Please try again." };
  }
}

/** Records an additional payment to the seller on a purchase receipt. */
export async function recordPurchasePaymentAction(vehicleId: number, invoiceId: number, _: VehicleState, f: FormData): Promise<VehicleState & { key?: number }> {
  const user = await requireUser();
  const modes = f.getAll("purPayMode").map(String).filter(Boolean);
  const amounts = f.getAll("purPayAmount").map((a) => parseFloat(String(a)) || 0);
  const dateVal = String(f.get("purPayDate") ?? "");
  const notes = String(f.get("purPayNotes") ?? "");
  if (!dateVal || !/^\d{4}-\d{2}-\d{2}$/.test(dateVal)) return { error: "Choose a payment date." };
  const rows = modes.map((mode, i) => ({ mode, amount: amounts[i] ?? 0 })).filter((r) => r.amount > 0);
  if (rows.length === 0) return { error: "Enter an amount greater than zero." };

  const [inv] = await sql<{ price: number; paid_amount: number; status: string; kind: string }[]>`
    select price::float as price, paid_amount::float as paid_amount, status, kind
    from vehicle_invoices where id = ${invoiceId}`;
  if (!inv || inv.kind !== "purchase") return { error: "Purchase receipt not found." };
  if (inv.status === "cancelled") return { error: "Cannot record payment on a cancelled receipt." };

  const [{ total_paid }] = await sql<{ total_paid: number }[]>`
    select coalesce(sum(amount), 0)::float as total_paid from purchase_payments where invoice_id = ${invoiceId}`;
  const remaining = inv.price - (total_paid ?? 0);
  const newTotal = rows.reduce((s, r) => s + r.amount, 0);
  if (newTotal > remaining + 0.01) return { error: `Payment of ₹${newTotal.toLocaleString("en-IN")} exceeds the balance owed of ₹${remaining.toLocaleString("en-IN")}.` };

  await sql.begin(async (tx) => {
    await tx`insert into purchase_payments ${tx(
      rows.map((r) => ({ invoice_id: invoiceId, mode: r.mode, amount: r.amount, paid_on: dateVal, user_id: user.uid, notes }))
    )}`;
    // Keep paid_amount on the invoice in sync so the printed receipt shows the running total.
    await tx`update vehicle_invoices set paid_amount = paid_amount + ${newTotal} where id = ${invoiceId}`;
  });
  audit("invoice", "purchase_payment", `Recorded purchase payment on receipt ${invoiceId}`,
    { entityId: invoiceId, userId: user.uid, userName: user.name });
  revalidatePath(`/vehicles/${vehicleId}/documents/${invoiceId}`);
  return { ok: `Payment of ₹${newTotal.toLocaleString("en-IN")} recorded.`, key: Date.now() };
}
