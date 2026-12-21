-- location_settings (tax rate/name, pole display, receipt/cash-drawer
-- toggles per van) only had a blanket "authenticated" policy (USING(true))
-- — found while fixing why a second tenant had no way to configure sales
-- tax at all. location_settings has no tenant_id of its own (keyed by
-- location_id -> vans.id), so it's scoped here via the same van's
-- tenant_id instead of adding a redundant column.

drop policy if exists location_settings_authenticated_select on public.location_settings;
drop policy if exists location_settings_authenticated_insert on public.location_settings;
drop policy if exists location_settings_authenticated_update on public.location_settings;

create policy "location_settings_tenant_isolation" on public.location_settings for all
  using (
    auth.role() = 'authenticated'
    and exists (
      select 1 from public.vans v
      where v.id = location_settings.location_id
        and v.tenant_id is not distinct from current_user_tenant_id()
    )
  )
  with check (
    auth.role() = 'authenticated'
    and exists (
      select 1 from public.vans v
      where v.id = location_settings.location_id
        and v.tenant_id is not distinct from current_user_tenant_id()
    )
  );
