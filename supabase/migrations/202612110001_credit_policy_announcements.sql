-- New credit policy announcement (effective Jan 1, 2027): credit for
-- machines only (CLIPPER/TRIMMER/SHAVER, max 3 payments), everything else
-- cash/Zelle/Cash App/Venmo/Apple Pay/card. This table only tracks who
-- was sent the announcement SMS and when, so the send queue can skip
-- people already notified — it does not touch balances, cxc_movimientos,
-- or ventas. See the Jan 2027 policy note (Fase 2, POS enforcement) for
-- a separate, not-yet-approved follow-up.

create table if not exists public.credit_policy_announcements (
  id uuid primary key default gen_random_uuid(),
  cliente_id uuid not null references public.clientes(id) on delete cascade,
  segment text not null check (segment in ('with_balance', 'no_balance')),
  balance_at_send numeric(12,2) not null default 0,
  sent_by uuid references auth.users(id) on delete set null,
  sent_at timestamptz not null default now()
);

create index if not exists idx_credit_policy_announcements_cliente
  on public.credit_policy_announcements (cliente_id);

alter table public.credit_policy_announcements enable row level security;

-- Same roles as the rest of the collections/reminders tooling (admin or
-- supervisor — PrivilegedRoute client-side). No tenant_id: this policy
-- campaign is Tools4Care's own business only, not something tenants send.
create policy "credit_policy_announcements_staff_access"
  on public.credit_policy_announcements for all
  to authenticated
  using (exists (
    select 1 from public.usuarios u
    where u.id = auth.uid() and u.activo = true and u.rol in ('admin', 'supervisor')
  ))
  with check (exists (
    select 1 from public.usuarios u
    where u.id = auth.uid() and u.activo = true and u.rol in ('admin', 'supervisor')
  ));
