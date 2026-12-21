-- The New/Edit Supplier form has always collected notes, website, and
-- payment terms, but the suplidores table never had matching columns —
-- notas, website, terminos. Saving silently dropped website/terms, and any
-- supplier with a Notes value failed outright ("Could not find the 'notas'
-- column"), confirmed live while onboarding a second tenant. Pre-existing
-- bug, unrelated to this week's tenant-isolation work.

alter table public.suplidores add column if not exists notas text;
alter table public.suplidores add column if not exists website text;
alter table public.suplidores add column if not exists terminos text;
