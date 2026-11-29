"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Ban, FileDown, IndianRupee, Loader2, MessageCircle, Pencil, Plus, Printer, ReceiptIndianRupee, Share2, Trash2, X } from "lucide-react";
import { Button, ConfirmDialog, Field, Input, LinkButton, Notice, Select } from "@/components/ui";
import { rupees } from "@/lib/format";
import { addPayment, deleteInvoicePermanently, editPaymentSplit, voidInvoice } from "../actions";
import { acceptDecimal, onDecimalKeyDown } from "@/lib/decimal-input";

const SPLIT_MODES = ["Cash", "UPI", "Card", "Bank", "Cheque"] as const;
type SplitRow = { key: number; mode: string; amount: string };

export function InvoiceActions({ invoiceId, status, due, amountPaid, currentPayments, isOwner, isSuperAdmin, phone, shareText, pdfPath }: {
  invoiceId: number; status: string; due: number; amountPaid: number;
  currentPayments: { mode: string; amount: number }[];
  isOwner: boolean; isSuperAdmin: boolean; phone: string; shareText: string; pdfPath: string;
}) {
  const router = useRouter();
  const [panel, setPanel] = useState<"" | "pay" | "cancel" | "split">("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [amount, setAmount] = useState(String(due));
  const [mode, setMode] = useState("Cash");
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [pending, start] = useTransition();

  const [splits, setSplits] = useState<SplitRow[]>([]);
  let splitKey = 0;
  const openSplit = () => {
    setSplits(
      currentPayments.length
        ? currentPayments.map((p) => ({ key: splitKey++, mode: p.mode, amount: String(p.amount) }))
        : [{ key: splitKey++, mode: "Cash", amount: String(amountPaid) }]
    );
    setPanel(panel === "split" ? "" : "split");
    setError("");
  };
  const splitTotal = splits.reduce((s, r) => s + (Number(r.amount) || 0), 0);
  const splitOk = Math.abs(splitTotal - amountPaid) < 0.01;

  const [sharing, setSharing] = useState(false);

  // WhatsApp chat with the customer (or a contact picker if there's no phone), with a link to the PDF.
  const digits = phone.replace(/\D/g, "");
  const waNumber = digits.length === 10 ? "91" + digits : digits;
  const pdfUrl = () => `${window.location.origin}${pdfPath}`;
  const openWhatsApp = () => {
    const text = `${shareText}\n\nView or download your invoice (PDF):\n${pdfUrl()}`;
    window.open(`https://wa.me/${waNumber}?text=${encodeURIComponent(text)}`, "_blank", "noopener");
  };

  // On phones, share the PDF file itself (WhatsApp, email…); elsewhere fall back to the link.
  const sharePdf = async () => {
    setError("");
    setSharing(true);
    try {
      const res = await fetch(pdfPath);
      if (!res.ok) throw new Error("pdf");
      const name = res.headers.get("Content-Disposition")?.match(/filename="([^"]+)"/)?.[1] ?? "invoice.pdf";
      const file = new File([await res.blob()], name, { type: "application/pdf" });
      if (navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file], title: name, text: shareText.replace(/\*/g, "") });
      } else {
        openWhatsApp();
      }
    } catch (e) {
      if ((e as Error).name !== "AbortError") setError("Couldn't prepare the PDF. Check the connection and try again.");
    } finally {
      setSharing(false);
    }
  };

  const run = (fn: () => Promise<{ ok: boolean; error?: string }>) =>
    start(async () => {
      setError("");
      const r = await fn();
      if (r.ok) { setPanel(""); router.refresh(); } else setError(r.error ?? "Could not save.");
    });

  const runDelete = () =>
    start(async () => {
      setError("");
      const r = await deleteInvoicePermanently(invoiceId);
      if (r.ok) { router.replace("/invoices"); } else setError(r.error ?? "Could not delete.");
    });

  return (
    <div className="flex flex-col items-end gap-3">
      <ConfirmDialog
        open={confirmDelete}
        title="Delete this invoice permanently?"
        message="All items, payments, and stock movements for this invoice will be erased. This cannot be undone."
        confirmLabel="Delete permanently"
        onConfirm={() => { setConfirmDelete(false); runDelete(); }}
        onCancel={() => setConfirmDelete(false)}
      />
      <div className="flex flex-wrap justify-end gap-2">
        {status !== "cancelled" && due > 0 ? (
          <Button variant="primary" onClick={() => { setPanel(panel === "pay" ? "" : "pay"); setAmount(String(due)); }}>
            <IndianRupee className="h-4 w-4" /> Receive payment
          </Button>
        ) : null}
        <Button onClick={() => window.print()}><Printer className="h-4 w-4" /> Print</Button>
        <Button onClick={sharePdf} disabled={sharing} title="Send the PDF to WhatsApp or any app (phones)">
          {sharing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Share2 className="h-4 w-4" />} Share PDF
        </Button>
        <Button onClick={openWhatsApp} title={phone ? `Open WhatsApp chat with ${phone}` : "Choose a WhatsApp contact"}>
          <MessageCircle className="h-4 w-4" /> WhatsApp
        </Button>
        <a href={`${pdfPath}?download=1`} className="inline-flex h-10 items-center gap-2 rounded-lg border border-line-2 bg-surface px-4 text-sm font-semibold hover:bg-surface-2">
          <FileDown className="h-4 w-4" /> PDF
        </a>
        {isOwner && status !== "cancelled" && amountPaid > 0 ? (
          <Button onClick={openSplit}><Pencil className="h-4 w-4" /> Edit payment</Button>
        ) : null}
        {isOwner && status !== "cancelled" ? <Button variant="danger" onClick={() => setPanel(panel === "cancel" ? "" : "cancel")}><Ban className="h-4 w-4" /> Cancel</Button> : null}
        {isSuperAdmin ? <Button variant="danger" disabled={pending} onClick={() => setConfirmDelete(true)}><Trash2 className="h-4 w-4" /> Delete</Button> : null}
        <LinkButton href="/billing" variant="secondary"><ReceiptIndianRupee className="h-4 w-4" /> Next bill</LinkButton>
      </div>

      {panel === "split" ? (
        <div className="w-full max-w-xl rounded-xl border border-line bg-surface p-4">
          <p className="mb-3 text-sm font-semibold">Edit payment — total must equal {rupees(amountPaid)}</p>
          <div className="flex flex-col gap-2">
            {splits.map((row, i) => (
              <div key={row.key} className="flex items-end gap-2">
                <Field label="Mode" className="w-36">
                  <Select value={row.mode} onChange={(e) => setSplits(splits.map((r, j) => j === i ? { ...r, mode: e.target.value } : r))}>
                    {SPLIT_MODES.map((m) => <option key={m}>{m}</option>)}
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
                const r = await editPaymentSplit(invoiceId, splits.map((s) => ({ mode: s.mode, amount: Number(s.amount) })));
                if (r.ok) { setPanel(""); router.refresh(); } else setError(r.error ?? "Could not save.");
              })}>
              {pending ? "Saving…" : "Save"}
            </Button>
          </div>
        </div>
      ) : null}

      {panel === "pay" ? (
        <form className="grid w-full max-w-xl grid-cols-1 gap-3 rounded-xl border border-line bg-surface p-4 sm:grid-cols-[1fr_1fr_1.4fr_auto] sm:items-end"
          onSubmit={(e) => { e.preventDefault(); run(() => addPayment(invoiceId, Number(amount), mode, note)); }}>
          <Field label={`Amount (due ${rupees(due)})`}><Input inputMode="decimal" value={amount} onChange={(e) => setAmount(acceptDecimal(e.target.value, amount))} onKeyDown={onDecimalKeyDown} autoFocus /></Field>
          <Field label="Mode"><Select value={mode} onChange={(e) => setMode(e.target.value)}>{["Cash", "UPI", "Card", "Bank", "Cheque"].map((m) => <option key={m}>{m}</option>)}</Select></Field>
          <Field label="Note"><Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="UPI ref, cheque no…" /></Field>
          <Button variant="primary" disabled={pending}>{pending ? "Saving…" : "Save"}</Button>
        </form>
      ) : null}
      {panel === "cancel" ? (
        <form className="flex w-full max-w-xl flex-col gap-3 rounded-xl border border-bad/30 bg-bad-soft p-4"
          onSubmit={(e) => { e.preventDefault(); run(() => voidInvoice(invoiceId, note || "No reason given")); }}>
          <p className="text-sm font-medium text-bad">Cancel this invoice? All its parts go back into stock. This can&apos;t be undone.</p>
          <div className="flex gap-2">
            <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Reason, e.g. wrong part billed" />
            <Button variant="danger" disabled={pending}>{pending ? "Cancelling…" : "Yes, cancel invoice"}</Button>
          </div>
        </form>
      ) : null}
      {error ? <Notice tone="bad">{error}</Notice> : null}
    </div>
  );
}
