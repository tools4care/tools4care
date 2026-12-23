-- productos_select_public (anon) currently only lets the public storefront
-- see a product if the Online Store van has cantidad > 0 for it. That's
-- correct for the normal case, but it also silently hides products that
-- online_product_meta.show_out_of_stock explicitly flags to stay listed
-- (disabled, labeled "Out of stock") once their online stock hits 0 —
-- confirmed live: anon could read the Helix Clipper's `productos` row
-- while its online stock was 1, and lost it the moment stock went to 0,
-- even after show_out_of_stock was set to true in online_product_meta
-- (stock_van/online_product_meta themselves stayed readable; only the
-- productos row disappeared from anon's view, so the storefront's embed
-- query got `productos: null` back and dropped the row).
--
-- Extend the policy so a flagged product is also visible at 0 stock,
-- without opening the table beyond what it already exposes.
alter policy "productos_select_public" on public.productos
  using (
    exists (
      select 1
      from public.stock_van sv
      join public.online_product_meta m on m.producto_id = sv.producto_id
      where sv.producto_id = productos.id
        and sv.van_id = 'afdaa066-68ce-4f2e-a60e-349b01517173' -- Online Store van
        and m.visible_online
        and (sv.cantidad > 0 or m.show_out_of_stock)
    )
  );
