-- Lets a client opt out of marketing/announcement emails (e.g. the store
-- launch announcement) without touching their ability to receive
-- transactional emails (receipts, order updates). Required for CAN-SPAM
-- compliance on any bulk email.

alter table public.clientes
  add column if not exists email_opt_out boolean not null default false;

-- Public, anon-callable function so the unsubscribe link in an email can
-- work with no login. Takes the client's id directly; this is the standard
-- low-friction unsubscribe pattern and carries no sensitive data beyond
-- flipping one boolean on a row the link's id already names.
create or replace function public.unsubscribe_cliente_email(p_cliente_id uuid)
returns void
language sql
security definer
set search_path = public
as $$
  update public.clientes set email_opt_out = true where id = p_cliente_id;
$$;

revoke all on function public.unsubscribe_cliente_email(uuid) from public;
grant execute on function public.unsubscribe_cliente_email(uuid) to anon, authenticated;
