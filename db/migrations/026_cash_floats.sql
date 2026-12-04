create table if not exists cash_floats (
  id           bigserial primary key,
  branch_id    int not null references branches(id) on delete cascade,
  given_by     text not null,
  financier_id int references financiers(id) on delete set null,
  amount       numeric(14,2) not null,
  float_date   date not null,
  status       text not null default 'open' check (status in ('open','closed')),
  notes        text,
  created_by   int references users(id) on delete set null,
  created_at   timestamptz not null default now()
);

create table if not exists cash_float_payments (
  id             bigserial primary key,
  float_id       bigint not null references cash_floats(id) on delete cascade,
  payment_date   date not null,
  amount_returned numeric(14,2) not null,
  notes          text,
  created_by     int references users(id) on delete set null,
  created_at     timestamptz not null default now()
);

create index if not exists cash_floats_branch_date on cash_floats(branch_id, float_date);
create index if not exists cash_float_payments_float on cash_float_payments(float_id);
create index if not exists cash_float_payments_date on cash_float_payments(payment_date);
