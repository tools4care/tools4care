-- cierres_dia and gastos_conductor (van day-closes and driver expenses) were
-- never tenant-scoped: 202606250002 enabled RLS on them generically but left
-- a blanket "authenticated app access" policy (USING(true)/WITH CHECK(true)),
-- the exact same failure class already found and fixed for clientes/productos
-- in 202608031 and for ventas in 202608033. A second tenant's van closes and
-- driver expenses were not provably isolated from another tenant's.
--
-- Mirrors 202608031/202608033 exactly: NULL tenant_id = Tools4Care's own
-- existing data (matches usuarios.tenant_id/vans.tenant_id/ventas.tenant_id),
-- so no backfill is needed — existing rows stay NULL and keep working
-- exactly as before for the current (sole) tenant.

alter table cierres_dia add column if not exists tenant_id uuid references tenants(id) on delete set null;
alter table gastos_conductor add column if not exists tenant_id uuid references tenants(id) on delete set null;

create index if not exists cierres_dia_tenant_id_idx on cierres_dia(tenant_id);
create index if not exists gastos_conductor_tenant_id_idx on gastos_conductor(tenant_id);

-- Reuses current_user_tenant_id()/stamp_tenant_id() from 202608031 — the
-- app never has to set tenant_id itself, same as cierres_dia's and
-- gastos_conductor's existing inserts (CierreVan.jsx, CierreDia.jsx,
-- PreCierreVan.jsx) already don't.
drop trigger if exists trg_cierres_dia_stamp_tenant on cierres_dia;
create trigger trg_cierres_dia_stamp_tenant before insert on cierres_dia
  for each row execute function stamp_tenant_id();

drop trigger if exists trg_gastos_conductor_stamp_tenant on gastos_conductor;
create trigger trg_gastos_conductor_stamp_tenant before insert on gastos_conductor
  for each row execute function stamp_tenant_id();

drop policy if exists "authenticated app access" on cierres_dia;
drop policy if exists "authenticated app access" on gastos_conductor;
drop policy if exists "gastos_conductor_all" on gastos_conductor;
drop policy if exists "authenticated manage gastos_conductor" on gastos_conductor;

create policy "cierres_dia_tenant_isolation" on cierres_dia for all
  using (auth.role() = 'authenticated' and tenant_id is not distinct from current_user_tenant_id())
  with check (auth.role() = 'authenticated' and tenant_id is not distinct from current_user_tenant_id());

create policy "gastos_conductor_tenant_isolation" on gastos_conductor for all
  using (auth.role() = 'authenticated' and tenant_id is not distinct from current_user_tenant_id())
  with check (auth.role() = 'authenticated' and tenant_id is not distinct from current_user_tenant_id());
