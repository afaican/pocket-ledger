-- Pocket Ledger schema: households (a family), their members, and everything they track.
-- Every table is protected by row level security: you only ever see rows of households you belong to.

create extension if not exists pgcrypto;

create table households (
  id uuid primary key default gen_random_uuid(),
  name text not null default 'Our household',
  created_by uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

create table household_members (
  household_id uuid not null references households(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null default 'member' check (role in ('owner','member')),
  display_name text,
  joined_at timestamptz not null default now(),
  primary key (household_id, user_id)
);
create index on household_members(user_id);

create table invites (
  code text primary key default upper(substr(encode(gen_random_bytes(6),'hex'),1,8)),
  household_id uuid not null references households(id) on delete cascade,
  created_by uuid not null references auth.users(id) on delete cascade,
  expires_at timestamptz not null default now() + interval '7 days'
);

create table transactions (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references households(id) on delete cascade,
  date date not null,
  amount numeric(12,2) not null check (amount >= 0),
  note text not null default '',
  category text not null default 'Uncategorized',
  merchant text not null default '',
  source text not null default 'manual' check (source in ('manual','csv','plaid')),
  account text,
  external_id text,             -- Plaid transaction id or CSV row hash, for de-duplication
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (household_id, external_id)
);
create index on transactions(household_id, date desc);

create table subscriptions (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references households(id) on delete cascade,
  name text not null,
  amount numeric(12,2) not null check (amount >= 0),
  cycle text not null check (cycle in ('weekly','monthly','quarterly','yearly')),
  category text not null default 'Other',
  first_date date not null,
  merchant text not null default '',
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index on subscriptions(household_id);

create table settings (
  household_id uuid primary key references households(id) on delete cascade,
  currency text not null default 'USD',
  balance numeric(12,2),
  balance_date date,
  balance_source text,
  payday date,
  pay_cycle text not null default 'biweekly' check (pay_cycle in ('weekly','biweekly','monthly')),
  buffer numeric(12,2) not null default 100,
  dismissed text[] not null default '{}'
);

-- Bank connections. Access tokens never leave the server: no policy grants clients any access,
-- so only Edge Functions using the service role can read this table.
create table plaid_items (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references households(id) on delete cascade,
  item_id text not null unique,
  access_token text not null,
  institution text,
  cursor text,
  status text not null default 'ok',
  last_sync timestamptz,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create table plaid_link_sessions (
  link_token text primary key,
  household_id uuid not null references households(id) on delete cascade,
  created_by uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

-- Safe, client-visible view of bank connections (no tokens).
create view bank_connections with (security_invoker = true) as
  select id, household_id, institution, status, last_sync, created_at from plaid_items;

-- ---------- membership helper ----------
create or replace function is_member(hh uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from household_members where household_id = hh and user_id = auth.uid());
$$;

-- ---------- row level security ----------
alter table households enable row level security;
alter table household_members enable row level security;
alter table invites enable row level security;
alter table transactions enable row level security;
alter table subscriptions enable row level security;
alter table settings enable row level security;
alter table plaid_items enable row level security;
alter table plaid_link_sessions enable row level security;

create policy "members read household" on households for select using (is_member(id));
create policy "owner renames household" on households for update using (
  exists (select 1 from household_members m where m.household_id = id and m.user_id = auth.uid() and m.role = 'owner'));

create policy "members see each other" on household_members for select using (is_member(household_id));
create policy "edit own member row" on household_members for update using (user_id = auth.uid());
create policy "leave household" on household_members for delete using (user_id = auth.uid());

create policy "members see invites" on invites for select using (is_member(household_id));

create policy "members use transactions" on transactions for all
  using (is_member(household_id)) with check (is_member(household_id));
create policy "members use subscriptions" on subscriptions for all
  using (is_member(household_id)) with check (is_member(household_id));
create policy "members use settings" on settings for all
  using (is_member(household_id)) with check (is_member(household_id));
-- plaid_items needs a select policy for the security_invoker view; it exposes rows, and the view hides the token column.
create policy "members see their bank items" on plaid_items for select using (is_member(household_id));
revoke select on plaid_items from anon, authenticated;
grant select (id, household_id, institution, status, last_sync, created_at) on plaid_items to authenticated;
grant select on bank_connections to authenticated;

-- ---------- functions the app calls ----------
create or replace function create_household(hh_name text, my_name text) returns uuid
language plpgsql security definer set search_path = public as $$
declare hh uuid;
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  insert into households(name, created_by) values (coalesce(nullif(hh_name,''),'Our household'), auth.uid()) returning id into hh;
  insert into household_members(household_id, user_id, role, display_name) values (hh, auth.uid(), 'owner', my_name);
  insert into settings(household_id) values (hh);
  return hh;
end $$;

create or replace function create_invite(hh uuid) returns text
language plpgsql security definer set search_path = public as $$
declare c text;
begin
  if not is_member(hh) then raise exception 'Not a member of this household'; end if;
  insert into invites(household_id, created_by) values (hh, auth.uid()) returning code into c;
  return c;
end $$;

create or replace function join_household(invite_code text, my_name text) returns uuid
language plpgsql security definer set search_path = public as $$
declare hh uuid;
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  select household_id into hh from invites where code = upper(trim(invite_code)) and expires_at > now();
  if hh is null then raise exception 'That invite code is wrong or has expired. Ask for a new one.'; end if;
  insert into household_members(household_id, user_id, role, display_name) values (hh, auth.uid(), 'member', my_name)
    on conflict do nothing;
  return hh;
end $$;

revoke execute on function create_household, create_invite, join_household from anon;

-- Live updates so family members see each other's changes right away.
alter publication supabase_realtime add table transactions, subscriptions, settings;
