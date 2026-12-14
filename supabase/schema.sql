-- Supabase sync schema for Repertorio de Xadrez V3.
-- Apply in Supabase SQL Editor. Every row belongs to auth.uid().
-- Payloads preserve the existing IndexedDB records without changing their shape.

create table if not exists public.sync_repertoires (
  user_id uuid not null references auth.users(id) on delete cascade,
  record_id text not null,
  payload jsonb not null,
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  primary key (user_id, record_id)
);

create table if not exists public.sync_positions (
  user_id uuid not null references auth.users(id) on delete cascade,
  record_id text not null,
  repertoire_id text,
  payload jsonb not null,
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  primary key (user_id, record_id)
);

create index if not exists sync_positions_user_repertoire_idx
  on public.sync_positions (user_id, repertoire_id);

create table if not exists public.sync_reviews (
  user_id uuid not null references auth.users(id) on delete cascade,
  record_id text not null,
  position_id text,
  payload jsonb not null,
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  primary key (user_id, record_id)
);

create index if not exists sync_reviews_user_position_idx
  on public.sync_reviews (user_id, position_id);

alter table public.sync_repertoires enable row level security;
alter table public.sync_positions enable row level security;
alter table public.sync_reviews enable row level security;

drop policy if exists "Users manage their own repertoires" on public.sync_repertoires;
create policy "Users manage their own repertoires"
  on public.sync_repertoires for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "Users manage their own positions" on public.sync_positions;
create policy "Users manage their own positions"
  on public.sync_positions for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "Users manage their own reviews" on public.sync_reviews;
create policy "Users manage their own reviews"
  on public.sync_reviews for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- Intentionally no public/anon access policies. The publishable key alone
-- cannot read or write any user's records; a signed-in JWT is required.
