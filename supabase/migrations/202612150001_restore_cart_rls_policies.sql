-- Launch-day critical fix: 202608240029_enforce_cart_ownership_rls.sql
-- dropped every policy on carts/cart_items (carts_insert_own,
-- carts_select_own, carts_update_own, carts_delete_own,
-- cart_items_rw_by_cart, and the older *_public/*_any/*_all variants) and
-- never added replacements. RLS stayed enabled with zero policies, which
-- means default-deny — every insert (guest AND signed-in) has been
-- failing with "new row violates row-level security policy for table
-- carts" since that migration, confirmed live on 2026-12-15.
--
-- Restores ownership-scoped access using the same identity rule the app
-- already relies on elsewhere (create_payment_intent, etc.): a signed-in
-- user owns rows where carts.user_id = auth.uid(); a guest owns rows
-- where carts.anon_id matches the x-ev-anon header the Supabase client
-- already sends on every request (see src/supabaseClient.js).

alter table public.carts enable row level security;
alter table public.cart_items enable row level security;

drop policy if exists "carts_select_own" on public.carts;
drop policy if exists "carts_insert_own" on public.carts;
drop policy if exists "carts_update_own" on public.carts;
drop policy if exists "carts_delete_own" on public.carts;

create policy "carts_select_own" on public.carts for select to anon, authenticated
  using (
    (user_id is not null and user_id = (select auth.uid()))
    or (anon_id is not null and anon_id = (select current_setting('request.headers', true)::json ->> 'x-ev-anon'))
  );

create policy "carts_insert_own" on public.carts for insert to anon, authenticated
  with check (
    (user_id is not null and user_id = (select auth.uid()))
    or (anon_id is not null and anon_id = (select current_setting('request.headers', true)::json ->> 'x-ev-anon'))
  );

create policy "carts_update_own" on public.carts for update to anon, authenticated
  using (
    (user_id is not null and user_id = (select auth.uid()))
    or (anon_id is not null and anon_id = (select current_setting('request.headers', true)::json ->> 'x-ev-anon'))
  )
  with check (
    (user_id is not null and user_id = (select auth.uid()))
    or (anon_id is not null and anon_id = (select current_setting('request.headers', true)::json ->> 'x-ev-anon'))
  );

create policy "carts_delete_own" on public.carts for delete to anon, authenticated
  using (
    (user_id is not null and user_id = (select auth.uid()))
    or (anon_id is not null and anon_id = (select current_setting('request.headers', true)::json ->> 'x-ev-anon'))
  );

drop policy if exists "cart_items_rw_by_cart" on public.cart_items;

create policy "cart_items_rw_by_cart" on public.cart_items for all to anon, authenticated
  using (
    exists (
      select 1 from public.carts c
      where c.id = cart_items.cart_id
        and (
          (c.user_id is not null and c.user_id = (select auth.uid()))
          or (c.anon_id is not null and c.anon_id = (select current_setting('request.headers', true)::json ->> 'x-ev-anon'))
        )
    )
  )
  with check (
    exists (
      select 1 from public.carts c
      where c.id = cart_items.cart_id
        and (
          (c.user_id is not null and c.user_id = (select auth.uid()))
          or (c.anon_id is not null and c.anon_id = (select current_setting('request.headers', true)::json ->> 'x-ev-anon'))
        )
    )
  );
