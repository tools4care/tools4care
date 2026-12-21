-- Broader sweep after the suplidores/barberias leaks were found live: these
-- tables were all missing tenant_id and relying on the same blanket
-- "authenticated app access" (USING(true)) policy from 202606250002, so a
-- second tenant could read/write another tenant's sale line items, store
-- credit history, cash-register sessions, and seller commission data.
-- Mirrors the established pattern exactly; NULL tenant_id (Tools4Care's own
-- existing data) needs no backfill.

do $$
declare
  tbl text;
begin
  foreach tbl in array array[
    'detalle_ventas',
    'cliente_credito_movimientos',
    'store_cash_sessions',
    'configuraciones_comisiones',
    'comisiones_calculadas'
  ]
  loop
    execute format(
      'alter table public.%I add column if not exists tenant_id uuid references tenants(id) on delete set null',
      tbl
    );
    execute format(
      'create index if not exists %I on public.%I(tenant_id)',
      tbl || '_tenant_id_idx', tbl
    );
    execute format(
      'drop trigger if exists %I on public.%I',
      'trg_' || tbl || '_stamp_tenant', tbl
    );
    execute format(
      'create trigger %I before insert on public.%I for each row execute function stamp_tenant_id()',
      'trg_' || tbl || '_stamp_tenant', tbl
    );
    execute format('drop policy if exists "authenticated app access" on public.%I', tbl);
    execute format(
      'create policy %I on public.%I for all using (auth.role() = ''authenticated'' and tenant_id is not distinct from current_user_tenant_id()) with check (auth.role() = ''authenticated'' and tenant_id is not distinct from current_user_tenant_id())',
      tbl || '_tenant_isolation', tbl
    );
  end loop;
end $$;
