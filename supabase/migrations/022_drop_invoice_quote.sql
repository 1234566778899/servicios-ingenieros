-- Aplicar después de publicar la app que usa invoice_items.quote_id (020): la versión anterior todavía lee invoices.quote_id.
alter table public.invoices drop column if exists quote_id;
notify pgrst, 'reload schema';
insert into public.schema_migrations (name) values ('022_drop_invoice_quote.sql') on conflict do nothing;
