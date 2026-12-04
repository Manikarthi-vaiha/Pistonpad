create table vehicle_invoice_payments (
  id          serial primary key,
  invoice_id  int not null references vehicle_invoices(id) on delete cascade,
  mode        text not null,
  amount      numeric(12,2) not null,
  sort_order  int not null default 0,
  created_at  timestamptz not null default now()
);
create index on vehicle_invoice_payments(invoice_id);
