"use client";

import { useEffect, useState } from "react";
import { Plus, X } from "lucide-react";
import { Input, Select } from "@/components/ui";
import { acceptDecimal, onDecimalKeyDown } from "@/lib/decimal-input";

export const BILL_SPLIT_MODES = ["Cash", "UPI", "Card", "Bank", "Cheque"] as const;
export const BIKE_SPLIT_MODES = ["Cash", "UPI", "Bank Transfer", "Cheque", "Card", "Finance", "Other"] as const;

export type PaymentSplit = { mode: string; amount: number };

export function PaymentSplitsInput({
  balance,
  initialMode = "Cash",
  modes = [...BIKE_SPLIT_MODES],
  fieldPrefix = "pay",
  onModeChange,
  onTotalChange,
  onSplitsChange,
}: {
  balance: number;
  initialMode?: string;
  modes?: string[];
  /** Prefix for form field names: e.g. "downPay" → "downPayMode[]" / "downPayAmount[]". Defaults to "pay" → "payMode[]" / "payAmount[]". */
  fieldPrefix?: string;
  onModeChange?: (mode: string) => void;
  onTotalChange?: (total: number) => void;
  onSplitsChange?: (splits: PaymentSplit[]) => void;
}) {
  const fmt = (v: number) => "₹" + v.toLocaleString("en-IN");
  const startMode = modes.includes(initialMode) ? initialMode : modes[0] ?? "Cash";
  const [splits, setSplits] = useState([{ mode: startMode, amount: balance > 0 ? String(balance) : "" }]);

  useEffect(() => {
    setSplits((prev) => {
      if (prev.length !== 1) return prev;
      return [{ ...prev[0], amount: balance > 0 ? String(balance) : prev[0].amount }];
    });
  }, [balance]);

  const total = splits.reduce((s, r) => s + (parseFloat(r.amount) || 0), 0);
  const valid = balance <= 0 || Math.abs(total - balance) <= 1;

  useEffect(() => { onTotalChange?.(total); }, [total, onTotalChange]);

  useEffect(() => {
    onSplitsChange?.(splits.map((r) => ({ mode: r.mode, amount: parseFloat(r.amount) || 0 })));
  }, [splits, onSplitsChange]);

  const updateMode = (i: number, mode: string) => {
    setSplits((prev) => prev.map((r, j) => (j === i ? { ...r, mode } : r)));
    onModeChange?.(mode);
  };
  const updateAmount = (i: number, amount: string) =>
    setSplits((prev) => {
      const cur = prev[i]?.amount ?? "";
      const next = acceptDecimal(amount, cur);
      return prev.map((r, j) => (j === i ? { ...r, amount: next } : r));
    });
  const addRow = () => setSplits((prev) => [...prev, { mode: modes[0] ?? "Cash", amount: "" }]);
  const removeRow = (i: number) => setSplits((prev) => prev.filter((_, j) => j !== i));

  return (
    <div className="flex flex-col gap-2">
      {splits.map((row, i) => (
        <div key={i} className="flex items-center gap-2">
          <Select name={`${fieldPrefix}Mode`} value={row.mode} onChange={(e) => updateMode(i, e.target.value)}>
            {modes.map((m) => <option key={m}>{m}</option>)}
          </Select>
          <Input
            name={`${fieldPrefix}Amount`}
            inputMode="decimal"
            value={row.amount}
            onChange={(e) => updateAmount(i, e.target.value)}
            onKeyDown={onDecimalKeyDown}
            placeholder="₹ amount"
          />
          {splits.length > 1 && (
            <button type="button" onClick={() => removeRow(i)}
              className="shrink-0 rounded-md p-1.5 text-ink-3 hover:bg-bad-soft hover:text-bad">
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      ))}
      <button type="button" onClick={addRow}
        className="flex items-center gap-1 self-start text-[13px] text-primary hover:underline">
        <Plus className="h-3.5 w-3.5" /> Add payment method
      </button>
      {splits.length > 1 && balance > 0 && (
        <div className={`rounded-lg px-3 py-2 text-[13px] ${valid ? "bg-good-soft/50 text-good" : "bg-bad-soft/50 text-bad"}`}>
          Total: {fmt(total)} / {fmt(balance)} {valid ? "✓" : `(${fmt(Math.abs(total - balance))} ${total < balance ? "short" : "over"})`}
        </div>
      )}
    </div>
  );
}
