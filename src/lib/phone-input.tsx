"use client";

import { useState } from "react";
import { cx } from "@/components/ui";

/** Strip everything except digits; handle +91 prefix so we always return 10 digits. */
function toDigits(raw: string): string {
  const d = raw.replace(/\D/g, "");
  if (d.length === 12 && d.startsWith("91")) return d.slice(2);
  if (d.length > 10) return d.slice(0, 10);
  return d;
}

/** Format 10-digit number as "XXXXX XXXXX" for display. */
function fmt(digits: string): string {
  if (digits.length <= 5) return digits;
  return digits.slice(0, 5) + " " + digits.slice(5);
}

const NAV_KEYS = ["Backspace", "Delete", "Tab", "ArrowLeft", "ArrowRight", "Home", "End", "Enter"];

/**
 * Phone input with a fixed +91 prefix.
 * Submits raw 10 digits via a hidden input (no country code stored).
 * Accepts `defaultValue` (uncontrolled) or `value`+`onChange` (controlled).
 */
export function PhoneInput({
  name,
  defaultValue,
  value: externalValue,
  onChange,
  required,
  autoFocus,
  className,
}: {
  name?: string;
  defaultValue?: string;
  value?: string;
  onChange?: (digits: string) => void;
  required?: boolean;
  autoFocus?: boolean;
  className?: string;
}) {
  const isControlled = externalValue !== undefined;
  const [internal, setInternal] = useState(() => toDigits(defaultValue ?? ""));

  const digits = isControlled ? toDigits(externalValue) : internal;
  const display = fmt(digits);

  const apply = (raw: string) => {
    const d = toDigits(raw);
    if (!isControlled) setInternal(d);
    onChange?.(d);
  };

  const error =
    digits.length > 0 && digits.length < 10
      ? "Enter a 10-digit mobile number"
      : digits.length === 10 && !/^[6-9]/.test(digits)
        ? "Number must start with 6, 7, 8 or 9"
        : null;

  return (
    <div className={cx("flex flex-col gap-1", className)}>
      <div className="flex h-10 w-full min-w-0 overflow-hidden rounded-lg border border-line-2 bg-surface focus-within:border-primary focus-within:ring-4 focus-within:ring-[var(--ring)]">
        <span className="flex shrink-0 select-none items-center border-r border-line-2 bg-surface-2 px-3 text-sm font-medium text-ink-2">
          +91
        </span>
        <input
          type="tel"
          inputMode="numeric"
          value={display}
          onChange={(e) => apply(e.target.value)}
          onKeyDown={(e) => {
            if (NAV_KEYS.includes(e.key) || /^\d$/.test(e.key)) return;
            e.preventDefault();
          }}
          onPaste={(e) => {
            e.preventDefault();
            apply(e.clipboardData.getData("text"));
          }}
          maxLength={11}
          autoFocus={autoFocus}
          placeholder="98765 43210"
          aria-label="Mobile number"
          className="h-full flex-1 min-w-0 bg-transparent px-3 text-sm text-ink placeholder:text-ink-3 focus:outline-none"
        />
      </div>
      {error && <span className="text-xs text-bad">{error}</span>}
      {name != null && <input type="hidden" name={name} value={digits} />}
    </div>
  );
}
