-- Down payment method for finance/loan sales
alter table vehicle_invoices
  add column if not exists buyer_down_payment_mode text not null default '';
