-- barberias (the barbershop/route directory shown as the "Barbershop"
-- autocomplete on the New Client form) had RLS enabled but only a blanket
-- "authenticated" policy (USING(true), 202608240007) — the same gap already
-- found and fixed for clientes/productos/ventas/cierres_dia/gastos_conductor.
-- Found while onboarding a second tenant ("Tuchefit"): its New Client form
-- was suggesting barbershop addresses that belong to Tools4Care's own
-- route, and a Tuchefit barbershop would equally have leaked back to
-- Tools4Care. Mirrors the established pattern exactly; NULL tenant_id
-- (Tools4Care's own existing data) needs no backfill.

alter table public.barberias add column if not exists tenant_id uuid references tenants(id) on delete set null;
create index if not exists barberias_tenant_id_idx on public.barberias(tenant_id);

drop trigger if exists trg_barberias_stamp_tenant on public.barberias;
create trigger trg_barberias_stamp_tenant before insert on public.barberias
  for each row execute function stamp_tenant_id();

drop policy if exists barberias_authenticated_access on public.barberias;

create policy "barberias_tenant_isolation" on public.barberias for all
  using (auth.role() = 'authenticated' and tenant_id is not distinct from current_user_tenant_id())
  with check (auth.role() = 'authenticated' and tenant_id is not distinct from current_user_tenant_id());
