-- The same barcode/UPC can legitimately be printed on two or more different
-- products — very common with generic/import items (e.g. EBSD/Estevez). The
-- catalog already lives with one such duplicate in production
-- (075720481279 exists on 2 records), so the UNIQUE constraint added by
-- 202611060002_scope_producto_codigo_unique_per_tenant.sql is wrong, not just
-- inconvenient: it blocks adding a second, legitimately distinct product that
-- happens to share a code with an existing one.
--
-- Drop the uniqueness guarantee but keep a plain (non-unique) index on
-- (tenant_id, codigo) — it's still the lookup pattern every barcode/code
-- search uses.

alter table public.productos
  drop constraint if exists productos_tenant_codigo_key;

create index if not exists idx_productos_tenant_codigo
  on public.productos (tenant_id, codigo);
