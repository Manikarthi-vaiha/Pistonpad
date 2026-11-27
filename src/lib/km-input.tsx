"use client";
import { onIntegerKeyDown, onIntegerInput } from "@/lib/decimal-input";

export function KmInput({ name, defaultValue, placeholder }: {
  name?: string;
  defaultValue?: string | number;
  placeholder?: string;
}) {
  return (
    <div className="flex h-10 w-full min-w-0 overflow-hidden rounded-lg border border-line-2 bg-surface focus-within:border-primary focus-within:ring-4 focus-within:ring-[var(--ring)]">
      <input
        type="text"
        inputMode="numeric"
        name={name}
        defaultValue={defaultValue}
        placeholder={placeholder ?? "24500"}
        onKeyDown={onIntegerKeyDown}
        onInput={onIntegerInput}
        className="h-full flex-1 min-w-0 bg-transparent px-3 text-sm text-ink placeholder:text-ink-3 focus:outline-none"
      />
      <span className="flex shrink-0 select-none items-center border-l border-line-2 bg-surface-2 px-3 text-sm font-medium text-ink-2">
        km
      </span>
    </div>
  );
}
