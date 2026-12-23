-- Email the customer when their order reaches a customer-meaningful status
-- (ready for pickup, shipped, delivered, canceled, refunded). Internal
-- workflow states (processing/preparing) are intentionally skipped.
--
-- IMPORTANT: replace YOUR_SERVICE_ROLE_KEY below with the real service_role
-- key (Supabase Dashboard -> Settings -> API -> service_role secret) before
-- running this. Requires the pg_net extension to be enabled
-- (Dashboard -> Database -> Extensions -> pg_net).

create extension if not exists pg_net;

create or replace function public.notify_order_status_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.status is distinct from old.status
     and new.status in ('ready', 'shipped', 'delivered', 'canceled', 'refunded')
  then
    perform net.http_post(
      url := 'https://gvloygqbavibmpakzdma.supabase.co/functions/v1/send-order-status-email',
      headers := '{"Content-Type":"application/json","Authorization":"Bearer YOUR_SERVICE_ROLE_KEY"}'::jsonb,
      body := jsonb_build_object('order_id', new.id, 'status', new.status)
    );
  end if;
  return new;
end;
$$;

drop trigger if exists orders_notify_status_change on public.orders;
create trigger orders_notify_status_change
  after update on public.orders
  for each row
  execute function public.notify_order_status_change();
