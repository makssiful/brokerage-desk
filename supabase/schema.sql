-- =============================================================================
-- Brokerage Desk v2 — Shared Multi-User Supabase Schema + Row-Level Security
-- Run this once in your Supabase SQL Editor (https://supabase.com/dashboard).
-- Enables:
--   • Live multi-user sync via Supabase Realtime
--   • Workspace Share roles: owner | editor | contributor | viewer
--   • Server-enforced RLS (Viewers read-only, Contributors edit, only Owner/Editor wipe)
--   • Pending email invites auto-claimed on sign-in
-- =============================================================================

create extension if not exists "pgcrypto";

-- 1. Workspaces & Membership
create table if not exists public.workspaces (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

create table if not exists public.workspace_members (
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  email text not null,
  display_name text not null default '',
  role text not null check (role in ('owner', 'editor', 'contributor', 'viewer')),
  created_at timestamptz not null default now(),
  primary key (workspace_id, user_id)
);

create table if not exists public.workspace_invites (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  email text not null,
  role text not null check (role in ('editor', 'contributor', 'viewer')),
  invited_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (workspace_id, email)
);

-- 2. Domain Data Tables (scoped by workspace_id)
create table if not exists public.accounts (
  id uuid primary key,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  account_name text not null,
  account_type text not null default 'FF',
  account_ref_no text not null default '',
  folder_info text not null default '',
  important_flags jsonb not null default '[]'::jsonb,
  billing_email text not null default '',
  ach_pms boolean not null default false,
  billing_rules text not null default '',
  fees_schedule text not null default '',
  fee_rules jsonb not null default '{}'::jsonb,
  contacts jsonb not null default '[]'::jsonb,
  general_notes text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_accounts_workspace on public.accounts(workspace_id);

create table if not exists public.importers (
  id uuid primary key,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  consignee_name text not null,
  poa_channel text not null default 'THROUGH_FF',
  account_ids jsonb not null default '[]'::jsonb,
  importer_no text not null default '',
  poa_status text not null default 'ACTIVE',
  poa_ref_no text not null default '',
  poa_signed_date text not null default '',
  poa_expiry text not null default '',
  poa_signer text not null default '',
  bond_type text not null default 'CONTINUOUS',
  bond_no text not null default '',
  bond_surety_code text not null default '',
  bond_expiry text not null default '',
  default_port text not null default '',
  contacts jsonb not null default '[]'::jsonb,
  standing_doc_requirements jsonb not null default '[]'::jsonb,
  important_flags jsonb not null default '[]'::jsonb,
  importer_notes text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_importers_workspace on public.importers(workspace_id);

create table if not exists public.hts_records (
  id uuid primary key,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  importer_id uuid references public.importers(id) on delete set null,
  sku text not null default '',
  netchb_ref_no text not null default '',
  hts_code text not null,
  hts_norm text not null default '',
  secondary_hts text not null default '',
  item_desc text not null default '',
  country_of_origin text not null default '',
  manufacturer_id text not null default '',
  special_program text not null default '',
  duty_rate text not null default '',
  flags jsonb not null default '[]'::jsonb,
  adcvd_case_no text not null default '',
  unit1 text not null default '',
  unit2 text not null default '',
  ruling_ref text not null default '',
  verified_by text not null default '',
  verified_at text not null default '',
  item_notes text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_hts_workspace on public.hts_records(workspace_id);
create index if not exists idx_hts_importer on public.hts_records(importer_id);
create index if not exists idx_hts_norm on public.hts_records(hts_norm);

create table if not exists public.audit_log (
  id uuid primary key,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  timestamp timestamptz not null default now(),
  actor text not null,
  action text not null,
  entity_type text not null,
  entity_id text not null default '',
  summary text not null default ''
);
create index if not exists idx_audit_workspace_ts on public.audit_log(workspace_id, timestamp desc);

create table if not exists public.workspace_meta (
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  key text not null,
  value jsonb not null,
  updated_at timestamptz not null default now(),
  primary key (workspace_id, key)
);

-- 3. Security Helper Functions (SECURITY DEFINER to avoid recursive RLS)
create or replace function public.get_workspace_role(p_workspace_id uuid)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select role from public.workspace_members
  where workspace_id = p_workspace_id and user_id = auth.uid()
  limit 1;
$$;

create or replace function public.is_workspace_member(p_workspace_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.workspace_members
    where workspace_id = p_workspace_id and user_id = auth.uid()
  );
$$;

create or replace function public.can_write_workspace(p_workspace_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(public.get_workspace_role(p_workspace_id) in ('owner', 'editor', 'contributor'), false);
$$;

create or replace function public.can_admin_workspace(p_workspace_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(public.get_workspace_role(p_workspace_id) in ('owner', 'editor'), false);
$$;

-- 4. RPC: Create Workspace + Add Creator as Owner Atomically
create or replace function public.create_workspace(p_name text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
  v_email text;
begin
  if auth.uid() is null then
    raise exception 'Authentication required';
  end if;
  select coalesce(email, '') into v_email from auth.users where id = auth.uid();
  insert into public.workspaces (name, created_by)
  values (coalesce(nullif(trim(p_name), ''), 'Brokerage Desk'), auth.uid())
  returning id into v_id;

  insert into public.workspace_members (workspace_id, user_id, email, display_name, role)
  values (v_id, auth.uid(), lower(v_email), split_part(v_email, '@', 1), 'owner');

  return v_id;
end;
$$;

-- 5. RPC: Claim Pending Email Invites on Sign-In
create or replace function public.accept_pending_invites()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_email text;
  v_count integer := 0;
  r record;
begin
  if auth.uid() is null then
    return 0;
  end if;
  select lower(coalesce(email, '')) into v_email from auth.users where id = auth.uid();
  if v_email = '' then
    return 0;
  end if;

  for r in
    select * from public.workspace_invites where lower(email) = v_email
  loop
    insert into public.workspace_members (workspace_id, user_id, email, display_name, role)
    values (r.workspace_id, auth.uid(), v_email, split_part(v_email, '@', 1), r.role)
    on conflict (workspace_id, user_id) do update set role = excluded.role;

    delete from public.workspace_invites where id = r.id;
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;

-- 6. RPC: Wipe Workspace (Strictly Owner or Editor ONLY)
create or replace function public.wipe_workspace(p_workspace_id uuid, p_actor text default 'Broker')
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.can_admin_workspace(p_workspace_id) then
    raise exception 'Only Workspace Owners and Editors can wipe the database.';
  end if;

  delete from public.hts_records where workspace_id = p_workspace_id;
  delete from public.importers where workspace_id = p_workspace_id;
  delete from public.accounts where workspace_id = p_workspace_id;
  delete from public.workspace_meta where workspace_id = p_workspace_id and key in ('entry_draft', 'cbp_fee_override');

  insert into public.audit_log (id, workspace_id, timestamp, actor, action, entity_type, entity_id, summary)
  values (gen_random_uuid(), p_workspace_id, now(), p_actor, 'WIPE', 'system', 'all', 'Wiped workspace database and overrides');
end;
$$;

-- 7. Enable Row-Level Security & Policies
alter table public.workspaces enable row level security;
alter table public.workspace_members enable row level security;
alter table public.workspace_invites enable row level security;
alter table public.accounts enable row level security;
alter table public.importers enable row level security;
alter table public.hts_records enable row level security;
alter table public.audit_log enable row level security;
alter table public.workspace_meta enable row level security;

-- Workspaces
create policy "workspaces_select" on public.workspaces
  for select using (public.is_workspace_member(id));
create policy "workspaces_update" on public.workspaces
  for update using (public.can_admin_workspace(id));
create policy "workspaces_delete" on public.workspaces
  for delete using (public.get_workspace_role(id) = 'owner');

-- Workspace Members
create policy "members_select" on public.workspace_members
  for select using (public.is_workspace_member(workspace_id));
create policy "members_update" on public.workspace_members
  for update using (
    public.get_workspace_role(workspace_id) = 'owner'
    or (public.get_workspace_role(workspace_id) = 'editor' and role in ('contributor', 'viewer'))
  );
create policy "members_delete" on public.workspace_members
  for delete using (
    user_id = auth.uid()
    or public.get_workspace_role(workspace_id) = 'owner'
    or (public.get_workspace_role(workspace_id) = 'editor' and role in ('contributor', 'viewer'))
  );

-- Workspace Invites
create policy "invites_select" on public.workspace_invites
  for select using (public.can_admin_workspace(workspace_id));
create policy "invites_insert" on public.workspace_invites
  for insert with check (
    public.get_workspace_role(workspace_id) = 'owner'
    or (public.get_workspace_role(workspace_id) = 'editor' and role in ('contributor', 'viewer'))
  );
create policy "invites_delete" on public.workspace_invites
  for delete using (public.can_admin_workspace(workspace_id));

-- Accounts, Importers, HTS Records: Viewers read; Contributors/Editors/Owners insert/update/delete
create policy "accounts_select" on public.accounts
  for select using (public.is_workspace_member(workspace_id));
create policy "accounts_write" on public.accounts
  for all using (public.can_write_workspace(workspace_id))
  with check (public.can_write_workspace(workspace_id));

create policy "importers_select" on public.importers
  for select using (public.is_workspace_member(workspace_id));
create policy "importers_write" on public.importers
  for all using (public.can_write_workspace(workspace_id))
  with check (public.can_write_workspace(workspace_id));

create policy "hts_select" on public.hts_records
  for select using (public.is_workspace_member(workspace_id));
create policy "hts_write" on public.hts_records
  for all using (public.can_write_workspace(workspace_id))
  with check (public.can_write_workspace(workspace_id));

-- Audit Log: Members read; Writers append; never mutated directly
create policy "audit_select" on public.audit_log
  for select using (public.is_workspace_member(workspace_id));
create policy "audit_insert" on public.audit_log
  for insert with check (public.can_write_workspace(workspace_id));

-- Workspace Meta (Entry Drafts & CBP Fee Overrides): Members read; Writers update drafts, Admins update fees
create policy "meta_select" on public.workspace_meta
  for select using (public.is_workspace_member(workspace_id));
create policy "meta_write" on public.workspace_meta
  for all using (
    case when key = 'cbp_fee_override' then public.can_admin_workspace(workspace_id)
    else public.can_write_workspace(workspace_id) end
  )
  with check (
    case when key = 'cbp_fee_override' then public.can_admin_workspace(workspace_id)
    else public.can_write_workspace(workspace_id) end
  );

-- 8. Enable Live Realtime Broadcasts
alter publication supabase_realtime add table public.accounts;
alter publication supabase_realtime add table public.importers;
alter publication supabase_realtime add table public.hts_records;
alter publication supabase_realtime add table public.audit_log;
alter publication supabase_realtime add table public.workspace_meta;
alter publication supabase_realtime add table public.workspace_members;
