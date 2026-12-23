alter table public.online_product_meta
  add column if not exists show_out_of_stock boolean not null default false;
