-- Aplicar después de publicar la app que usa invoice_items.quote_id (020): la versión anterior todavía lee invoices.quote_id.
alter table public.invoices drop column if exists quote_id;
-- Las listas ya no muestran tarjetas de estadística (están en Reportes)
drop function if exists public.quote_stats();
drop function if exists public.invoice_stats();
notify pgrst, 'reload schema';
insert into public.schema_migrations (name) values ('022_drop_invoice_quote.sql') on conflict do nothing;
