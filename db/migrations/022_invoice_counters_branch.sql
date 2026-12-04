-- Invoice counters need to be per-branch so each branch has its own sequential numbering.
-- Existing counter row(s) become the Main Branch counter.

alter table invoice_counters add column branch_id int not null references branches(id) default 1;

-- Drop the old primary key (fy alone) and replace with (branch_id, fy).
alter table invoice_counters drop constraint invoice_counters_pkey;
alter table invoice_counters add primary key (branch_id, fy);
alter table invoice_counters alter column branch_id drop default;
