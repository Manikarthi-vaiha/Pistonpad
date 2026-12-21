import "server-only";
import type { TransactionSql } from "postgres";
import { sql } from "./db";
import { financialYear } from "./format";
import { DOC_CHECKLIST, formatReg } from "./regno";
import { rupeesInWords } from "./words";

type Tx = TransactionSql<Record<string, unknown>>;
export type VehicleDocKind = "sale" | "purchase";

export const DOC_TITLES: Record<VehicleDocKind, string> = { sale: "Bike sale invoice", purchase: "Bike purchase receipt" };
const SERIES: Record<VehicleDocKind, string> = { sale: "BS", purchase: "BP" };

/** Standard wording printed on every document. */
const SALE_TERMS = [
  "The buyer has inspected and test-ridden the vehicle and buys it in its present condition.",
  "From the date and time of delivery shown above, the buyer is responsible for the vehicle, including traffic fines, accidents, insurance and any legal matter.",
  "Traffic fines or legal matters from before the delivery time remain the seller's responsibility.",
  "The buyer will complete the RC transfer at the RTO within 14 days, using the signed Form 29 and Form 30 handed over.",
];
const PURCHASE_DECLARATIONS = [
  "I am the registered owner of this vehicle and have the full right to sell it.",
  "Apart from any loan stated above, the vehicle has no loan, hypothecation or other claim against it.",
  "All traffic fines, accidents and legal matters up to the date and time of handover above are my responsibility.",
  "I will sign Form 29 and Form 30 and give any help needed to transfer the RC.",
];

/** The bike's identity, frozen onto the document when it is issued. */
export type BikeSnapshot = {
  reg_no: string; make: string; model: string; variant: string; mfg_year: number | null; reg_date: string | null;
  colour: string; fuel: string; engine_cc: number | null; chassis_no: string; engine_no: string; owner_count: number;
  insurance_company: string; insurance_policy_no: string; insurance_valid_till: string | null;
};

export type VehicleDocInput = {
  vehicleId: number; kind: VehicleDocKind; date: string; time: string;
  partyName: string; partyPhone: string; partyAddress: string; partyIdProof: string;
  paymentMode: string; odometerKm: number | null; papers: string[]; notes: string; userId: number;
  // Buyer's finance details (sale only)
  buyerFinanceId?: number | null; buyerFinanceName?: string;
  buyerDownPayment?: number | null; buyerDownPaymentMode?: string;
  buyerDownPaymentSplits?: { mode: string; amount: number }[] | null;
  buyerTenureMonths?: number | null; buyerEmiAmount?: number | null;
  buyerDocCharge?: number | null; buyerProcessingFee?: number | null;
  buyerInterestRate?: number | null; buyerRateType?: string; buyerRoundTo?: number;
  // Exchange deal (sale only)
  exchangeRegNo?: string; exchangeMakeModel?: string; exchangeYear?: number | null;
  exchangeValue?: number | null; exchangeBalanceMode?: string;
  // Partial payment / credit sale (sale only)
  amountPaidNow?: number | null; dueAmount?: number | null; dueDate?: string | null;
  // Return credit (applied when a customer returns an old bike and buys a new one)
  returnCredit?: number | null; returnReceiptId?: number | null;
};

/** "2026-10-23" + "16:35" in Indian time. */
export const handoverTimestamp = (date: string, time: string) => `${date}T${/^\d{2}:\d{2}$/.test(time) ? time : "12:00"}:00+05:30`;

/**
 * Issues the next numbered document for a bike inside the caller's transaction. Amounts come from the bike
 * record (what was paid, the sale price and any seller's loan), so the document always matches the books.
 */
export async function issueVehicleDoc(tx: Tx, input: VehicleDocInput) {
  const [v] = await tx<(BikeSnapshot & {
    purchase_price: number | null; sold_price: number | null; loan_status: string; loan_paid_by: string;
    loan_closure_amount: number | null; hypothecation: string;
  })[]>`
    select reg_no, make, model, variant, mfg_year, to_char(reg_date, 'YYYY-MM-DD') as reg_date, colour, fuel, engine_cc,
           chassis_no, engine_no, owner_count, insurance_company, insurance_policy_no,
           to_char(insurance_valid_till, 'YYYY-MM-DD') as insurance_valid_till,
           purchase_price, sold_price, loan_status, loan_paid_by, loan_closure_amount, hypothecation
    from vehicles where id = ${input.vehicleId} for update`;
  if (!v) throw new DocError("This bike no longer exists.");

  const hasLoan = v.loan_status !== "none" && Number(v.loan_closure_amount ?? 0) > 0;
  const loan = hasLoan ? Number(v.loan_closure_amount) : 0;
  let price: number, paid: number;
  if (input.kind === "sale") {
    if (v.sold_price == null) throw new DocError("Mark the bike as sold first.");
    price = Number(v.sold_price);
    // A loan the buyer clears goes straight to the financier, so the shop receives that much less.
    paid = v.loan_paid_by === "buyer" ? price - loan : price;
  } else {
    if (v.purchase_price == null) throw new DocError("Enter what you paid for the bike (Edit → Prices) first.");
    const fullPurchasePrice = Number(v.purchase_price);
    // Allow partial initial payment (rest tracked in purchase_payments table).
    paid = input.amountPaidNow != null && input.amountPaidNow >= 0 && input.amountPaidNow <= fullPurchasePrice
      ? input.amountPaidNow
      : fullPurchasePrice;
    // When the shop or the next buyer clears the seller's loan, the deal was worth paid + loan.
    price = fullPurchasePrice + (hasLoan && (v.loan_paid_by === "shop" || v.loan_paid_by === "buyer") ? loan : 0);
  }

  const series = SERIES[input.kind];
  const fy = financialYear(new Date(input.date + "T00:00:00"));
  const [{ last_seq }] = await tx<{ last_seq: number }[]>`
    insert into vehicle_doc_counters (series, fy, last_seq) values (${series}, ${fy}, 1)
    on conflict (series, fy) do update set last_seq = vehicle_doc_counters.last_seq + 1
    returning last_seq`;
  const bike: BikeSnapshot = {
    reg_no: v.reg_no, make: v.make, model: v.model, variant: v.variant, mfg_year: v.mfg_year, reg_date: v.reg_date, colour: v.colour,
    fuel: v.fuel, engine_cc: v.engine_cc, chassis_no: v.chassis_no, engine_no: v.engine_no, owner_count: v.owner_count,
    insurance_company: v.insurance_company, insurance_policy_no: v.insurance_policy_no, insurance_valid_till: v.insurance_valid_till,
  };
  const [doc] = await tx<{ id: number; doc_no: string }[]>`
    insert into vehicle_invoices ${tx({
      vehicle_id: input.vehicleId, kind: input.kind, doc_no: `${series}/${fy}/${String(last_seq).padStart(4, "0")}`, fy, seq: last_seq,
      doc_date: input.date, handover_at: handoverTimestamp(input.date, input.time),
      party_name: input.partyName, party_phone: input.partyPhone, party_address: input.partyAddress, party_id_proof: input.partyIdProof,
      price, paid_amount: paid, loan_amount: loan, loan_payer: hasLoan ? v.loan_paid_by : "", loan_financier: hasLoan ? v.hypothecation : "",
      payment_mode: input.paymentMode, odometer_km: input.odometerKm, bike: tx.json(bike), papers: input.papers, notes: input.notes,
      user_id: input.userId,
      buyer_finance_id: input.buyerFinanceId ?? null,
      buyer_finance_name: input.buyerFinanceName ?? "",
      buyer_down_payment: input.buyerDownPayment ?? null,
      buyer_down_payment_mode: input.buyerDownPaymentMode ?? "Cash",
      buyer_down_payment_splits: input.buyerDownPaymentSplits?.length ? tx.json(input.buyerDownPaymentSplits) : null,
      buyer_tenure_months: input.buyerTenureMonths ?? null,
      buyer_emi_amount: input.buyerEmiAmount ?? null,
      buyer_doc_charge: input.buyerDocCharge ?? null,
      buyer_processing_fee: input.buyerProcessingFee ?? null,
      buyer_interest_rate: input.buyerInterestRate ?? null,
      buyer_rate_type: input.buyerRateType ?? "reducing",
      buyer_round_to: input.buyerRoundTo ?? 0,
      exchange_reg_no: input.exchangeRegNo ?? "",
      exchange_make_model: input.exchangeMakeModel ?? "",
      exchange_year: input.exchangeYear ?? null,
      exchange_value: input.exchangeValue ?? null,
      exchange_balance_mode: input.exchangeBalanceMode ?? "",
      amount_paid_now: input.amountPaidNow ?? null,
      due_amount: input.dueAmount ?? null,
      due_date: input.dueDate ?? null,
      return_credit: input.returnCredit ?? null,
      return_receipt_id: input.returnReceiptId ?? null,
    })}
    returning id, doc_no`;
  return doc;
}

export class DocError extends Error {}

export type VehicleDoc = {
  id: number; vehicle_id: number; kind: VehicleDocKind; doc_no: string; doc_date: string; handover_at: Date;
  party_name: string; party_phone: string; party_address: string; party_id_proof: string;
  price: number; paid_amount: number; loan_amount: number; loan_payer: string; loan_financier: string;
  payment_mode: string; odometer_km: number | null; bike: BikeSnapshot; papers: string[]; notes: string;
  status: "issued" | "cancelled"; cancel_reason: string; created_by: string | null;
  buyer_finance_id: number | null; buyer_finance_name: string;
  buyer_down_payment: number | null; buyer_down_payment_mode: string; buyer_down_payment_splits: { mode: string; amount: number }[] | null;
  buyer_tenure_months: number | null; buyer_emi_amount: number | null;
  buyer_interest_rate: number | null; buyer_rate_type: string; buyer_round_to: number;
  buyer_doc_charge: number | null; buyer_processing_fee: number | null;
  exchange_reg_no: string; exchange_make_model: string; exchange_year: number | null;
  exchange_value: number | null; exchange_balance_mode: string;
  amount_paid_now: number | null; due_amount: number | null; due_date: string | null; due_received_on: string | null;
  return_credit: number | null; return_receipt_id: number | null;
};
export type DocShop = {
  shop_name: string; address: string; phone: string; email: string; gstin: string; logo: Buffer | null; logo_type: string | null; logo_version: number;
};

export type PurchasePayment = { id: number; mode: string; amount: number; paid_on: string; user_name: string | null; notes: string };

export async function loadVehicleDoc(id: number) {
  const [[doc], [shopRow], splits, purchasePayments] = await Promise.all([
    sql<VehicleDoc[]>`
      select d.*, to_char(d.doc_date, 'YYYY-MM-DD') as doc_date, u.name as created_by
      from vehicle_invoices d left join users u on u.id = d.user_id where d.id = ${id}`,
    sql<(DocShop & { branch_id: number | null; branch_has_logo: boolean; branch_logo_version: number })[]>`
      select s.shop_name,
             coalesce(nullif(b.address,''), s.address) as address,
             coalesce(nullif(b.phone,''), s.phone) as phone,
             coalesce(nullif(b.email,''), s.email) as email,
             s.gstin,
             coalesce(b.logo, s.logo) as logo,
             coalesce(b.logo_type, s.logo_type) as logo_type,
             case when b.logo is not null then b.logo_version else s.logo_version end as logo_version,
             v.branch_id,
             b.logo is not null as branch_has_logo,
             b.logo_version as branch_logo_version
      from settings s
      left join vehicle_invoices d on d.id = ${id}
      left join vehicles v on v.id = d.vehicle_id
      left join branches b on b.id = v.branch_id
      where s.id = 1`,
    sql<{ mode: string; amount: number }[]>`
      select mode, amount::float as amount from vehicle_invoice_payments
      where invoice_id = ${id} order by sort_order`,
    sql<PurchasePayment[]>`
      select p.id, p.mode, p.amount::float as amount, to_char(p.paid_on, 'YYYY-MM-DD') as paid_on,
             u.name as user_name, p.notes
      from purchase_payments p left join users u on u.id = p.user_id
      where p.invoice_id = ${id} order by p.paid_on, p.id`,
  ]);
  if (!doc || !shopRow) return null;
  const { branch_id, branch_has_logo, branch_logo_version, ...shop } = shopRow;
  const logo_url = branch_has_logo
    ? `/api/shop-logo?branch=${branch_id}&v=${branch_logo_version}`
    : shop.logo ? `/api/shop-logo?v=${shop.logo_version}` : null;
  return { doc, shop, logo_url, splits, purchasePayments };
}

/**
 * Replaces the payment split on a bike invoice.
 * Splits must sum to the amount already collected (sum of existing splits, or
 * amount_paid_now / buyer_down_payment / price as fallback for older records).
 */
export async function updateVehiclePaymentSplit(docId: number, splits: { mode: string; amount: number }[]) {
  if (!splits.length) throw new DocError("Add at least one payment row.");
  return sql.begin(async (tx) => {
    const [doc] = await tx<{ status: string; payment_mode: string; amount_paid_now: number | null; buyer_down_payment: number | null; price: number }[]>`
      select status, payment_mode, amount_paid_now, buyer_down_payment, price
      from vehicle_invoices where id = ${docId} for update`;
    if (!doc) throw new DocError("Document not found.");
    if (doc.status === "cancelled") throw new DocError("Cannot edit a cancelled document.");

    // Expected = sum of existing splits, or fallback to the appropriate column
    const existing = await tx<{ total: number }[]>`
      select coalesce(sum(amount), 0) as total from vehicle_invoice_payments where invoice_id = ${docId}`;
    const existingTotal = Number(existing[0]?.total ?? 0);
    const expected = existingTotal > 0
      ? existingTotal
      : doc.amount_paid_now != null ? Number(doc.amount_paid_now)
      : doc.buyer_down_payment != null ? Number(doc.buyer_down_payment)
      : Number(doc.price);

    const splitTotal = splits.reduce((s, r) => s + r.amount, 0);
    if (Math.abs(splitTotal - expected) > 0.01)
      throw new DocError(`Split total ${splitTotal.toFixed(2)} must equal the amount paid ${expected.toFixed(2)}.`);

    await tx`delete from vehicle_invoice_payments where invoice_id = ${docId}`;
    for (const [i, s] of splits.entries()) {
      await tx`insert into vehicle_invoice_payments (invoice_id, mode, amount, sort_order)
               values (${docId}, ${s.mode}, ${s.amount}, ${i})`;
    }
    const newMode = splits.length === 1 ? splits[0].mode : "Multiple";
    await tx`update vehicle_invoices set payment_mode = ${newMode} where id = ${docId}`;
  });
}

/** Permanently erases a vehicle invoice and its related notes from the database. */
export async function hardDeleteVehicleDoc(docId: number) {
  const [doc] = await sql<{ id: number }[]>`select id from vehicle_invoices where id = ${docId}`;
  if (!doc) throw new Error("Document not found.");
  await sql`delete from vehicle_invoices where id = ${docId}`;
}

export async function vehicleDocsFor(vehicleId: number) {
  return sql<{ id: number; kind: VehicleDocKind; doc_no: string; doc_date: string; party_name: string; price: number; status: string }[]>`
    select id, kind, doc_no, to_char(doc_date, 'YYYY-MM-DD') as doc_date, party_name, price, status
    from vehicle_invoices where vehicle_id = ${vehicleId} order by id desc`;
}

/* ---------- One description of the document, rendered both as the web page and as the PDF ---------- */

const money = (n: number) => `₹${Number(n).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const day = (d: string) => {
  if (!d) return "";
  const dt = new Date(d + "T00:00:00");
  return isNaN(dt.getTime()) ? "" : dt.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
};
const dayTime = (d: Date) => new Date(d).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" });

export type DocParty = { role: string; name: string; lines: string[] };
export type DocModel = {
  title: string; no: string; date: string; cancelled: boolean; cancelReason: string;
  handover: [string, string];
  seller: DocParty; buyer: DocParty;
  plate: string;
  vehicle: [string, string][];
  money: [string, string][];
  total: [string, string];
  words: string;
  papers: { title: string; items: string[] };
  terms: { title: string; items: string[] };
  notes: string;
  signatures: [{ label: string; name: string }, { label: string; name: string }];
  shop: { name: string; address: string; contact: string; gstin: string };
};

export function buildDocModel(doc: VehicleDoc, shop: DocShop, splits: { mode: string; amount: number }[] = [], duePayments: DuePayment[] = []): DocModel {
  const b = doc.bike;
  const sale = doc.kind === "sale";
  const shopParty: DocParty = {
    role: sale ? "Seller" : "Buyer", name: shop.shop_name,
    lines: [shop.address, [shop.phone && `Ph: ${shop.phone}`, shop.email].filter(Boolean).join(" · "), shop.gstin && `GSTIN: ${shop.gstin}`].filter(Boolean) as string[],
  };
  const other: DocParty = {
    role: sale ? "Buyer" : "Seller (registered owner)", name: doc.party_name,
    lines: [doc.party_address, doc.party_phone && `Ph: ${doc.party_phone}`, doc.party_id_proof && `ID proof: ${doc.party_id_proof}`].filter(Boolean) as string[],
  };

  const vehicle: [string, string][] = ([
    ["Make and model", [b.make, b.model, b.variant].filter(Boolean).join(" ")],
    ["Year of manufacture", b.mfg_year ? String(b.mfg_year) : ""],
    ["Registration date", b.reg_date ? day(b.reg_date) : ""],
    ["Chassis number", b.chassis_no],
    ["Engine number", b.engine_no],
    ["Colour", b.colour],
    ["Fuel · engine", [b.fuel, b.engine_cc ? `${b.engine_cc} cc` : ""].filter(Boolean).join(" · ")],
    [sale ? "Odometer at delivery" : "Odometer at handover", doc.odometer_km != null ? `${doc.odometer_km.toLocaleString("en-IN")} km` : ""],
    ["Owners so far (as per RC)", b.owner_count ? String(b.owner_count) : ""],
    ["Insurance", [b.insurance_company, b.insurance_policy_no && `Policy ${b.insurance_policy_no}`, b.insurance_valid_till && `valid till ${day(b.insurance_valid_till)}`].filter(Boolean).join(" · ")],
  ] as [string, string][]).filter(([, v]) => v);

  const fin = doc.loan_financier || "the financier";
  const buyerFin = doc.buyer_finance_name || "the finance company";
  const rows: [string, string][] = [];
  const hasBuyerFinance = sale && doc.buyer_down_payment != null && Number(doc.buyer_down_payment) >= 0;
  if (sale) {
    rows.push(["Sale price", money(doc.price)]);
    if (hasBuyerFinance) {
      const remainingLoan = doc.price - Number(doc.buyer_down_payment);
      const docCharge = doc.buyer_doc_charge != null ? Number(doc.buyer_doc_charge) : 0;
      const processingFee = doc.buyer_processing_fee != null ? Number(doc.buyer_processing_fee) : 0;
      const totalLoan = remainingLoan + docCharge + processingFee;
      const dpSplits = doc.buyer_down_payment_splits;
      if (dpSplits && dpSplits.length > 1) {
        for (const s of dpSplits) rows.push([`Down payment by buyer (${s.mode})`, money(s.amount)]);
      } else {
        rows.push([`Down payment by buyer (${doc.buyer_down_payment_mode || "Cash"})`, money(Number(doc.buyer_down_payment))]);
      }
      rows.push([`Remaining loan (financed by ${buyerFin})`, money(remainingLoan)]);
      if (docCharge > 0)
        rows.push([`Documentation charge (paid to ${buyerFin})`, money(docCharge)]);
      if (processingFee > 0)
        rows.push([`Processing fee (paid to ${buyerFin})`, money(processingFee)]);
      if (docCharge > 0 || processingFee > 0)
        rows.push([`Total loan amount (financed by ${buyerFin})`, money(totalLoan)]);
      if (doc.buyer_tenure_months) {
        const emiStr = doc.buyer_emi_amount ? `EMI ≈ ${money(doc.buyer_emi_amount)}/month · ` : "";
        rows.push([`Loan tenure (interest on total loan)`, `${doc.buyer_tenure_months} months · ${emiStr}${doc.buyer_tenure_months} instalments`]);
      }
    } else if (doc.loan_amount > 0 && doc.loan_payer === "buyer") {
      rows.push([`Paid by the buyer directly to ${fin} (closing the earlier owner's loan)`, money(doc.loan_amount)]);
      rows.push([`Paid to ${shop.shop_name}`, money(doc.paid_amount)]);
    }
  } else {
    if (doc.loan_amount > 0 && doc.loan_payer === "shop") {
      rows.push(["Paid to the seller", money(doc.paid_amount)]);
      rows.push([`Paid by the shop to ${fin} to close the seller's loan`, money(doc.loan_amount)]);
    } else if (doc.loan_amount > 0 && doc.loan_payer === "buyer") {
      rows.push(["Paid to the seller", money(doc.paid_amount)]);
      rows.push([`Seller's loan with ${fin}, to be cleared by the shop's buyer`, money(doc.loan_amount)]);
    } else {
      rows.push(["Paid to the seller", money(doc.paid_amount)]);
    }
  }
  const hasReturnCredit = sale && doc.return_credit != null && Number(doc.return_credit) > 0;
  const hasExchange = sale && doc.exchange_value != null && Number(doc.exchange_value) > 0;
  const hasPartial = sale && doc.amount_paid_now != null && doc.due_amount != null && Number(doc.due_amount) > 0;
  if (hasReturnCredit) {
    rows.push([`Return credit applied`, `− ${money(Number(doc.return_credit))}`]);
    const rcBalance = doc.price - Number(doc.return_credit);
    if (rcBalance > 0) {
      if (splits.length > 1) {
        for (const s of splits) rows.push([s.mode, money(Number(s.amount))]);
      } else if (splits.length === 1) {
        rows.push([`Balance paid by buyer (${splits[0].mode})`, money(Number(splits[0].amount))]);
      } else if (doc.payment_mode) {
        rows.push([`Balance paid by buyer (${doc.payment_mode})`, money(rcBalance)]);
      }
    }
  } else if (hasExchange) {
    const exDesc = [doc.exchange_make_model, doc.exchange_reg_no, doc.exchange_year ? `(${doc.exchange_year})` : ""].filter(Boolean).join(" · ");
    rows.push([`Exchange allowance (${exDesc})`, `− ${money(Number(doc.exchange_value))}`]);
    const balance = doc.price - Number(doc.exchange_value);
    if (balance > 0) {
      const paidNow = doc.amount_paid_now != null ? Number(doc.amount_paid_now) : null;
      const dueAmt = doc.due_amount != null ? Number(doc.due_amount) : null;
      const isPartialExchange = paidNow != null && dueAmt != null && dueAmt > 0 && paidNow < balance;
      if (isPartialExchange) {
        const modeLabel = splits.length > 0 ? splits[0].mode : (doc.exchange_balance_mode || "Cash");
        rows.push([`Paid now (${modeLabel})`, money(paidNow!)]);
        const dueDateStr = doc.due_date ? day(doc.due_date) : "";
        const dueLabel = dueDateStr ? `Balance due from buyer (by ${dueDateStr})` : "Balance due from buyer";
        rows.push([dueLabel, money(dueAmt!)]);
      } else if (splits.length > 1) {
        for (const s of splits) rows.push([s.mode, money(Number(s.amount))]);
      } else {
        rows.push([`Balance paid by ${splits[0]?.mode || doc.exchange_balance_mode || "buyer"}`, money(balance)]);
      }
    }
  } else if (hasPartial) {
    rows.push([`Paid now (${doc.payment_mode || "Cash"})`, money(Number(doc.amount_paid_now))]);
    const dueDateFmt = doc.due_date ? day(doc.due_date) : "";
    const dueLabel2 = dueDateFmt ? `Balance due from buyer (by ${dueDateFmt})` : "Balance due from buyer";
    rows.push([dueLabel2, money(Number(doc.due_amount))]);
    if (duePayments.length > 0) {
      for (const p of duePayments) {
        rows.push([`Collected (${p.mode}) on ${day(p.collected_on)}`, money(Number(p.amount))]);
      }
    }
    if (doc.due_received_on) {
      rows.push([`Fully received on ${day(doc.due_received_on)}`, "✓"]);
    }
  } else if (!hasBuyerFinance && (doc.payment_mode || splits.length > 0)) {
    if (splits.length > 1) {
      for (const s of splits) rows.push([`${sale ? "Paid by" : "Paid to the seller by"} ${s.mode}`, money(Number(s.amount))]);
    } else if (splits.length === 1) {
      rows.push([sale ? "Paid by" : "Paid to the seller by", splits[0].mode]);
    } else if (doc.payment_mode) {
      rows.push([sale ? "Paid by" : "Paid to the seller by", doc.payment_mode]);
    }
  }
  const loanNote = !sale && doc.loan_amount > 0 && doc.loan_payer === "owner"
    ? `The seller will close the loan with ${fin} (${money(doc.loan_amount)}) and hand over the NOC.` : "";

  const labels = new Map(DOC_CHECKLIST.map((d) => [d.key, d.label]));
  return {
    title: DOC_TITLES[doc.kind],
    no: doc.doc_no,
    date: day(doc.doc_date),
    cancelled: doc.status === "cancelled",
    cancelReason: doc.cancel_reason,
    handover: [sale ? "Date and time of delivery" : "Date and time of handover", dayTime(doc.handover_at)],
    seller: sale ? shopParty : other,
    buyer: sale ? other : shopParty,
    plate: formatReg(b.reg_no),
    vehicle,
    money: rows,
    total: [sale ? "Total sale value" : "Total deal value", money(doc.price)],
    words: rupeesInWords(Number(doc.price)),
    papers: { title: sale ? "Papers handed over to the buyer" : "Papers received from the seller", items: doc.papers.map((k) => labels.get(k) ?? k) },
    terms: sale ? { title: "Terms of sale", items: SALE_TERMS } : { title: "Seller's declaration", items: PURCHASE_DECLARATIONS },
    notes: [loanNote, doc.notes].filter(Boolean).join(" "),
    signatures: sale
      ? [{ label: "Buyer's signature", name: doc.party_name }, { label: `For ${shop.shop_name}`, name: "Authorised signatory" }]
      : [{ label: "Seller's signature", name: doc.party_name }, { label: `For ${shop.shop_name}`, name: "Authorised signatory" }],
    shop: { name: shop.shop_name, address: shop.address, contact: [shop.phone && `Ph: ${shop.phone}`, shop.email].filter(Boolean).join(" · "), gstin: shop.gstin },
  };
}

/* ---------- Pending dues ---------- */

export type DueNote = { id: number; note: string; created_at: Date; user_name: string | null };

export async function getDueNotes(invoiceId: number): Promise<DueNote[]> {
  return sql<DueNote[]>`
    select n.id, n.note, n.created_at, u.name as user_name
    from vehicle_due_notes n left join users u on u.id = n.user_id
    where n.invoice_id = ${invoiceId} order by n.created_at asc`;
}

export async function addDueNote(invoiceId: number, note: string, userId: number) {
  await sql`insert into vehicle_due_notes ${sql({ invoice_id: invoiceId, note, user_id: userId })}`;
}

export async function markDueReceived(invoiceId: number, date?: string) {
  if (date) {
    await sql`update vehicle_invoices set due_received_on = ${date}::date where id = ${invoiceId}`;
  } else {
    await sql`update vehicle_invoices set due_received_on = current_date where id = ${invoiceId}`;
  }
}

export type DuePayment = {
  id: number;
  mode: string;
  amount: number;
  collected_on: string;
  user_name: string | null;
  created_at: string;
};

export async function getDuePayments(invoiceId: number): Promise<DuePayment[]> {
  return sql<DuePayment[]>`
    select p.id, p.mode, p.amount, to_char(p.collected_on, 'YYYY-MM-DD') as collected_on,
           u.name as user_name, to_char(p.created_at, 'YYYY-MM-DD') as created_at
    from vehicle_due_payments p
    left join users u on u.id = p.user_id
    where p.invoice_id = ${invoiceId}
    order by p.collected_on asc, p.created_at asc`;
}

export async function recordDuePayment(
  invoiceId: number,
  splits: { mode: string; amount: number }[],
  collectedOn: string,
  userId: number,
) {
  if (!splits.length) throw new Error("No payment splits provided");
  await sql.begin(async (tx) => {
    for (const s of splits) {
      await tx`insert into vehicle_due_payments ${tx({ invoice_id: invoiceId, mode: s.mode, amount: s.amount, collected_on: collectedOn, user_id: userId })}`;
    }
    // Check if full due_amount is now covered
    const [{ total_collected }] = await tx<{ total_collected: number }[]>`
      select coalesce(sum(amount), 0) as total_collected from vehicle_due_payments where invoice_id = ${invoiceId}`;
    const [inv] = await tx<{ due_amount: number }[]>`select due_amount from vehicle_invoices where id = ${invoiceId}`;
    if (Number(total_collected) >= Number(inv.due_amount)) {
      await tx`update vehicle_invoices set due_received_on = ${collectedOn}::date where id = ${invoiceId}`;
    }
  });
}

export type PendingDue = {
  invoice_id: number; vehicle_id: number; doc_no: string; doc_date: string;
  party_name: string; party_phone: string;
  due_amount: number; due_date: string | null;
  reg_no: string; bike_name: string;
  latest_note: string | null; latest_note_at: Date | null;
};

export async function getPendingDues(): Promise<PendingDue[]> {
  return sql<PendingDue[]>`
    select d.id as invoice_id, d.vehicle_id, d.doc_no, to_char(d.doc_date, 'YYYY-MM-DD') as doc_date,
           d.party_name, d.party_phone, d.due_amount, to_char(d.due_date, 'YYYY-MM-DD') as due_date,
           d.bike->>'reg_no' as reg_no,
           trim(concat_ws(' ', d.bike->>'make', d.bike->>'model', d.bike->>'variant')) as bike_name,
           (select n.note from vehicle_due_notes n where n.invoice_id = d.id order by n.created_at desc limit 1) as latest_note,
           (select n.created_at from vehicle_due_notes n where n.invoice_id = d.id order by n.created_at desc limit 1) as latest_note_at
    from vehicle_invoices d
    where d.kind = 'sale' and d.status = 'issued'
      and d.due_amount > 0 and d.due_received_on is null
    order by d.due_date asc nulls last, d.doc_date asc`;
}

export type VehicleDocRow = {
  id: number; vehicle_id: number; kind: VehicleDocKind; doc_no: string; doc_date: string; party_name: string; party_phone: string;
  price: number; status: string; reg_no: string; bike_name: string;
  due_amount: number | null; due_date: string | null; due_received_on: string | null;
};

/**
 * All bike documents, newest first. Searches the details printed on the documents themselves (person's name and
 * phone, document number, vehicle number, bike), so a cancelled invoice or an RC-spelling of a name is still found.
 */
export async function searchVehicleDocs(f: { q?: string; kind?: string; status?: string; from?: string; to?: string; limit?: number; balanceDue?: boolean }) {
  const limit = Math.min(f.limit ?? 200, 500);
  const conds = [sql`true`];
  const words = (f.q ?? "").toLowerCase().trim().split(/\s+/).filter(Boolean).slice(0, 6);
  if (words.length) {
    const hay = sql`lower(d.doc_no || ' ' || d.party_name || ' ' || d.party_phone || ' ' || (d.bike->>'reg_no') || ' ' || (d.bike->>'make') || ' ' || (d.bike->>'model'))`;
    const all = words.map((w) => sql`${hay} like ${"%" + w.replace(/[\\%_]/g, "\\$&") + "%"}`).reduce((a, c) => sql`${a} and ${c}`);
    // "TN 76 AB 1234" typed with spaces still finds the stored TN76AB1234.
    const reg = words.join("").toUpperCase().replace(/[^A-Z0-9]/g, "");
    conds.push(reg.length >= 4 ? sql`((${all}) or (d.bike->>'reg_no') like ${"%" + reg + "%"})` : all);
  }
  if (f.kind === "sale" || f.kind === "purchase") conds.push(sql`d.kind = ${f.kind}`);
  if (f.status === "issued" || f.status === "cancelled") conds.push(sql`d.status = ${f.status}`);
  if (f.balanceDue) conds.push(sql`d.due_amount > 0 and d.due_received_on is null and d.status = 'issued'`);
  if (f.from) conds.push(sql`d.doc_date >= ${f.from}`);
  if (f.to) conds.push(sql`d.doc_date <= ${f.to}`);
  const where = conds.reduce((a, c) => sql`${a} and ${c}`);
  const [rows, [totals]] = await Promise.all([
    sql<VehicleDocRow[]>`
      select d.id, d.vehicle_id, d.kind, d.doc_no, to_char(d.doc_date, 'YYYY-MM-DD') as doc_date, d.party_name, d.party_phone,
             d.price, d.status, d.bike->>'reg_no' as reg_no,
             trim(concat_ws(' ', d.bike->>'make', d.bike->>'model', d.bike->>'variant')) as bike_name,
             d.due_amount, to_char(d.due_date, 'YYYY-MM-DD') as due_date, d.due_received_on
      from vehicle_invoices d where ${where}
      order by d.doc_date desc, d.id desc limit ${limit + 1}`,
    sql<{ n: number; sales: number; sales_n: number; purchases: number; purchases_n: number }[]>`
      select count(*)::int as n,
             coalesce(sum(price) filter (where kind = 'sale' and status = 'issued'), 0) as sales,
             count(*) filter (where kind = 'sale' and status = 'issued')::int as sales_n,
             coalesce(sum(price) filter (where kind = 'purchase' and status = 'issued'), 0) as purchases,
             count(*) filter (where kind = 'purchase' and status = 'issued')::int as purchases_n
      from vehicle_invoices d where ${where}`,
  ]);
  return { rows: rows.slice(0, limit), more: rows.length > limit, totals };
}
