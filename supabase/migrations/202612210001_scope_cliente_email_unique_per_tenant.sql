-- The email uniqueness constraint on clientes ("uq_clientes_email_norm") was
-- global across the whole table, not scoped per tenant. Onboarding a second
-- tenant ("Tuchefit") surfaced this immediately: a client whose email
-- already exists as one of Tools4Care's own customers (tenant_id = null)
-- could not be added under the new tenant at all — "duplicate key value
-- violates unique constraint uq_clientes_email_norm". Two different
-- businesses on this shared platform must be able to have a customer with
-- the same email; this mirrors the duplicate-barcode fix already done for
-- productos.codigo (202612150002) — same failure class, same fix shape.
--
-- The exact original definition isn't tracked in any migration (it predates
-- this migration history, like the base clientes/productos/ventas tables),
-- so this drops it dynamically by introspecting pg_constraint/pg_indexes
-- instead of assuming its exact name/shape, then replaces it with a
-- (tenant_id, normalized email) unique index. NULLS NOT DISTINCT on
-- tenant_id groups all of Tools4Care's own (tenant_id IS NULL) clients
-- together as one tenant for this purpose, matching the existing
-- current_user_tenant_id()/tenant_id convention used everywhere else; the
-- partial WHERE excludes blank/null emails entirely so multiple clients
-- with no email on file never collide with each other.

do $$
declare
  rec record;
begin
  for rec in
    select con.conname as name, 'constraint' as kind
    from pg_constraint con
    join pg_class rel on rel.oid = con.conrelid
    where rel.relname = 'clientes'
      and con.contype = 'u'
      and exists (
        select 1 from unnest(con.conkey) as colnum
        join pg_attribute att on att.attrelid = con.conrelid and att.attnum = colnum
        where att.attname = 'email'
      )
    union all
    select indexname as name, 'index' as kind
    from pg_indexes
    where tablename = 'clientes'
      and indexdef ilike '%unique%'
      and indexdef ilike '%email%'
      and indexname not in (
        select con.conname from pg_constraint con
        join pg_class rel on rel.oid = con.conrelid
        where rel.relname = 'clientes'
      )
  loop
    if rec.kind = 'constraint' then
      execute format('alter table public.clientes drop constraint %I', rec.name);
    else
      execute format('drop index if exists %I', rec.name);
    end if;
  end loop;
end $$;

create unique index if not exists uq_clientes_tenant_email_norm
  on public.clientes (tenant_id, lower(btrim(email)))
  nulls not distinct
  where email is not null and btrim(email) <> '';
