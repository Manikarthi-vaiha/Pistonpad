alter table purchase_payments add column if not exists is_initial boolean not null default false;

-- Mark existing payments that were inserted at receipt-creation time as initial.
-- Heuristic: payment amount matches the invoice's paid_amount and paid_on = doc_date.
update purchase_payments pp
set is_initial = true
from vehicle_invoices i
where pp.invoice_id = i.id
  and pp.paid_on = i.doc_date
  and pp.amount = i.paid_amount
  and not exists (
    select 1 from purchase_payments pp2
    where pp2.invoice_id = pp.invoice_id and pp2.id <> pp.id
  );
