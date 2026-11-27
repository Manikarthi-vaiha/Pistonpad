import type React from "react";

/**
 * Accepts the new value only if it matches /^\d+(\.\d*)?$/ or is empty.
 * Use in onChange of controlled decimal inputs.
 */
export function acceptDecimal(next: string, prev: string): string {
  return next === "" || /^\d+(\.\d*)?$/.test(next) ? next : prev;
}

/**
 * Keyboard guard for decimal amount inputs.
 * - Allows: digits, navigation keys, one decimal point (never as first char).
 * - Blocks: letters, symbols, commas, currency chars, second decimal point.
 */
export function onDecimalKeyDown(e: React.KeyboardEvent<HTMLInputElement>): void {
  const nav = ["Backspace", "Delete", "Tab", "ArrowLeft", "ArrowRight", "Home", "End"];
  if (nav.includes(e.key)) return;
  if (/^\d$/.test(e.key)) return;
  if (e.key === ".") {
    const el = e.currentTarget;
    if (el.value !== "" && !el.value.includes(".")) return;
  }
  e.preventDefault();
}

/**
 * Paste / autofill guard for uncontrolled decimal inputs.
 * Strips invalid chars and removes a leading dot so the result always
 * matches /^\d+(\.\d*)?$/ or is empty.
 */
export function onDecimalInput(e: React.FormEvent<HTMLInputElement>): void {
  const el = e.currentTarget;
  const v = el.value;
  if (v === "" || /^\d+(\.\d*)?$/.test(v)) return;
  const stripped = v.replace(/[^\d.]/g, "").replace(/^\.+/, "");
  const parts = stripped.split(".");
  el.value = parts.length > 2 ? parts[0] + "." + parts.slice(1).join("") : stripped;
}

export function onIntegerKeyDown(e: React.KeyboardEvent<HTMLInputElement>): void {
  const nav = ["Backspace", "Delete", "Tab", "ArrowLeft", "ArrowRight", "Home", "End"];
  if (nav.includes(e.key)) return;
  if (/^\d$/.test(e.key)) return;
  e.preventDefault();
}

export function onIntegerInput(e: React.FormEvent<HTMLInputElement>): void {
  const el = e.currentTarget;
  const v = el.value;
  if (v === "" || /^\d+$/.test(v)) return;
  el.value = v.replace(/\D/g, "");
}
