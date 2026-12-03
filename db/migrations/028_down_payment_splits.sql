alter table vehicle_invoices
  add column if not exists buyer_down_payment_splits jsonb;
