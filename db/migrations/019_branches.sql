-- Multiple physical shop locations (branches).
-- Owners see all branches; staff are assigned to one or more via user_branches.

create table branches (
  id          serial primary key,
  name        text not null,
  address     text not null default '',
  phone       text not null default '',
  active      boolean not null default true,
  created_at  timestamptz not null default now()
);

-- Seed the existing single shop as "Main Branch" so all existing data maps to id = 1.
insert into branches (id, name) values (1, 'Main Branch');
select setval('branches_id_seq', 1);

-- Which branches a staff member is assigned to (owners bypass this table entirely).
create table user_branches (
  user_id    int not null references users(id) on delete cascade,
  branch_id  int not null references branches(id) on delete cascade,
  primary key (user_id, branch_id)
);
create index user_branches_branch_idx on user_branches (branch_id, user_id);
