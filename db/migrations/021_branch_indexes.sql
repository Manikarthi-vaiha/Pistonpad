-- Indexes on branch_id for query performance; drop temporary DEFAULT 1 so new rows must be explicit.

-- Products
create index products_branch_idx on products (branch_id, id desc);
alter table products alter column branch_id drop default;

-- Invoices
create index invoices_branch_idx on invoices (branch_id, invoice_date desc, id desc);
alter table invoices alter column branch_id drop default;

-- Purchases
create index purchases_branch_idx on purchases (branch_id, purchase_date desc, id desc);
alter table purchases alter column branch_id drop default;

-- Expenses
create index expenses_branch_idx on expenses (branch_id, expense_date desc, id desc);
alter table expenses alter column branch_id drop default;

-- Vehicles
create index vehicles_branch_idx on vehicles (branch_id, status, id desc);
alter table vehicles alter column branch_id drop default;

-- Customers
create index customers_branch_idx on customers (branch_id, id desc);
alter table customers alter column branch_id drop default;

-- Stock movements
create index stock_movements_branch_idx on stock_movements (branch_id, created_at desc);
alter table stock_movements alter column branch_id drop default;

-- Audit logs
create index audit_logs_branch_idx on audit_logs (branch_id, created_at desc);
