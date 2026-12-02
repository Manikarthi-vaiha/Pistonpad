import { sql } from "./db";

export type AuditEntity = "vehicle" | "expense" | "invoice" | "product" | "stock" | "customer" | "settings" | "finance" | "cash_float";

/** Fire-and-forget audit entry. Never throws — logging failure must not break the caller. */
export function audit(
  entity: AuditEntity,
  action: string,
  summary: string,
  opts: { entityId?: number | null; userId?: number | null; userName?: string | null; branchId?: number | null } = {},
) {
  sql`insert into audit_logs (entity_type, entity_id, action, summary, user_id, user_name, branch_id)
      values (${entity}, ${opts.entityId ?? null}, ${action}, ${summary}, ${opts.userId ?? null}, ${opts.userName ?? null}, ${opts.branchId ?? null})`
    .catch(() => {/* swallow — logging must never break the main flow */});
}
