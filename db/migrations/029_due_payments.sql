create table vehicle_due_payments (
  id           serial primary key,
  invoice_id   int not null references vehicle_invoices(id) on delete cascade,
  mode         text not null,
  amount       numeric(12,2) not null check (amount > 0),
  collected_on date not null default current_date,
  user_id      int references users(id),
  created_at   timestamptz not null default now()
);
create index on vehicle_due_payments(invoice_id);
create index on vehicle_due_payments(collected_on);
