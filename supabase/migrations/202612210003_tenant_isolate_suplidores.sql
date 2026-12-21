-- suplidores (suppliers) had no tenant_id at all and, like cierres_dia/
-- gastos_conductor/barberias, was swept into the generic "authenticated app
-- access" (USING(true)) policy by 202606250002 — any tenant could see and
-- edit every other tenant's suppliers. Confirmed live: logging in as a
-- second tenant ("Tuchefit") showed Tools4Care's own suppliers (VECINAS,
-- CAPELLY BEAUTY SUPPLY, Proveedor de Prueba) on the Suppliers screen.
-- Mirrors the established pattern exactly; NULL tenant_id (Tools4Care's
-- own existing data) needs no backfill.

alter table public.suplidores add column if not exists tenant_id uuid references tenants(id) on delete set null;
create index if not exists suplidores_tenant_id_idx on public.suplidores(tenant_id);

drop trigger if exists trg_suplidores_stamp_tenant on public.suplidores;
create trigger trg_suplidores_stamp_tenant before insert on public.suplidores
  for each row execute function stamp_tenant_id();

drop policy if exists "authenticated app access" on public.suplidores;

create policy "suplidores_tenant_isolation" on public.suplidores for all
  using (auth.role() = 'authenticated' and tenant_id is not distinct from current_user_tenant_id())
  with check (auth.role() = 'authenticated' and tenant_id is not distinct from current_user_tenant_id());
