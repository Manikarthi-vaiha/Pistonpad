"use client";
import { useState } from "react";

const TITLES = ["Mr", "Mrs", "Ms", "Dr"];

function parseTitle(value: string): [string, string] {
  for (const t of TITLES) {
    if (value.startsWith(t + " ")) return [t, value.slice(t.length + 1)];
  }
  return ["", value];
}

export function NameWithTitleInput({ name, defaultValue, required, placeholder }: {
  name: string;
  defaultValue?: string;
  required?: boolean;
  placeholder?: string;
}) {
  const [initTitle, initName] = parseTitle(defaultValue ?? "");
  const [title, setTitle] = useState(initTitle);
  const [nameVal, setNameVal] = useState(initName);
  const combined = title ? `${title} ${nameVal}` : nameVal;

  return (
    <>
      <div className="flex h-10 w-full min-w-0 overflow-hidden rounded-lg border border-line-2 bg-surface focus-within:border-primary focus-within:ring-4 focus-within:ring-[var(--ring)]">
        <select
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          aria-label="Title"
          className="shrink-0 border-r border-line-2 bg-surface-2 px-2 text-sm font-medium text-ink focus:outline-none"
        >
          <option value="">—</option>
          {TITLES.map((t) => <option key={t} value={t}>{t}</option>)}
        </select>
        <input
          type="text"
          value={nameVal}
          onChange={(e) => setNameVal(e.target.value)}
          placeholder={placeholder ?? "Full name"}
          required={required}
          aria-label="Name"
          className="h-full flex-1 min-w-0 bg-transparent px-3 text-sm text-ink placeholder:text-ink-3 focus:outline-none"
        />
      </div>
      <input type="hidden" name={name} value={combined} />
    </>
  );
}
