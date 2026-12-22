-- Launch-blocker fixes for the storefront order pipeline (found via the
-- Dec 22 live test, order #93):
--
-- 1) Make authenticated (admin) access to orders/order_items/
--    order_status_history explicit and unambiguous, instead of relying on
--    whatever generic policy may or may not still apply to these tables.
--    This is what the admin Orders screen's "Order not found" / empty
--    Timeline depends on.
-- 2) finalize_storefront_order() now also records the initial
--    pending -> paid status-history row (it never did), and accepts the
--    fulfillment method so the admin screen can show Pickup vs delivery.
-- 3) Backfill the missing initial status-history row for already-paid
--    orders (including #93) so their Timeline isn't empty retroactively.

-- --- 1. Unambiguous authenticated RLS -----------------------------------

drop policy if exists "authenticated app access" on public.orders;
drop policy if exists orders_authenticated_all on public.orders;
create policy orders_authenticated_all on public.orders
  for all to authenticated
  using (true)
  with check (true);

drop policy if exists "authenticated app access" on public.order_items;
drop policy if exists order_items_authenticated_all on public.order_items;
create policy order_items_authenticated_all on public.order_items
  for all to authenticated
  using (true)
  with check (true);

drop policy if exists "authenticated app access" on public.order_status_history;
drop policy if exists order_status_history_authenticated_all on public.order_status_history;
create policy order_status_history_authenticated_all on public.order_status_history
  for all to authenticated
  using (true)
  with check (true);

-- --- 2. finalize_storefront_order(): shipping_method + initial history ---

alter table public.orders add column if not exists shipping_method text;

create or replace function public.finalize_storefront_order(
  p_order jsonb,
  p_items jsonb
)
returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order_id bigint;
  v_payment_intent_id text := nullif(btrim(p_order->>'payment_intent_id'), '');
  v_stock_applied boolean := false;
begin
  if auth.role() <> 'service_role' then
    raise exception 'Service role required';
  end if;
  if v_payment_intent_id is null then
    raise exception 'payment_intent_id is required';
  end if;
  if coalesce(jsonb_typeof(p_items), '') <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'At least one order item is required';
  end if;

  select id into v_order_id
  from public.orders
  where payment_intent_id = v_payment_intent_id;
  if v_order_id is not null then
    return v_order_id;
  end if;

  insert into public.orders (
    payment_intent_id, amount_total, amount_subtotal, amount_shipping,
    amount_taxes, amount_discount, currency, email, phone, name,
    address_json, status, promo_code, shipping_method
  ) values (
    v_payment_intent_id,
    coalesce((p_order->>'amount_total')::numeric, 0),
    coalesce((p_order->>'amount_subtotal')::numeric, 0),
    coalesce((p_order->>'amount_shipping')::numeric, 0),
    coalesce((p_order->>'amount_taxes')::numeric, 0),
    coalesce((p_order->>'amount_discount')::numeric, 0),
    coalesce(nullif(p_order->>'currency', ''), 'usd'),
    nullif(p_order->>'email', ''),
    nullif(p_order->>'phone', ''),
    nullif(p_order->>'name', ''),
    p_order->'address_json',
    'paid',
    nullif(p_order->>'promo_code', ''),
    nullif(p_order->>'shipping_method', '')
  )
  returning id into v_order_id;

  insert into public.order_status_history (order_id, old_status, new_status, note, changed_by)
  values (v_order_id, 'pending', 'paid', 'Order created from storefront checkout', null);

  insert into public.order_items (
    order_id, producto_id, nombre, qty, precio_unit, marca, codigo, taxable
  )
  select
    v_order_id, item.producto_id, item.nombre, item.qty, item.precio_unit,
    item.marca, item.codigo, coalesce(item.taxable, true)
  from jsonb_to_recordset(p_items) as item(
    producto_id uuid, nombre text, qty integer, precio_unit numeric,
    marca text, codigo text, taxable boolean
  )
  where item.producto_id is not null and item.qty > 0;

  if not exists (select 1 from public.order_items where order_id = v_order_id) then
    raise exception 'No valid order items were supplied';
  end if;

  v_stock_applied := public.apply_online_stock_for_order(v_order_id);
  if exists (
    select 1 from public.order_stock_audit
    where order_id = v_order_id and before_qty < qty
  ) then
    raise exception 'Insufficient inventory to finalize order';
  end if;
  if v_stock_applied then
    update public.orders set stock_applied_at = now() where id = v_order_id;
  end if;

  return v_order_id;
exception
  when unique_violation then
    select id into v_order_id from public.orders where payment_intent_id = v_payment_intent_id;
    if v_order_id is not null then return v_order_id; end if;
    raise;
end;
$$;

revoke all on function public.finalize_storefront_order(jsonb,jsonb) from public, anon, authenticated;
grant execute on function public.finalize_storefront_order(jsonb,jsonb) to service_role;

-- --- 3. Backfill missing initial history rows for already-paid orders ---

insert into public.order_status_history (order_id, old_status, new_status, note, changed_by)
select o.id, 'pending', o.status, 'Backfilled: initial status row', null
from public.orders o
where o.status = 'paid'
  and not exists (
    select 1 from public.order_status_history h where h.order_id = o.id
  );
