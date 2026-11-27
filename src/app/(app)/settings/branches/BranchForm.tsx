"use client";

import { useActionState } from "react";
import { saveBranch, uploadBranchLogo, type BranchFormState } from "./actions";
import { PhoneInput } from "@/lib/phone-input";

const INPUT = "rounded-lg border border-line bg-surface px-3 py-2 text-[13px] text-ink focus:border-primary focus:outline-none";
const LABEL = "text-[13px] font-medium text-ink-2";

export function BranchForm({ id, defaults }: {
  id?: number;
  defaults?: { name: string; address: string; phone: string; email: string; invoice_prefix: string };
}) {
  const [state, action, pending] = useActionState<BranchFormState, FormData>(
    saveBranch.bind(null, id ?? null),
    {},
  );

  return (
    <form action={action} className="flex flex-col gap-4">
      {state.error && <p className="rounded-lg bg-bad/10 px-3 py-2 text-sm text-bad">{state.error}</p>}
      {state.ok && <p className="rounded-lg bg-good/10 px-3 py-2 text-sm text-good">Branch saved.</p>}
      <div className="flex flex-col gap-1">
        <label className={LABEL}>Branch name *</label>
        <input name="name" defaultValue={defaults?.name} required className={INPUT}
          placeholder="e.g. Anna Nagar, Tambaram" />
      </div>
      <div className="flex flex-col gap-1">
        <label className={LABEL}>Address</label>
        <input name="address" defaultValue={defaults?.address} className={INPUT} />
      </div>
      <div className="flex flex-col gap-1">
        <label className={LABEL}>Phone</label>
        <PhoneInput name="phone" defaultValue={defaults?.phone ?? ""} />
      </div>
      <div className="flex flex-col gap-1">
        <label className={LABEL}>Email</label>
        <input name="email" defaultValue={defaults?.email} type="email" className={INPUT} />
      </div>
      <div className="flex flex-col gap-1">
        <label className={LABEL}>Invoice prefix</label>
        <input name="invoice_prefix" defaultValue={defaults?.invoice_prefix} className={`${INPUT} font-mono uppercase`}
          maxLength={6} placeholder="e.g. NMK (leave blank to use global)" />
        <p className="text-[11px] text-ink-3">Invoices from this branch: PREFIX/26-27/00001. Leave blank to use the global prefix.</p>
      </div>
      <button type="submit" disabled={pending}
        className="rounded-lg bg-primary px-4 py-2 text-[13px] font-semibold text-primary-ink hover:opacity-90 disabled:opacity-60">
        {pending ? "Saving…" : id ? "Update branch" : "Add branch"}
      </button>
    </form>
  );
}

export function BranchLogoForm({ branchId, hasLogo }: { branchId: number; hasLogo: boolean }) {
  const [state, action, pending] = useActionState<BranchFormState, FormData>(
    uploadBranchLogo.bind(null, branchId),
    {},
  );

  return (
    <form action={action} className="flex flex-col gap-3">
      {state.error && <p className="rounded-lg bg-bad/10 px-3 py-2 text-sm text-bad">{state.error}</p>}
      {state.ok && <p className="rounded-lg bg-good/10 px-3 py-2 text-sm text-good">Logo updated.</p>}
      <div className="flex items-center gap-3">
        <input type="file" name="logo" accept="image/png,image/jpeg,image/webp"
          className="text-[13px] text-ink-2 file:mr-3 file:rounded file:border-0 file:bg-surface-2 file:px-3 file:py-1 file:text-[13px] file:font-medium file:text-ink" />
        <button type="submit" disabled={pending}
          className="shrink-0 rounded-lg bg-primary px-3 py-1.5 text-[13px] font-semibold text-primary-ink hover:opacity-90 disabled:opacity-60">
          {pending ? "Uploading…" : "Upload logo"}
        </button>
      </div>
      {hasLogo && <p className="text-[11px] text-ink-3">This branch has its own logo. Upload a new one to replace it.</p>}
      {!hasLogo && <p className="text-[11px] text-ink-3">No branch logo — using the global logo. PNG, JPG or WebP, under 500 KB.</p>}
    </form>
  );
}
