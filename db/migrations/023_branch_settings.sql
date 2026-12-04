-- Per-branch overrides for invoice prefix, contact info, and logo.
-- NULL means "inherit from global settings".
alter table branches
  add column if not exists email          text,
  add column if not exists invoice_prefix text,
  add column if not exists logo           bytea,
  add column if not exists logo_type      text,
  add column if not exists logo_version   integer not null default 0;
