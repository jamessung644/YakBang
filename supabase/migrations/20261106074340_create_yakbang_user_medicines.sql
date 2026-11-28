-- New private account data only; existing PilloSuffer catalog tables are unchanged.
-- Apply after review. This file does not contain user medicine fixtures.
create table public.yakbang_user_medicines (
  user_id uuid not null references auth.users(id) on delete cascade,
  item_seq text not null check (item_seq ~ '^[0-9]{6,12}$'),
  item_name text not null check (char_length(btrim(item_name)) between 1 and 1000),
  manufacturer text check (manufacturer is null or char_length(manufacturer) <= 500),
  ingredient_label text check (ingredient_label is null or char_length(ingredient_label) <= 4000),
  created_at timestamptz not null default now(),
  learned_at timestamptz,
  primary key (user_id, item_seq)
);

comment on table public.yakbang_user_medicines is
  'User-selected medicine identities and learning completion. Product labels are display snapshots; official facts must be re-fetched before generating education. No photos, doses, or conditions.';

alter table public.yakbang_user_medicines enable row level security;

-- Revoke inherited Supabase default grants before granting only necessary actions.
revoke all on table public.yakbang_user_medicines from public, anon, authenticated;
grant select, delete on table public.yakbang_user_medicines to authenticated;
grant insert (user_id, item_seq, item_name, manufacturer, ingredient_label)
  on public.yakbang_user_medicines to authenticated;
grant update (learned_at) on public.yakbang_user_medicines to authenticated;

create policy yakbang_medicines_select_own
  on public.yakbang_user_medicines for select to authenticated
  using ((select auth.uid()) = user_id);

create policy yakbang_medicines_insert_own
  on public.yakbang_user_medicines for insert to authenticated
  with check ((select auth.uid()) = user_id);

create policy yakbang_medicines_delete_own
  on public.yakbang_user_medicines for delete to authenticated
  using ((select auth.uid()) = user_id);

create policy yakbang_medicines_learned_own
  on public.yakbang_user_medicines for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
