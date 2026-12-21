"use client";

import { useActionState, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { Ban, Check, CheckCircle2, FileDown, Loader2, MessageCircle, Pencil, Plus, Printer, RotateCcw, Share2, Trash2, X } from "lucide-react";
import { DatePicker } from "@/components/DatePicker";
import { Button, ConfirmDialog, cx, Field, Input, Notice, Select } from "@/components/ui";
import { BIKE_PAYMENT_MODES } from "@/lib/expenses";
import { isoDate, rupees } from "@/lib/format";
import type { Financier } from "@/lib/financiers";
import type { DueNote, DuePayment } from "@/lib/vehicle-docs";
import { DOC_CHECKLIST } from "@/lib/regno";
import { addDueNoteAction, cancelVehicleDoc, createVehicleDoc, deleteVehicleDocAction, editVehiclePaymentSplit, markDueReceivedAction, processReturnAction, recordDuePaymentAction, recordPurchasePaymentAction, type VehicleState } from "../actions";
import { acceptDecimal, onDecimalKeyDown } from "@/lib/decimal-input";
import { PaymentSplitsInput as SharedPaymentSplitsInput, BIKE_SPLIT_MODES, BILL_SPLIT_MODES } from "@/components/PaymentSplitsInput";

const EDIT_SPLIT_MODES = ["Cash", "UPI", "Card", "Bank", "Cheque"] as const;
type SplitRow = { key: number; mode: string; amount: string };
const PURCHASE_PAY_MODES = ["Cash", "UPI", "Bank", "Cheque", "Card"] as const;
type PurPayRow = { key: number; date: string; mode: string; amount: string };
import { PhoneInput } from "@/lib/phone-input";
import { KmInput } from "@/lib/km-input";
import { NameWithTitleInput } from "@/lib/name-with-title-input";

/** Tap to tick the papers handed over (sale) or received (purchase). Starts with the papers the shop holds. */
export function PapersPicker({ initial, label }: { initial: string[]; label: string }) {
  const [on, setOn] = useState(new Set(initial));
  const toggle = (k: string) => setOn((s) => { const n = new Set(s); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  return (
    <fieldset className="flex flex-col gap-1.5">
      <legend className="mb-1.5 text-[13px] font-medium text-ink-2">{label} <span className="font-normal text-ink-3">· {on.size}</span></legend>
      <div className="flex flex-wrap gap-1.5">
        {DOC_CHECKLIST.map((d) => (
          <button key={d.key} type="button" aria-pressed={on.has(d.key)} onClick={() => toggle(d.key)}
            className={cx("inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[12px] font-medium transition-colors",
              on.has(d.key) ? "border-primary bg-primary text-primary-ink" : "border-line-2 bg-surface text-ink-2 hover:border-ink-3 hover:text-ink")}>
            {on.has(d.key) ? <Check className="h-3 w-3" /> : null}{d.label}
          </button>
        ))}
      </div>
      {[...on].map((k) => <input key={k} type="hidden" name="papers" value={k} />)}
    </fieldset>
  );
}

/** Fields printed on the document besides names and money: time, address, ID proof, km, papers, note. */
export function DocFields({ who, nowTime, odometerKm, papers, address = "", idProof = "", papersLabel }: {
  who: string; nowTime: string; odometerKm: number | null; papers: string[]; address?: string; idProof?: string; papersLabel: string;
}) {
  return (
    <>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Time" hint="When the bike changed hands"><Input name="time" type="time" defaultValue={nowTime} required /></Field>
        <Field label="Odometer"><KmInput name="odometerKm" defaultValue={odometerKm ?? ""} /></Field>
        <Field label={`${who} address`} className="col-span-2"><Input name="address" defaultValue={address} /></Field>
        <Field label={`${who} ID proof`} hint="Last 4 digits are enough, e.g. Aadhaar ••••1234" className="col-span-2">
          <Input name="idProof" defaultValue={idProof} placeholder="Aadhaar ••••1234" />
        </Field>
      </div>
      <PapersPicker initial={papers} label={papersLabel} />
      <Field label="Note on the document (optional)"><Input name="docNotes" placeholder="e.g. Second key to be handed over on Monday" /></Field>
    </>
  );
}

/**
 * Finance section shown on a SALE invoice when the buyer takes a loan.
 * Total loan = (price − down payment) + doc charge + processing fee.
 * EMI interest is calculated on the total loan amount.
 */
export function FinanceSection({ financiers, salePrice }: { financiers: Financier[]; salePrice?: number }) {
  const [finId, setFinId] = useState("");
  const [downPayment, setDownPayment] = useState("");
  const [downPayNum, setDownPayNum] = useState(0);
  const [tenure, setTenure] = useState("24");
  const [docChargeInput, setDocChargeInput] = useState("");
  const [processingFeeInput, setProcessingFeeInput] = useState("");
  const [interestRate, setInterestRate] = useState("");
  const [roundTo, setRoundTo] = useState("0");

  const selectedFin = useMemo(() => financiers.find((f) => String(f.id) === finId), [financiers, finId]);
  const price = salePrice ?? 0;
  const down = parseFloat(downPayment) || 0;
  const remainingLoan = price > 0 && down >= 0 && down < price ? price - down : null;

  const docChargeNum = parseFloat(docChargeInput) || 0;
  const processingFeeNum = parseFloat(processingFeeInput) || 0;
  const totalLoan = remainingLoan != null ? remainingLoan + docChargeNum + processingFeeNum : null;

  const handleFinancierChange = (newId: string) => {
    setFinId(newId);
    const fin = financiers.find((f) => String(f.id) === newId);
    if (fin) {
      setDocChargeInput(fin.doc_charge != null ? String(fin.doc_charge) : "");
      const curDown = parseFloat(downPayment) || 0;
      const curRemaining = price > 0 && curDown >= 0 && curDown < price ? price - curDown : 0;
      if (fin.processing_fee_pct != null && curRemaining > 0) {
        const pf = Math.round(curRemaining * Number(fin.processing_fee_pct) / 100 * 100) / 100;
        setProcessingFeeInput(String(pf));
      } else {
        setProcessingFeeInput("");
      }
      setInterestRate(fin.interest_rate != null ? String(fin.interest_rate) : "");
      setRoundTo(String(fin.round_to ?? 0));
    } else {
      setDocChargeInput(""); setProcessingFeeInput("");
      setInterestRate(""); setRoundTo("0");
    }
  };

  const emi = useMemo(() => {
    if (!totalLoan || !interestRate || !tenure) return null;
    const rate = parseFloat(interestRate);
    if (!rate) return null;
    const n = parseInt(tenure);
    let e = (totalLoan + totalLoan * rate / 100 * n) / n;
    const rt = parseInt(roundTo) || 0;
    if (rt > 0) e = Math.ceil(e / rt) * rt;
    return Math.round(e);
  }, [totalLoan, interestRate, roundTo, tenure]);

  const fmt = (n: number) => `₹${n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

  return (
    <div className="flex flex-col gap-3 rounded-xl border border-info/40 bg-info-soft p-4">
      <p className="text-[13px] font-semibold text-info">Finance / loan details</p>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Finance company" className="col-span-2">
          <Select name="buyerFinanceId" value={finId} onChange={(e) => handleFinancierChange(e.target.value)}>
            <option value="">— Select or type below —</option>
            {financiers.filter((f) => f.active).map((f) => <option key={f.id} value={String(f.id)}>{f.name}</option>)}
          </Select>
        </Field>
        {!finId && (
          <Field label="Finance company name (free text)" className="col-span-2">
            <Input name="buyerFinanceName" placeholder="e.g. Bajaj Finance" />
          </Field>
        )}
        {finId && <input type="hidden" name="buyerFinanceName" value={selectedFin?.name ?? ""} />}
        <Field label="Down payment ₹" hint={remainingLoan != null ? `Remaining loan: ₹${remainingLoan.toLocaleString("en-IN")}` : price > 0 ? "Enter down payment" : undefined}>
          <Input name="buyerDownPayment" inputMode="decimal" value={downPayment}
            onChange={(e) => { const v = acceptDecimal(e.target.value, downPayment); setDownPayment(v); setDownPayNum(parseFloat(v) || 0); }}
            onKeyDown={onDecimalKeyDown}
            placeholder={price > 0 ? `e.g. ${Math.round(price * 0.3).toLocaleString("en-IN")}` : "0"} />
        </Field>
        <Field label="Down payment method" hint="How the buyer paid the down payment" className="col-span-2">
          <SharedPaymentSplitsInput balance={downPayNum} fieldPrefix="downPay" modes={[...BILL_SPLIT_MODES]} />
        </Field>
        <Field label="Tenure (months)" hint={emi ? `EMI ≈ ₹${emi.toLocaleString("en-IN")}/month` : undefined}>
          <Input name="buyerTenureMonths" type="number" inputMode="numeric" min="1" max="360"
            value={tenure} onChange={(e) => setTenure(e.target.value)} required placeholder="e.g. 24" />
        </Field>
        <Field label="Interest rate (%)" hint="Per month flat rate" className="col-span-2">
          <Input name="buyerInterestRate" inputMode="decimal" value={interestRate}
            onChange={(e) => setInterestRate(acceptDecimal(e.target.value, interestRate))} onKeyDown={onDecimalKeyDown} placeholder="e.g. 2" />
        </Field>
        <input type="hidden" name="buyerRateType" value="flat" />
        <Field label="Documentation charge ₹" hint="Flat fee — edit if needed">
          <Input name="buyerDocCharge" inputMode="decimal" value={docChargeInput}
            onChange={(e) => setDocChargeInput(acceptDecimal(e.target.value, docChargeInput))} onKeyDown={onDecimalKeyDown} placeholder="0" />
        </Field>
        <Field label="Processing fee ₹" hint="Flat amount — edit if needed">
          <Input name="buyerProcessingFee" inputMode="decimal" value={processingFeeInput}
            onChange={(e) => setProcessingFeeInput(acceptDecimal(e.target.value, processingFeeInput))} onKeyDown={onDecimalKeyDown} placeholder="0" />
        </Field>
        <Field label="Round EMI to nearest ₹" hint="0 = no rounding. E.g. 100 → ₹3,247 becomes ₹3,300">
          <Input name="buyerRoundTo" inputMode="numeric" value={roundTo}
            onChange={(e) => setRoundTo(e.target.value)} placeholder="0" />
        </Field>
      </div>

      {/* Total loan breakdown — shown once we have a remaining loan */}
      {totalLoan != null && totalLoan > 0 && (
        <div className="rounded-lg border border-info/30 bg-white/50 dark:bg-white/5 px-4 py-3 text-[13px]">
          <p className="mb-1.5 font-semibold text-ink-2">Total loan breakdown</p>
          <dl className="grid grid-cols-[1fr_auto] gap-x-6 gap-y-1">
            {remainingLoan != null && <>
              <dt className="text-ink-3">Remaining loan (price − down payment)</dt>
              <dd className="text-right font-semibold">{fmt(remainingLoan)}</dd>
            </>}
            {docChargeNum > 0 && <>
              <dt className="text-ink-3">Documentation charge</dt>
              <dd className="text-right font-semibold">{fmt(docChargeNum)}</dd>
            </>}
            {processingFeeNum > 0 && <>
              <dt className="text-ink-3">Processing fee</dt>
              <dd className="text-right font-semibold">{fmt(processingFeeNum)}</dd>
            </>}
            <dt className="border-t border-info/20 pt-1 font-semibold text-ink">Total loan amount</dt>
            <dd className="border-t border-info/20 pt-1 text-right font-bold text-ink">{fmt(totalLoan)}</dd>
          </dl>
          {emi && (
            <p className="mt-2 text-[12px] text-ink-3">
              Interest on total loan · EMI ≈ <b className="text-ink">₹{emi.toLocaleString("en-IN")}/month</b> for {tenure} months
            </p>
          )}
        </div>
      )}

      {/* Hidden input carries the calculated EMI to the server */}
      {emi && <input type="hidden" name="buyerEmiAmount" value={String(emi)} />}
    </div>
  );
}

/** Multi-row payment breakdown widget. Submits as payMode[] and payAmount[] arrays. */
export function PaymentSplitsInput(props: { balance: number; initialMode?: string; onModeChange?: (mode: string) => void; onTotalChange?: (total: number) => void }) {
  return <SharedPaymentSplitsInput {...props} modes={[...BIKE_SPLIT_MODES]} />;
}

/**
 * Payment mode select that also controls the FinanceSection.
 * Use this in forms that need the finance section.
 */
export function PaymentModeSelect({ defaultValue, financiers, salePrice, name = "mode", onModeChange }: {
  defaultValue?: string; financiers: Financier[]; salePrice?: number; name?: string; onModeChange?: (m: string) => void;
}) {
  const [mode, setMode] = useState(defaultValue ?? "Cash");
  const handleChange = (m: string) => { setMode(m); onModeChange?.(m); };
  return (
    <>
      <Select name={name} value={mode} onChange={(e) => handleChange(e.target.value)}>
        {BIKE_PAYMENT_MODES.map((m) => <option key={m}>{m}</option>)}
      </Select>
      {mode === "Finance" && <FinanceSection financiers={financiers} salePrice={salePrice} />}
    </>
  );
}

/** Multi-row payment-to-seller widget used on the purchase receipt form. */
export function PurchasePaymentsInput({ purchasePrice, defaultDate, onOverChange }: { purchasePrice: number; defaultDate: string; onOverChange?: (over: boolean) => void }) {
  const [rows, setRows] = useState<PurPayRow[]>([
    { key: 0, date: defaultDate, mode: "Cash", amount: String(purchasePrice) }
  ]);
  const totalPaid = rows.reduce((s, r) => s + (parseFloat(r.amount) || 0), 0);
  const balance = purchasePrice - totalPaid;
  const over = totalPaid > purchasePrice + 0.01;
  useEffect(() => { onOverChange?.(over); }, [over, onOverChange]);
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between">
        <span className="text-[13px] font-semibold text-ink-2">Payment to seller</span>
        <button type="button"
          onClick={() => setRows([...rows, { key: Date.now(), date: defaultDate, mode: "Cash", amount: "" }])}
          className="flex items-center gap-1 text-xs font-semibold text-primary hover:underline">
          <Plus className="h-3.5 w-3.5" /> Add payment
        </button>
      </div>
      {rows.map((row, i) => (
        <div key={row.key} className="flex items-end gap-2">
          <Field label="Date" className="w-36">
            <input type="date" name="purDate" value={row.date} max={isoDate()}
              onChange={(e) => setRows(rows.map((r, j) => j === i ? { ...r, date: e.target.value } : r))}
              className="h-10 w-full rounded-lg border border-line-2 bg-surface px-3 text-sm focus:border-primary focus:outline-none" />
          </Field>
          <Field label="Mode" className="w-28">
            <Select name="purMode" value={row.mode}
              onChange={(e) => setRows(rows.map((r, j) => j === i ? { ...r, mode: e.target.value } : r))}>
              {PURCHASE_PAY_MODES.map((m) => <option key={m}>{m}</option>)}
            </Select>
          </Field>
          <Field label="Amount ₹" className="flex-1">
            <Input name="purAmount" inputMode="decimal" value={row.amount}
              onChange={(e) => setRows(rows.map((r, j) => j === i ? { ...r, amount: acceptDecimal(e.target.value, r.amount) } : r))}
              onKeyDown={onDecimalKeyDown}
              placeholder={String(purchasePrice)} />
          </Field>
          {rows.length > 1 ? (
            <button type="button" onClick={() => setRows(rows.filter((_, j) => j !== i))}
              className="mb-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-line text-ink-3 hover:border-bad hover:text-bad">
              <X className="h-4 w-4" />
            </button>
          ) : null}
        </div>
      ))}
      <div className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between rounded-lg bg-surface-2 px-3 py-2 text-[13px]">
          <span className="text-ink-3">Total paid to seller</span>
          <span className={`font-semibold ${over ? "text-bad" : "text-ink"}`}>
            ₹{totalPaid.toLocaleString("en-IN")} {over ? "(exceeds price)" : ""}
          </span>
        </div>
        {balance > 0.01 && (
          <div className="flex items-center justify-between rounded-lg border border-warn/40 bg-warn-soft px-3 py-2 text-[13px]">
            <span className="font-medium text-warn">Balance owed to seller — will be tracked</span>
            <span className="font-semibold text-warn">₹{balance.toLocaleString("en-IN")}</span>
          </div>
        )}
        {over && (
          <div className="flex items-center gap-2 rounded-lg border border-bad/40 bg-bad/5 px-3 py-2 text-[13px]">
            <span className="font-medium text-bad">Total cannot exceed purchase price of ₹{purchasePrice.toLocaleString("en-IN")}</span>
          </div>
        )}
        {!over && balance <= 0.01 && (
          <div className="flex items-center justify-between rounded-lg border border-good/30 bg-good/5 px-3 py-2 text-[13px]">
            <span className="text-good font-medium">Fully paid</span>
            <span className="font-semibold text-good">₹{purchasePrice.toLocaleString("en-IN")}</span>
          </div>
        )}
      </div>
      {/* Hidden mode field for backward compat */}
      <input type="hidden" name="mode" value={rows.length === 1 ? rows[0].mode : "Multiple"} />
    </div>
  );
}

export type PurchasePaymentProp = { id: number; mode: string; amount: number; paid_on: string; user_name: string | null; notes: string };

/** Panel shown below a purchase receipt for tracking partial payments to seller. */
export function PurchasePaySection({
  vehicleId, invoiceId, purchasePrice, initialPayments,
}: {
  vehicleId: number; invoiceId: number; purchasePrice: number; initialPayments: PurchasePaymentProp[];
}) {
  const totalPaid = initialPayments.reduce((s, p) => s + Number(p.amount), 0);
  const remaining = Math.max(0, purchasePrice - totalPaid);
  const isFullyPaid = remaining < 0.01;

  const [showForm, setShowForm] = useState(false);
  const [payDate, setPayDate] = useState(isoDate());
  const [splitTotal, setSplitTotal] = useState(0);
  const [pending, startTransition] = useTransition();

  const bound = recordPurchasePaymentAction.bind(null, vehicleId, invoiceId);
  const [state, formAction] = useActionState<VehicleState & { key?: number }, FormData>(bound, {});

  const seenKey = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (state.ok && state.key !== seenKey.current) { seenKey.current = state.key; setShowForm(false); setSplitTotal(0); }
  }, [state.ok, state.key]);

  return (
    <div className="mt-4 space-y-3 rounded-xl border border-warn/40 bg-warn-soft/20 p-4">
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="text-[11px] font-medium uppercase tracking-wide text-warn">
            {isFullyPaid ? "Fully paid to seller" : "Balance owed to seller"}
          </p>
          <p className={cx("mt-0.5 text-xl font-bold tabular-nums", isFullyPaid ? "text-ink-3 line-through" : "text-warn")}>
            ₹{purchasePrice.toLocaleString("en-IN")}
          </p>
          {!isFullyPaid && (
            <p className="mt-0.5 text-[12px] text-ink-3">
              Paid: ₹{totalPaid.toLocaleString("en-IN")} · Still owed: ₹{remaining.toLocaleString("en-IN")}
            </p>
          )}
        </div>
        {!isFullyPaid && !showForm && (
          <button type="button" onClick={() => setShowForm(true)}
            className="flex shrink-0 items-center gap-1.5 rounded-lg bg-primary px-3 py-1.5 text-[13px] font-semibold text-white hover:bg-primary/90">
            <Plus className="h-3.5 w-3.5" /> Record payment
          </button>
        )}
      </div>

      {initialPayments.length > 0 && (
        <div className="space-y-1.5">
          <p className="text-[11px] font-medium uppercase tracking-wide text-ink-3">Payments to seller</p>
          {initialPayments.map((p) => (
            <div key={p.id} className="flex items-center justify-between rounded-lg bg-surface px-3 py-2 text-[13px]">
              <div>
                <p className="font-medium text-ink">{p.mode} · ₹{Number(p.amount).toLocaleString("en-IN")}</p>
                <p className="mt-0.5 text-[11px] text-ink-3">
                  {new Date(p.paid_on).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}
                  {p.user_name ? ` · ${p.user_name}` : ""}
                  {p.notes ? ` · ${p.notes}` : ""}
                </p>
              </div>
              <CheckCircle2 className="h-4 w-4 text-green-500" />
            </div>
          ))}
        </div>
      )}

      {!isFullyPaid && showForm && (
        <form action={formAction} className="space-y-3 rounded-xl border border-primary/30 bg-surface p-3">
          <p className="text-[13px] font-semibold text-ink">Record payment to seller</p>
          <div>
            <label className="mb-1 block text-[12px] font-medium text-ink-2">Payment date</label>
            <input type="date" name="purPayDate" value={payDate} max={isoDate()}
              onChange={(e) => setPayDate(e.target.value)}
              className="h-10 w-full rounded-lg border border-line-2 bg-surface px-3 text-sm focus:border-primary focus:outline-none" />
          </div>
          <SharedPaymentSplitsInput
            balance={remaining}
            fieldPrefix="purPay"
            modes={[...PURCHASE_PAY_MODES]}
            onTotalChange={setSplitTotal}
          />
          <Field label="Notes (optional)">
            <Input name="purPayNotes" placeholder="e.g. Paid via HDFC transfer" />
          </Field>
          {state.error && <p className="text-[12px] text-red-500">{state.error}</p>}
          {state.ok && <p className="text-[12px] text-green-600">{state.ok}</p>}
          <div className="flex gap-2">
            <button type="submit" disabled={pending || splitTotal <= 0}
              className="flex items-center gap-1.5 rounded-lg bg-primary px-3 py-1.5 text-[13px] font-semibold text-white disabled:opacity-60 hover:bg-primary/90">
              {pending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
              Save payment
            </button>
            <button type="button" onClick={() => setShowForm(false)}
              className="rounded-lg border border-line px-3 py-1.5 text-[13px] text-ink-2 hover:bg-surface-2">
              Cancel
            </button>
          </div>
        </form>
      )}
    </div>
  );
}

/** Issue a purchase receipt, or a sale invoice for a bike sold before invoices existed. */
export function DocForm({ vehicleId, kind, defaults, nowTime, summary, financiers, salePrice, purchasePrice }: {
  vehicleId: number; kind: "sale" | "purchase"; nowTime: string; summary: string;
  financiers: Financier[]; salePrice?: number; purchasePrice?: number;
  defaults: { date: string; party: string; phone: string; address: string; idProof: string; mode: string; odometerKm: number | null; papers: string[] };
}) {
  const [open, setOpen] = useState(false);
  const [date, setDate] = useState(defaults.date || isoDate());
  const [purOver, setPurOver] = useState(false);
  // On success the server action redirects to the new document.
  const [state, run, pending] = useActionState<VehicleState, FormData>(createVehicleDoc.bind(null, vehicleId, kind), {});
  const sale = kind === "sale";
  if (!open) {
    return <Button size="sm" variant={sale ? "primary" : "secondary"} onClick={() => setOpen(true)}>{sale ? "Create sale invoice" : "Create purchase receipt"}</Button>;
  }
  return (
    <form action={run} className="flex w-full flex-col gap-3 rounded-xl border border-line bg-surface-2/50 p-4">
      <p className="text-[13px] text-ink-2">{summary}</p>
      <div className="grid grid-cols-2 gap-3">
        <Field label={sale ? "Sale date" : "Purchase date"} className={sale ? undefined : "col-span-2"}>
          <DatePicker name="date" value={date} onChange={setDate} max={isoDate()} ariaLabel="Date" />
        </Field>
        {sale && (
          <Field label="Paid by">
            <PaymentModeSelect defaultValue={defaults.mode || "Cash"} financiers={financiers} salePrice={salePrice} />
          </Field>
        )}
        <Field label={sale ? "Buyer name" : "Seller name (as on RC)"} className="col-span-2"><NameWithTitleInput name="party" defaultValue={defaults.party} required /></Field>
        <Field label={sale ? "Buyer phone" : "Seller phone"} className="col-span-2"><PhoneInput name="phone" defaultValue={defaults.phone} /></Field>
      </div>
      <DocFields who={sale ? "Buyer" : "Seller"} nowTime={nowTime} odometerKm={defaults.odometerKm} papers={defaults.papers}
        address={defaults.address} idProof={defaults.idProof} papersLabel={sale ? "Papers handed over" : "Papers received"} />
      {!sale && purchasePrice != null && purchasePrice > 0 ? (
        <PurchasePaymentsInput purchasePrice={purchasePrice} defaultDate={date} onOverChange={setPurOver} />
      ) : !sale ? (
        <Field label="We paid the seller by">
          <Select name="mode" defaultValue={defaults.mode || "Cash"}>
            {BIKE_PAYMENT_MODES.filter((m) => m !== "Finance").map((m) => <option key={m}>{m}</option>)}
          </Select>
        </Field>
      ) : null}
      {state.error ? <Notice tone="bad">{state.error}</Notice> : null}
      <div className="flex justify-end gap-2">
        <Button type="button" size="sm" variant="ghost" onClick={() => setOpen(false)}>Close</Button>
        <Button size="sm" variant="primary" disabled={pending || purOver}>
          {pending ? "Issuing…" : sale ? "Issue sale invoice" : purOver ? "Payment exceeds purchase price" : "Issue purchase receipt"}
        </Button>
      </div>
    </form>
  );
}

/** Print, PDF, share and (owner) cancel, on the document page. */
export function DocActions({ vehicleId, docId, pdfPath, phone, shareText, cancelled, isOwner, isSuperAdmin, currentSplits, amountPaid, isSaleInvoice, salePrice, partyName, partyPhone, hasReturn }: {
  vehicleId: number; docId: number; pdfPath: string; phone: string; shareText: string; cancelled: boolean; isOwner: boolean; isSuperAdmin: boolean;
  currentSplits: { mode: string; amount: number }[]; amountPaid: number;
  isSaleInvoice?: boolean; salePrice?: number; partyName?: string; partyPhone?: string; hasReturn?: boolean;
}) {
  const [sharing, setSharing] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [splitOpen, setSplitOpen] = useState(false);
  const [returnOpen, setReturnOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  const [splits, setSplits] = useState<SplitRow[]>([]);
  let splitKey = 0;
  const openSplit = () => {
    setSplits(
      currentSplits.length
        ? currentSplits.map((p) => ({ key: splitKey++, mode: p.mode, amount: String(p.amount) }))
        : [{ key: splitKey++, mode: "Cash", amount: String(amountPaid) }]
    );
    setSplitOpen((o) => !o);
    setError("");
  };
  const splitTotal = splits.reduce((s, r) => s + (Number(r.amount) || 0), 0);
  const splitOk = amountPaid > 0 && Math.abs(splitTotal - amountPaid) < 0.01;
  const digits = phone.replace(/\D/g, "");
  const waNumber = digits.length === 10 ? "91" + digits : digits;
  const openWhatsApp = () => {
    const text = `${shareText}\n\nView or download (PDF):\n${window.location.origin}${pdfPath}`;
    window.open(`https://wa.me/${waNumber}?text=${encodeURIComponent(text)}`, "_blank", "noopener");
  };
  // On phones, share the PDF file itself; elsewhere fall back to a WhatsApp message with the link.
  const sharePdf = async () => {
    setError("");
    setSharing(true);
    try {
      const res = await fetch(pdfPath);
      if (!res.ok) throw new Error("pdf");
      const name = res.headers.get("Content-Disposition")?.match(/filename="([^"]+)"/)?.[1] ?? "document.pdf";
      const file = new File([await res.blob()], name, { type: "application/pdf" });
      if (navigator.canShare?.({ files: [file] })) await navigator.share({ files: [file], title: name, text: shareText.replace(/\*/g, "") });
      else openWhatsApp();
    } catch (e) {
      if ((e as Error).name !== "AbortError") setError("Couldn't prepare the PDF. Check the connection and try again.");
    } finally {
      setSharing(false);
    }
  };
  return (
    <div className="flex flex-col items-end gap-3">
      <ConfirmDialog
        open={confirmDelete}
        title="Delete this document permanently?"
        message="The sale/purchase record will be erased from the database. This cannot be undone."
        confirmLabel="Delete permanently"
        onConfirm={() => { setConfirmDelete(false); start(async () => { const r = await deleteVehicleDocAction(vehicleId, docId); if (!r.ok) setError(r.error ?? "Could not delete."); }); }}
        onCancel={() => setConfirmDelete(false)}
      />
      <div className="flex flex-wrap justify-end gap-2">
        <Button onClick={() => window.print()}><Printer className="h-4 w-4" /> Print</Button>
        <Button onClick={sharePdf} disabled={sharing}>{sharing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Share2 className="h-4 w-4" />} Share PDF</Button>
        <Button onClick={openWhatsApp}><MessageCircle className="h-4 w-4" /> WhatsApp</Button>
        <a href={`${pdfPath}?download=1`} className="inline-flex h-10 items-center gap-2 rounded-lg border border-line-2 bg-surface px-4 text-sm font-semibold hover:bg-surface-2">
          <FileDown className="h-4 w-4" /> PDF
        </a>
        {isOwner && !cancelled && amountPaid > 0 ? <Button onClick={openSplit}><Pencil className="h-4 w-4" /> Edit payment</Button> : null}
        {isOwner && !cancelled && isSaleInvoice && !hasReturn ? (
          <Button onClick={() => { setReturnOpen((o) => !o); setCancelOpen(false); setSplitOpen(false); }}>
            <RotateCcw className="h-4 w-4" /> Process return
          </Button>
        ) : null}
        {isOwner && !cancelled ? <Button variant="danger" onClick={() => setCancelOpen((o) => !o)}><Ban className="h-4 w-4" /> Cancel</Button> : null}
        {isSuperAdmin ? <Button variant="danger" disabled={pending} onClick={() => setConfirmDelete(true)}><Trash2 className="h-4 w-4" /> Delete</Button> : null}
      </div>
      {splitOpen ? (
        <div className="w-full max-w-xl rounded-xl border border-line bg-surface p-4">
          <p className="mb-3 text-sm font-semibold">Edit payment — total must equal {rupees(amountPaid)}</p>
          <div className="flex flex-col gap-2">
            {splits.map((row, i) => (
              <div key={row.key} className="flex items-end gap-2">
                <Field label="Mode" className="w-36">
                  <Select value={row.mode} onChange={(e) => setSplits(splits.map((r, j) => j === i ? { ...r, mode: e.target.value } : r))}>
                    {EDIT_SPLIT_MODES.map((m) => <option key={m}>{m}</option>)}
                  </Select>
                </Field>
                <Field label="Amount" className="flex-1">
                  <Input inputMode="decimal" value={row.amount}
                    onChange={(e) => setSplits(splits.map((r, j) => j === i ? { ...r, amount: acceptDecimal(e.target.value, r.amount) } : r))}
                    onKeyDown={onDecimalKeyDown} />
                </Field>
                {splits.length > 1 ? (
                  <button type="button" onClick={() => setSplits(splits.filter((_, j) => j !== i))}
                    className="mb-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-line text-ink-3 hover:border-bad hover:text-bad">
                    <X className="h-4 w-4" />
                  </button>
                ) : null}
              </div>
            ))}
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <button type="button" onClick={() => setSplits([...splits, { key: Date.now(), mode: "Cash", amount: "0" }])}
              className="flex items-center gap-1 text-sm font-semibold text-primary hover:underline">
              <Plus className="h-4 w-4" /> Add mode
            </button>
            <span className={`ml-auto text-sm font-semibold ${splitOk ? "text-good" : "text-bad"}`}>
              Total: {rupees(splitTotal)} {splitOk ? "✓" : `(${rupees(Math.abs(splitTotal - amountPaid))} ${splitTotal > amountPaid ? "over" : "short"})`}
            </span>
            <Button variant="primary" disabled={pending || !splitOk}
              onClick={() => start(async () => {
                setError("");
                const r = await editVehiclePaymentSplit(vehicleId, docId, splits.map((s) => ({ mode: s.mode, amount: Number(s.amount) })));
                if (!r.error) { setSplitOpen(false); } else setError(r.error);
              })}>
              {pending ? "Saving…" : "Save"}
            </Button>
          </div>
        </div>
      ) : null}
      {cancelOpen ? (
        <form className="flex w-full max-w-xl flex-col gap-3 rounded-xl border border-bad/30 bg-bad-soft p-4"
          onSubmit={(e) => { e.preventDefault(); start(async () => { await cancelVehicleDoc(vehicleId, docId, reason); setCancelOpen(false); }); }}>
          <p className="text-sm font-medium text-bad">Cancel this document? It keeps its number and shows CANCELLED. You can then issue a new one.</p>
          <div className="flex gap-2">
            <Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason, e.g. wrong buyer address" />
            <Button variant="danger" disabled={pending}>{pending ? "Cancelling…" : "Yes, cancel"}</Button>
          </div>
        </form>
      ) : null}
      {returnOpen && isSaleInvoice ? (
        <ReturnForm
          vehicleId={vehicleId}
          originalInvoiceId={docId}
          salePrice={salePrice ?? 0}
          partyName={partyName ?? ""}
          partyPhone={partyPhone ?? ""}
          onClose={() => setReturnOpen(false)}
        />
      ) : null}
      {error ? <Notice tone="bad">{error}</Notice> : null}
    </div>
  );
}

/** Form for processing a bike return. Creates a return receipt and puts the bike back in stock. */
const REFUND_MODES = ["Cash", "UPI", "Bank transfer", "Cheque", "Applied to new purchase"];

export function ReturnForm({ vehicleId, originalInvoiceId, salePrice, partyName, partyPhone, onClose }: {
  vehicleId: number; originalInvoiceId: number; salePrice: number; partyName: string; partyPhone: string; onClose: () => void;
}) {
  const [state, run, pending] = useActionState<VehicleState & { docNo?: string; receiptId?: number }, FormData>(
    processReturnAction.bind(null, vehicleId, originalInvoiceId), {}
  );
  const [deductions, setDeductions] = useState<{ key: number; reason: string; amount: string }[]>([]);
  const [returnValue, setReturnValue] = useState(String(salePrice));
  let dk = 0;
  const totalDeductions = deductions.reduce((s, d) => s + (parseFloat(d.amount) || 0), 0);
  const netRefund = (parseFloat(returnValue) || 0) - totalDeductions;

  if (state.ok && state.docNo) {
    return (
      <div className="w-full max-w-xl rounded-xl border border-good/30 bg-good/5 p-4">
        <p className="flex items-center gap-2 font-semibold text-good"><CheckCircle2 className="h-4 w-4" /> {state.ok}</p>
        <p className="mt-2 text-sm text-ink-2">The bike is back in stock. To apply the return credit on a new sale, open a bike in stock and enter the return credit amount on the sale form.</p>
        <div className="mt-3 flex gap-2">
          <Button size="sm" variant="ghost" onClick={onClose}>Close</Button>
        </div>
      </div>
    );
  }

  return (
    <form action={run} className="w-full max-w-xl rounded-xl border border-line bg-surface p-4">
      <p className="mb-3 text-sm font-semibold">Process return — {partyName}</p>
      <div className="flex flex-col gap-3">
        <div className="grid grid-cols-2 gap-3">
          <Field label="Return date">
            <DatePicker name="returnDate" defaultValue={isoDate()} max={isoDate()} ariaLabel="Return date" />
          </Field>
          <Field label="Return value ₹">
            <Input name="returnValue" inputMode="decimal" value={returnValue}
              onChange={(e) => setReturnValue(acceptDecimal(e.target.value, returnValue))}
              onKeyDown={onDecimalKeyDown} required />
          </Field>
        </div>

        <div>
          <div className="mb-1.5 flex items-center justify-between">
            <span className="text-[13px] font-medium text-ink-2">Deductions <span className="font-normal text-ink-3">(optional)</span></span>
            <button type="button" onClick={() => setDeductions([...deductions, { key: dk++, reason: "", amount: "" }])}
              className="flex items-center gap-1 text-xs font-semibold text-primary hover:underline">
              <Plus className="h-3.5 w-3.5" /> Add
            </button>
          </div>
          {deductions.map((d, i) => (
            <div key={d.key} className="mb-2 flex items-end gap-2">
              <Field label="Reason" className="flex-1">
                <Input name="dedReason" value={d.reason} placeholder="e.g. Usage charge"
                  onChange={(e) => setDeductions(deductions.map((r, j) => j === i ? { ...r, reason: e.target.value } : r))} />
              </Field>
              <Field label="Amount ₹" className="w-28">
                <Input name="dedAmount" inputMode="decimal" value={d.amount}
                  onChange={(e) => setDeductions(deductions.map((r, j) => j === i ? { ...r, amount: acceptDecimal(e.target.value, r.amount) } : r))}
                  onKeyDown={onDecimalKeyDown} />
              </Field>
              <button type="button" onClick={() => setDeductions(deductions.filter((_, j) => j !== i))}
                className="mb-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-line text-ink-3 hover:border-bad hover:text-bad">
                <X className="h-4 w-4" />
              </button>
            </div>
          ))}
        </div>

        <div className="rounded-lg bg-surface-2 px-3 py-2 text-sm">
          <span className="text-ink-2">Net refund to customer: </span>
          <span className={`font-semibold ${netRefund < 0 ? "text-bad" : "text-ink"}`}>{rupees(netRefund)}</span>
        </div>

        <Field label="Refund mode">
          <Select name="refundMode" defaultValue="Cash">
            {REFUND_MODES.map((m) => <option key={m} value={m}>{m}</option>)}
          </Select>
        </Field>

        <Field label="Notes (optional)">
          <Input name="returnNotes" placeholder="e.g. Reason for return" />
        </Field>

        {state.error ? <Notice tone="bad">{state.error}</Notice> : null}

        <div className="flex justify-end gap-2">
          <Button type="button" size="sm" variant="ghost" onClick={onClose}>Cancel</Button>
          <Button size="sm" variant="primary" disabled={pending || netRefund < 0}>
            {pending ? "Processing…" : "Issue return receipt"}
          </Button>
        </div>
      </div>
    </form>
  );
}

/** Pending due + partial payment recording panel shown on a sale invoice when partial payment was used. */
export function DueSection({
  vehicleId, invoiceId, dueAmount, dueDate, dueReceivedOn, initialNotes, initialPayments,
}: {
  vehicleId: number; invoiceId: number; dueAmount: number;
  dueDate: string | null; dueReceivedOn: string | null;
  initialNotes: DueNote[]; initialPayments: DuePayment[];
}) {
  const [notes] = useState<DueNote[]>(initialNotes);
  const payments = initialPayments;
  const [pending, startTransition] = useTransition();
  const [showForm, setShowForm] = useState(false);
  const [payDate, setPayDate] = useState(isoDate());
  const [splitTotal, setSplitTotal] = useState(0);

  const boundAdd = addDueNoteAction.bind(null, vehicleId, invoiceId);
  const [addState, addAction] = useActionState(boundAdd, {});

  const boundRecord = recordDuePaymentAction.bind(null, vehicleId, invoiceId);
  const [recordState, recordAction] = useActionState(boundRecord, {});

  // After successful payment record, close the form
  const seenRecordKey = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (recordState.ok && recordState.key !== seenRecordKey.current) {
      seenRecordKey.current = recordState.key;
      setShowForm(false);
      setSplitTotal(0);
    }
  }, [recordState.ok, recordState.key]);

  const totalCollected = payments.reduce((s, p) => s + Number(p.amount), 0);
  const remaining = Math.max(0, dueAmount - totalCollected);
  const isFullyPaid = totalCollected >= dueAmount;
  const received = !!dueReceivedOn || isFullyPaid;
  const overdue = !received && dueDate && new Date(dueDate) < new Date();
  const wouldFinish = splitTotal > 0 && (totalCollected + splitTotal) >= dueAmount;

  return (
    <div className="mt-4 space-y-3 rounded-xl border border-warn/40 bg-warn-soft/20 p-4">
      {/* Header */}
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="text-[11px] font-medium uppercase tracking-wide text-warn">
            {received ? "Balance received" : "Balance due from buyer"}
          </p>
          <p className={cx("mt-0.5 text-xl font-bold tabular-nums", received ? "text-ink-3 line-through" : "text-warn")}>
            ₹{dueAmount.toLocaleString("en-IN")}
          </p>
          {dueDate && !received && (
            <p className={cx("mt-0.5 text-[12px]", overdue ? "font-semibold text-red-500" : "text-ink-3")}>
              {overdue ? "Overdue — was due " : "Due by "}
              {new Date(dueDate).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}
            </p>
          )}
          {received && dueReceivedOn && (
            <p className="mt-0.5 text-[12px] text-ink-3">
              Fully received on {new Date(dueReceivedOn).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}
            </p>
          )}
          {!received && totalCollected > 0 && (
            <p className="mt-0.5 text-[12px] text-ink-3">
              Collected so far: ₹{totalCollected.toLocaleString("en-IN")} · Remaining: ₹{remaining.toLocaleString("en-IN")}
            </p>
          )}
        </div>
        {!received && !showForm && (
          <button
            type="button"
            onClick={() => setShowForm(true)}
            className="flex shrink-0 items-center gap-1.5 rounded-lg bg-primary px-3 py-1.5 text-[13px] font-semibold text-white hover:bg-primary/90"
          >
            <Plus className="h-3.5 w-3.5" /> Record payment
          </button>
        )}
      </div>

      {/* Payment history */}
      {payments.length > 0 && (
        <div className="space-y-1.5">
          <p className="text-[11px] font-medium uppercase tracking-wide text-ink-3">Payments collected</p>
          {payments.map((p) => (
            <div key={p.id} className="flex items-center justify-between rounded-lg bg-surface px-3 py-2 text-[13px]">
              <div>
                <p className="font-medium text-ink">{p.mode} · ₹{Number(p.amount).toLocaleString("en-IN")}</p>
                <p className="mt-0.5 text-[11px] text-ink-3">
                  {new Date(p.collected_on).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}
                  {p.user_name ? ` · ${p.user_name}` : ""}
                </p>
              </div>
              <CheckCircle2 className="h-4 w-4 text-green-500" />
            </div>
          ))}
        </div>
      )}

      {/* Record payment form */}
      {!received && showForm && (
        <form action={recordAction} className="space-y-3 rounded-xl border border-primary/30 bg-surface p-3">
          <p className="text-[13px] font-semibold text-ink">Record payment</p>

          <div>
            <label className="mb-1 block text-[12px] font-medium text-ink-2">Payment date</label>
            <DatePicker
              name="collectedOn"
              value={payDate}
              onChange={setPayDate}
              max={isoDate()}
            />
          </div>

          <SharedPaymentSplitsInput
            balance={remaining}
            fieldPrefix="duePay"
            modes={[...BILL_SPLIT_MODES]}
            onTotalChange={setSplitTotal}
          />

          {splitTotal > 0 && (
            <p className={cx("text-[12px] font-medium", wouldFinish ? "text-green-600" : "text-ink-2")}>
              {wouldFinish
                ? "✓ This will mark the balance as fully received"
                : `₹${(totalCollected + splitTotal).toLocaleString("en-IN")} of ₹${dueAmount.toLocaleString("en-IN")} collected after this`}
            </p>
          )}

          {recordState.error && <p className="text-[12px] text-red-500">{recordState.error}</p>}
          {recordState.ok && <p className="text-[12px] text-green-600">{recordState.ok}</p>}

          <div className="flex gap-2">
            <button
              type="submit"
              disabled={pending || splitTotal <= 0}
              className={cx(
                "flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[13px] font-semibold text-white disabled:opacity-60",
                wouldFinish ? "bg-green-600 hover:bg-green-700" : "bg-primary hover:bg-primary/90"
              )}
            >
              {pending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
              {wouldFinish ? "Mark as fully received" : "Save payment"}
            </button>
            <button type="button" onClick={() => setShowForm(false)} className="rounded-lg border border-line px-3 py-1.5 text-[13px] text-ink-2 hover:bg-surface-2">
              Cancel
            </button>
          </div>
        </form>
      )}

      {/* Notes log */}
      {notes.length > 0 && (
        <div className="space-y-1.5">
          <p className="text-[11px] font-medium uppercase tracking-wide text-ink-3">Follow-up notes</p>
          {notes.map((n) => (
            <div key={n.id} className="rounded-lg bg-surface px-3 py-2 text-[13px]">
              <p className="text-ink">{n.note}</p>
              <p className="mt-0.5 text-[11px] text-ink-3">
                {n.user_name ?? "Staff"} ·{" "}
                {new Date(n.created_at).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}
              </p>
            </div>
          ))}
        </div>
      )}

      {/* Add note form */}
      {!received && (
        <form action={addAction} className="flex gap-2">
          <Input name="note" placeholder="Add a follow-up note…" className="flex-1 text-[13px]" />
          <Button type="submit" variant="secondary" size="sm">Add</Button>
        </form>
      )}
      {addState.error && <p className="text-[12px] text-red-500">{addState.error}</p>}
    </div>
  );
}

/** Compact WhatsApp button for a document row: opens a chat with that person and a link to the PDF. */
export function WhatsAppDoc({ pdfPath, phone, text }: { pdfPath: string; phone: string; text: string }) {
  const digits = phone.replace(/\D/g, "");
  const wa = digits.length === 10 ? "91" + digits : digits;
  return (
    <button type="button" title={phone ? `WhatsApp ${phone}` : "Choose a WhatsApp contact"} aria-label="Send on WhatsApp"
      onClick={() => window.open(`https://wa.me/${wa}?text=${encodeURIComponent(`${text}\n\nView or download (PDF):\n${window.location.origin}${pdfPath}`)}`, "_blank", "noopener")}
      className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line-2 bg-surface px-2.5 text-[13px] font-semibold text-ink-2 hover:bg-surface-2 hover:text-ink">
      <MessageCircle className="h-3.5 w-3.5" /> WhatsApp
    </button>
  );
}
