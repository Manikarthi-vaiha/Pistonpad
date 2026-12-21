-- Tracks installment payments made TO the seller when buying a bike.
-- Each row is one payment with its own date, so partial-payment purchase
-- receipts (e.g. ₹50K now, remaining later) are recorded correctly.
create table purchase_payments (
  id          serial primary key,
  invoice_id  int not null references vehicle_invoices(id) on delete cascade,
  mode        text not null,
  amount      numeric(12,2) not null check (amount > 0),
  paid_on     date not null default current_date,
  user_id     int references users(id),
  notes       text not null default '',
  created_at  timestamptz not null default now()
);
create index on purchase_payments(invoice_id);
create index on purchase_payments(paid_on);
