"use client";

import { useActionState, useState, useTransition } from "react";
import { Badge, Button, Card, CardHeader, ConfirmDialog, Field, Input, Notice, Select, Textarea } from "@/components/ui";
import { dateLabel, isoDate, rupees } from "@/lib/format";
import type { CashFloat, CashFloatPayment } from "@/lib/cash-floats";
import type { Financier } from "@/lib/financiers";
import { createFloat, addFloatPayment, reopenFloat, deleteFloat, type FloatState } from "./actions";
import { onDecimalKeyDown, onDecimalInput } from "@/lib/decimal-input";

function todayStr() { return isoDate(); }

// ── Create float form ────────────────────────────────────────────────────────

export function CreateFloatForm({ financiers }: { financiers: Financier[] }) {
  const [state, action, pending] = useActionState<FloatState, FormData>(createFloat, {});
  const [useFinancier, setUseFinancier] = useState(false);

  return (
    <Card>
      <CardHeader title="New float" sub="Record money received for rotation" />
      <form action={action} className="flex flex-col gap-3 p-5">
        {state.ok ? <Notice tone="good">{state.ok}</Notice> : null}
        {state.error ? <Notice tone="bad">{state.error}</Notice> : null}

        <div className="flex gap-2">
          <button type="button" onClick={() => setUseFinancier(false)}
            className={`flex-1 rounded-lg border px-3 py-2 text-sm font-semibold transition-colors ${!useFinancier ? "border-primary bg-primary-soft text-primary" : "border-line text-ink-2 hover:bg-surface-2"}`}>
            Free text
          </button>
          <button type="button" onClick={() => setUseFinancier(true)}
            className={`flex-1 rounded-lg border px-3 py-2 text-sm font-semibold transition-colors ${useFinancier ? "border-primary bg-primary-soft text-primary" : "border-line text-ink-2 hover:bg-surface-2"}`}>
            Finance company
          </button>
        </div>

        {useFinancier ? (
          <Field label="Finance company">
            <Select name="financierId" onChange={(e) => {
              const sel = financiers.find((f) => String(f.id) === e.target.value);
              const inp = e.target.closest("form")?.querySelector<HTMLInputElement>('input[name="givenBy"]');
              if (inp && sel) inp.value = sel.name;
            }}>
              <option value="">— select —</option>
              {financiers.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
            </Select>
            <input type="hidden" name="givenBy" defaultValue="" />
          </Field>
        ) : (
          <Field label="Given by">
            <Input name="givenBy" placeholder="e.g. Bajaj Finance, Owner, Investor" required />
          </Field>
        )}

        <div className="grid grid-cols-2 gap-3">
          <Field label="Amount ₹">
            <Input name="amount" inputMode="decimal" placeholder="e.g. 25000" required onKeyDown={onDecimalKeyDown} onInput={onDecimalInput} />
          </Field>
          <Field label="Date">
            <Input type="date" name="floatDate" defaultValue={todayStr()} max={todayStr()} required />
          </Field>
        </div>

        <Field label="Notes (optional)">
          <Textarea name="notes" placeholder="Purpose, reference, etc." rows={2} />
        </Field>

        <Button type="submit" variant="primary" disabled={pending}>
          {pending ? "Saving…" : "Create float"}
        </Button>
      </form>
    </Card>
  );
}

// ── Return form with client-side max validation ──────────────────────────────

function ReturnForm({
  floatId, balance, payAction, payPending,
}: {
  floatId: number;
  balance: number;
  payAction: (f: FormData) => void;
  payPending: boolean;
}) {
  const [entered, setEntered] = useState("");
  const parsed = parseFloat(entered.replace(/[₹,\s]/g, "")) || 0;
  const exceeded = parsed > balance + 0.01;

  return (
    <form action={payAction} className="mt-3 flex flex-col gap-3 border-t border-line pt-3">
      <input type="hidden" name="floatId" value={floatId} />
      <div className="grid grid-cols-2 gap-3">
        <Field label="Amount returned ₹" hint={`Max ₹${balance.toLocaleString("en-IN")}`}>
          <Input
            name="amountReturned"
            inputMode="decimal"
            placeholder={String(balance)}
            required
            value={entered}
            onChange={(e) => setEntered(e.target.value)}
            onKeyDown={onDecimalKeyDown}
            onInput={onDecimalInput}
            className={exceeded ? "border-bad" : undefined}
          />
          {exceeded && (
            <p className="mt-1 text-xs text-bad">
              Cannot exceed balance of ₹{balance.toLocaleString("en-IN")}
            </p>
          )}
        </Field>
        <Field label="Date">
          <Input type="date" name="paymentDate" defaultValue={todayStr()} required />
        </Field>
      </div>
      <Field label="Notes (optional)">
        <Input name="notes" placeholder="e.g. Paid by NEFT" />
      </Field>
      <Button type="submit" variant="primary" disabled={payPending || exceeded || parsed <= 0}>
        {payPending ? "Saving…" : "Save return"}
      </Button>
    </form>
  );
}

// ── Float card with payment form ─────────────────────────────────────────────

export function FloatCard({ float, payments }: { float: CashFloat; payments: CashFloatPayment[] }) {
  const [showPay, setShowPay] = useState(false);
  const [payState, payAction, payPending] = useActionState<FloatState, FormData>(addFloatPayment, {});
  const [, startReopen] = useTransition();
  const [, startDelete] = useTransition();
  const [reopenMsg, setReopenMsg] = useState("");
  const [deleteMsg, setDeleteMsg] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);

  const isOpen = float.status === "open";
  const pct = float.amount > 0 ? Math.min(100, (float.total_returned / float.amount) * 100) : 0;

  return (
    <Card>
      <div className="p-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <p className="font-semibold text-ink">{float.given_by}</p>
              <Badge tone={isOpen ? "warn" : "good"}>{isOpen ? "Open" : "Closed"}</Badge>
            </div>
            <p className="text-sm text-ink-3 mt-0.5">{dateLabel(float.float_date)}{float.notes ? ` · ${float.notes}` : ""}</p>
          </div>
          <div className="text-right shrink-0">
            <p className="text-lg font-bold text-ink">{rupees(float.amount)}</p>
            {float.total_returned > 0 && <p className="text-xs text-ink-3">returned {rupees(float.total_returned)}</p>}
          </div>
        </div>

        {/* Progress bar */}
        {float.total_returned > 0 && (
          <div className="mt-3">
            <div className="h-1.5 w-full rounded-full bg-surface-2">
              <div className="h-full rounded-full bg-good transition-all" style={{ width: `${pct}%` }} />
            </div>
            <div className="mt-1 flex justify-between text-xs text-ink-3">
              <span>Returned {rupees(float.total_returned)}</span>
              <span>Balance {rupees(float.balance)}</span>
            </div>
          </div>
        )}

        {/* Payment history */}
        {payments.length > 0 && (
          <div className="mt-3 space-y-1 border-t border-line pt-3">
            {payments.map((p) => (
              <div key={p.id} className="flex justify-between text-sm">
                <span className="text-ink-3">{dateLabel(p.payment_date)}{p.notes ? ` · ${p.notes}` : ""}</span>
                <span className="font-semibold text-bad">−{rupees(p.amount_returned)}</span>
              </div>
            ))}
          </div>
        )}

        {/* Actions */}
        <div className="mt-3 flex flex-wrap gap-2 border-t border-line pt-3">
          {isOpen && float.balance > 0 && (
            <Button variant="primary" onClick={() => setShowPay((v) => !v)}>
              {showPay ? "Cancel" : "Return amount"}
            </Button>
          )}
          {!isOpen && (
            <Button variant="secondary" onClick={() => startReopen(async () => {
              const r = await reopenFloat(float.id);
              setReopenMsg(r.ok ?? r.error ?? "");
            })}>
              Reopen
            </Button>
          )}
          <Button variant="danger" onClick={() => setConfirmDelete(true)}>Delete</Button>
          <ConfirmDialog
            open={confirmDelete}
            title="Delete float"
            message={`Delete float of ₹${float.amount.toLocaleString("en-IN")} from ${float.given_by}? This cannot be undone.`}
            confirmLabel="Delete"
            variant="danger"
            onConfirm={() => { setConfirmDelete(false); startDelete(async () => { const r = await deleteFloat(float.id); setDeleteMsg(r.ok ?? r.error ?? ""); }); }}
            onCancel={() => setConfirmDelete(false)}
          />
        </div>

        {reopenMsg && <p className="mt-2 text-sm text-good">{reopenMsg}</p>}
        {deleteMsg && <p className="mt-2 text-sm text-bad">{deleteMsg}</p>}
        {payState.ok && <div className="mt-2"><Notice tone="good">{payState.ok}</Notice></div>}
        {payState.error && <div className="mt-2"><Notice tone="bad">{payState.error}</Notice></div>}

        {showPay && (
          <ReturnForm floatId={float.id} balance={float.balance} payAction={payAction} payPending={payPending} />
        )}
      </div>
    </Card>
  );
}
