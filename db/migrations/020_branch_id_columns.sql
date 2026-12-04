-- Add branch_id to all branch-specific tables; backfill existing rows to branch 1 (Main Branch).

-- Products
alter table products add column branch_id int references branches(id);
update products set branch_id = 1;
alter table products alter column branch_id set not null;
alter table products alter column branch_id set default 1;

-- Invoices
alter table invoices add column branch_id int references branches(id);
update invoices set branch_id = 1;
alter table invoices alter column branch_id set not null;
alter table invoices alter column branch_id set default 1;

-- Purchases (stock inward)
alter table purchases add column branch_id int references branches(id);
update purchases set branch_id = 1;
alter table purchases alter column branch_id set not null;
alter table purchases alter column branch_id set default 1;

-- Expenses
alter table expenses add column branch_id int references branches(id);
update expenses set branch_id = 1;
alter table expenses alter column branch_id set not null;
alter table expenses alter column branch_id set default 1;

-- Vehicles
alter table vehicles add column branch_id int references branches(id);
update vehicles set branch_id = 1;
alter table vehicles alter column branch_id set not null;
alter table vehicles alter column branch_id set default 1;

-- Customers
alter table customers add column branch_id int references branches(id);
update customers set branch_id = 1;
alter table customers alter column branch_id set not null;
alter table customers alter column branch_id set default 1;

-- Stock movements (direct branch_id for fast per-branch reporting)
alter table stock_movements add column branch_id int references branches(id);
update stock_movements set branch_id = 1;
alter table stock_movements alter column branch_id set not null;
alter table stock_movements alter column branch_id set default 1;

-- Audit logs (nullable — historical logs predate branches)
alter table audit_logs add column branch_id int references branches(id);
update audit_logs set branch_id = 1;
