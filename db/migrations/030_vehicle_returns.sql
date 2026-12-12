-- Vehicle return receipts (Scenario B: return old bike + optional rebuy)
create table vehicle_return_receipts (
  id                    serial primary key,
  doc_no                text not null unique,
  fy                    text not null,
  seq                   int not null,
  doc_date              date not null,
  original_invoice_id   int not null references vehicle_invoices(id),
  vehicle_id            int not null references vehicles(id),
  party_name            text not null default '',
  party_phone           text not null default '',
  return_value          numeric(12,2) not null,
  deductions            jsonb not null default '[]'::jsonb,
  net_refund            numeric(12,2) not null,
  refund_mode           text not null default '',
  notes                 text not null default '',
  status                text not null default 'issued',
  cancel_reason         text not null default '',
  branch_id             int references branches(id),
  user_id               int references users(id),
  created_at            timestamptz not null default now()
);
create index on vehicle_return_receipts(original_invoice_id);
create index on vehicle_return_receipts(vehicle_id);

-- Link a new sale invoice back to the return that funded it
alter table vehicle_invoices
  add column if not exists return_credit     numeric(12,2),
  add column if not exists return_receipt_id int references vehicle_return_receipts(id);
