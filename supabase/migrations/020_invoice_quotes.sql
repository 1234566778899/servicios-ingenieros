-- Una factura puede cubrir varias cotizaciones (del mismo cliente y moneda) y una cotización, tener varias facturas.
-- La relación está en cada línea (invoice_items.quote_id): el límite y el saldo por facturar se controlan por cotización.
-- invoices.quote_id queda sin uso; la elimina la 022, cuando la app publicada ya no la lea. Se puede volver a ejecutar.

alter table public.invoice_items add column if not exists quote_id uuid references public.quotes(id);
create index if not exists idx_invoice_items_quote_id on public.invoice_items (quote_id);
do $$
begin
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'invoices' and column_name = 'quote_id') then
    update public.invoice_items i set quote_id = v.quote_id from public.invoices v where v.id = i.invoice_id and v.quote_id is not null and i.quote_id is null;
  end if;
end $$;

-- Lo ya facturado de una cotización, sin contar p_except: importe sin IGV y cantidad por ítem
create or replace function public.quote_billing(p_quote uuid, p_except uuid default null) returns json
language sql stable set search_path = public as $$
  with l as (
    select i.quote_item_id, i.quantity * s.s q, round(i.quantity * i.unit_price, 2) * s.s monto
    from invoice_items i join invoices v on v.id = i.invoice_id, lateral (select case when v.doc_type = 'Nota de crédito' then -1 else 1 end s) s
    where i.quote_id = p_quote and v.id is distinct from p_except
      and (v.status = 'Emitida' or (v.status = 'Borrador' and v.doc_type <> 'Nota de crédito')))
  select json_build_object('billed', coalesce((select sum(monto) from l), 0),
    'items', coalesce((select json_object_agg(quote_item_id, q) from (select quote_item_id, sum(q) q from l where quote_item_id is not null group by 1) x), '{}'::json));
$$;

-- Cotizaciones aprobadas del cliente con saldo por facturar y sus ítems. Incluye las que ya están en p_invoice, sin contar ese comprobante
create or replace function public.billable_quotes(p_client uuid, p_invoice uuid default null) returns json
language plpgsql stable security definer set search_path = public as $$
begin
  if not has_perm('facturas.gestionar') then
    raise exception 'No tienes permiso para gestionar facturas' using errcode = '42501';
  end if;
  return (
    select coalesce(json_agg(json_build_object('id', q.id, 'code', q.code, 'subject', q.subject, 'currency', q.currency, 'exchange_rate', q.exchange_rate, 'igv_rate', q.igv_rate,
      'client_order', q.client_order, 'client_name', q.client_name, 'client_doc', q.client_ruc, 'client_address', q.client_address,
      'subtotal', q.subtotal, 'left', q.subtotal - (b.b ->> 'billed')::numeric,
      'items', (select coalesce(json_agg(json_build_object('id', i.id, 'description', i.description, 'unit', i.unit, 'unit_price', i.unit_price,
          'quantity', i.quantity - coalesce((b.b -> 'items' ->> i.id::text)::numeric, 0)) order by i.position), '[]') from quote_items i where i.quote_id = q.id)) order by q.number desc), '[]')
    from quotes q, lateral (select quote_billing(q.id, p_invoice) b) b
    where q.client_id = p_client and q.status = 'Aprobada'
      and (q.subtotal > (b.b ->> 'billed')::numeric or exists (select 1 from invoice_items i where i.invoice_id = p_invoice and i.quote_id = q.id)));
end $$;
revoke all on function public.billable_quotes(uuid, uuid) from public, anon;
grant execute on function public.billable_quotes(uuid, uuid) to authenticated;

create or replace function public.check_invoice(v public.invoices) returns void
language plpgsql security definer set search_path = public as $$
declare r invoices;
begin
  if v.status <> 'Borrador' then
    raise exception 'El comprobante ya está %', lower(v.status) using errcode = '22023';
  end if;
  if v.total <= 0 then
    raise exception 'Agrega al menos un ítem con precio antes de emitir' using errcode = '22023';
  end if;
  if v.doc_type = 'Factura' and v.client_doc !~ '^[0-9]{11}$' or v.doc_type = 'Factura' and v.client_doc is null then
    raise exception 'Para una factura, el cliente necesita un RUC de 11 dígitos' using errcode = '22023';
  end if;
  if v.doc_type <> 'Nota de crédito' and exists (select 1 from invoice_items i join quotes q on q.id = i.quote_id where i.invoice_id = v.id and q.status <> 'Aprobada') then
    raise exception 'Una de las cotizaciones ya no está aprobada' using errcode = '22023';
  end if;
  if v.ref_invoice_id is not null then
    select * into r from invoices where id = v.ref_invoice_id for update;
    if r.status <> 'Emitida' then
      raise exception 'El comprobante % ya no está emitido', r.code using errcode = '22023';
    end if;
    if v.total + r.credited > r.total then
      raise exception 'Las notas de crédito superan el total de %', r.code using errcode = '22023';
    end if;
  end if;
end $$;

create or replace function public.save_invoice(p_id uuid, p_version int, p_data jsonb, p_items jsonb, p_services uuid[] default '{}') returns public.invoices
language plpgsql security definer set search_path = public as $$
declare
  v invoices; d invoices; r invoices; v_client clients; w record;
  v_new boolean := p_id is null;
  v_ids uuid[];
  v_quotes uuid[];
begin
  if not has_perm('facturas.gestionar') then
    raise exception 'No tienes permiso para gestionar facturas' using errcode = '42501';
  end if;
  if coalesce(jsonb_array_length(p_items), 0) > 500 then
    raise exception 'El comprobante admite hasta 500 ítems' using errcode = '22023';
  end if;
  d := jsonb_populate_record(null::invoices, p_data - 'code' - 'balance');
  if not v_new then
    v := lock_invoice(p_id, p_version);
    if v.status <> 'Borrador' then
      raise exception 'Solo se puede editar un borrador' using errcode = '22023';
    end if;
    -- El origen no cambia al editar
    d.ref_invoice_id := v.ref_invoice_id;
    if v.ref_invoice_id is not null then d.doc_type := 'Nota de crédito'; end if;
  end if;
  d.doc_type := coalesce(d.doc_type, 'Factura');
  if (d.doc_type = 'Nota de crédito') <> (d.ref_invoice_id is not null) then
    raise exception 'La nota de crédito se crea desde el comprobante que corrige' using errcode = '22023';
  end if;
  if d.ref_invoice_id is not null then
    select * into r from invoices where id = d.ref_invoice_id for update;
    d.client_id := r.client_id; d.currency := r.currency; d.igv_rate := r.igv_rate;
    d.exchange_rate := r.exchange_rate; d.detraction_rate := 0; d.payment_condition := 'Contado';
    if nullif(btrim(d.note_reason), '') is null then
      raise exception 'Indica el motivo de la nota de crédito' using errcode = '22023';
    end if;
  end if;
  select * into v_client from clients where id = d.client_id;
  if not found then
    raise exception 'Elige un cliente' using errcode = '22023';
  end if;
  d.currency := coalesce(d.currency, 'PEN'); d.issue_date := coalesce(d.issue_date, (now() at time zone 'America/Lima')::date);
  d.payment_condition := coalesce(d.payment_condition, 'Crédito');
  d.due_date := case when d.payment_condition = 'Contado' then d.issue_date else coalesce(d.due_date, d.issue_date) end;
  if d.due_date < d.issue_date then
    raise exception 'El vencimiento no puede ser anterior a la emisión' using errcode = '22023';
  end if;
  if d.currency = 'USD' and d.exchange_rate is null then
    raise exception 'Indica el tipo de cambio para facturar en dólares' using errcode = '22023';
  end if;
  -- Cotización de cada línea: la indicada o, si falta, la de su ítem. Se bloquean en orden: dos borradores a la vez no pueden pasar el límite
  select coalesce(array_agg(distinct i.quote_id), '{}') into v_quotes from (
    select coalesce((j ->> 'quote_id')::uuid, (select quote_id from quote_items where id = (j ->> 'quote_item_id')::uuid)) quote_id
    from jsonb_array_elements(coalesce(p_items, '[]')) j) i where i.quote_id is not null;
  perform 1 from quotes where id = any (v_quotes) order by id for update;
  for w in select q.* from unnest(v_quotes) u left join quotes q on q.id = u loop
    if w.id is null then
      raise exception 'Una de las cotizaciones no existe' using errcode = '22023';
    end if;
    if w.client_id <> d.client_id or w.currency <> d.currency then
      raise exception 'El cliente y la moneda deben ser los de la cotización %', w.code using errcode = '22023';
    end if;
    if d.ref_invoice_id is null and w.status <> 'Aprobada' then
      raise exception 'La cotización % no está aprobada', w.code using errcode = '22023';
    end if;
    if d.ref_invoice_id is not null and not exists (select 1 from invoice_items where invoice_id = d.ref_invoice_id and quote_id = w.id) then
      raise exception 'La cotización % no está en el comprobante que se corrige', w.code using errcode = '22023';
    end if;
  end loop;
  if exists (select 1 from unnest(p_services) x where not exists (select 1 from services s where s.id = x and s.client_id = d.client_id)) then
    raise exception 'Uno de los servicios no es de este cliente' using errcode = '22023';
  end if;

  if v_new then
    insert into invoices (doc_type, client_id, client_name, ref_invoice_id) values (d.doc_type, d.client_id, v_client.name, d.ref_invoice_id)
    returning * into v;
  end if;
  update invoices set
    doc_type = d.doc_type, client_id = d.client_id, issue_date = d.issue_date, due_date = d.due_date, note_reason = nullif(btrim(d.note_reason), ''),
    -- Si cambia el tipo, el número reservado o corregido deja de servir
    series = case when doc_type = d.doc_type then series end, number = case when doc_type = d.doc_type then number end,
    client_name = coalesce(nullif(btrim(d.client_name), ''), v_client.business_name, v_client.name), client_doc = nullif(btrim(d.client_doc), ''),
    client_address = nullif(btrim(d.client_address), ''), client_email = nullif(btrim(d.client_email), ''), client_order = nullif(btrim(d.client_order), ''),
    currency = d.currency, exchange_rate = d.exchange_rate, igv_rate = coalesce(d.igv_rate, 18), payment_condition = d.payment_condition,
    detraction_rate = coalesce(d.detraction_rate, 0), detraction_code = nullif(btrim(d.detraction_code), ''),
    notes = nullif(btrim(d.notes), ''), internal_notes = nullif(btrim(d.internal_notes), ''),
    version = case when v_new then version else version + 1 end, updated_at = now(), updated_by = auth.uid()
  where id = v.id;

  select coalesce(array_agg((x ->> 'id')::uuid), '{}') into v_ids from jsonb_array_elements(coalesce(p_items, '[]')) x;
  if exists (select 1 from invoice_items where id = any (v_ids) and invoice_id <> v.id) then
    raise exception 'Uno de los ítems pertenece a otro comprobante' using errcode = '22023';
  end if;
  delete from invoice_items where invoice_id = v.id and not (id = any (v_ids));
  insert into invoice_items (id, invoice_id, position, quote_id, quote_item_id, description, unit, quantity, unit_price)
  select i.id, v.id, x.n, coalesce(i.quote_id, (select qi.quote_id from quote_items qi where qi.id = i.quote_item_id)),
         (select qi.id from quote_items qi where qi.id = i.quote_item_id and qi.quote_id = coalesce(i.quote_id, qi.quote_id)), btrim(i.description),
         coalesce(nullif(upper(btrim(i.unit)), ''), 'UND'), i.quantity, coalesce(i.unit_price, 0)
  from jsonb_array_elements(coalesce(p_items, '[]')) with ordinality x(j, n), jsonb_populate_record(null::invoice_items, x.j) i
  on conflict (id) do update set position = excluded.position, quote_id = excluded.quote_id, quote_item_id = excluded.quote_item_id, description = excluded.description,
    unit = excluded.unit, quantity = excluded.quantity, unit_price = excluded.unit_price;
  delete from invoice_services where invoice_id = v.id;
  insert into invoice_services select v.id, x from (select distinct unnest(p_services) x) s;

  perform recalc_invoice(v.id);
  select * into v from invoices where id = v.id;
  if v.ref_invoice_id is not null and v.total + r.credited > r.total then
    raise exception 'La nota de crédito supera lo que queda por acreditar de % (%)', r.code, r.total - r.credited using errcode = '22023';
  end if;
  for w in
    select q.code, q.subtotal cotizado, (quote_billing(q.id, v.id) ->> 'billed')::numeric otros, sum(round(i.quantity * i.unit_price, 2)) este,
           (select coalesce(sum(round(o.quantity * o.unit_price, 2) * case when o.invoice_id = v.ref_invoice_id then 1 else -1 end), 0)
            from invoice_items o join invoices n on n.id = o.invoice_id
            where o.quote_id = q.id and (n.id = v.ref_invoice_id or (n.ref_invoice_id = v.ref_invoice_id and n.status = 'Emitida' and n.id <> v.id))) acreditable
    from invoice_items i join quotes q on q.id = i.quote_id where i.invoice_id = v.id group by q.id
  loop
    if v.ref_invoice_id is null and w.otros + w.este > w.cotizado then
      raise exception 'La cotización % tiene % por facturar (sin IGV) y este comprobante suma %', w.code, w.cotizado - w.otros, w.este using errcode = '22023';
    elsif v.ref_invoice_id is not null and w.este > w.acreditable then
      raise exception 'De la cotización % quedan % por acreditar (sin IGV) y la nota suma %', w.code, w.acreditable, w.este using errcode = '22023';
    end if;
  end loop;
  perform log_invoice(v.id, case when v_new then 'creó el borrador de ' else 'editó el borrador de ' end || lower(v.doc_type));
  return v;
end $$;

create or replace function public.create_credit_note(p_invoice uuid, p_reason text) returns public.invoices
language plpgsql security definer set search_path = public as $$
declare r invoices; n invoices;
begin
  if not has_perm('facturas.gestionar') then
    raise exception 'No tienes permiso para gestionar facturas' using errcode = '42501';
  end if;
  select * into r from invoices where id = p_invoice for update;
  if not found or r.status <> 'Emitida' or r.doc_type = 'Nota de crédito' then
    raise exception 'Solo se puede hacer una nota de crédito de una factura o boleta emitida' using errcode = '22023';
  end if;
  if nullif(btrim(p_reason), '') is null then
    raise exception 'Indica el motivo de la nota de crédito' using errcode = '22023';
  end if;
  if r.credited >= r.total then
    raise exception '% ya está acreditada por completo', r.code using errcode = '22023';
  end if;
  insert into invoices (doc_type, ref_invoice_id, note_reason, client_id, client_name, client_doc, client_address, client_email, client_order,
    currency, exchange_rate, igv_rate, payment_condition, issue_date, due_date)
  values ('Nota de crédito', r.id, btrim(p_reason), r.client_id, r.client_name, r.client_doc, r.client_address, r.client_email, r.client_order,
    r.currency, r.exchange_rate, r.igv_rate, 'Contado', (now() at time zone 'America/Lima')::date, (now() at time zone 'America/Lima')::date)
  returning * into n;
  insert into invoice_items (invoice_id, position, quote_id, quote_item_id, description, unit, quantity, unit_price)
  select n.id, position, quote_id, quote_item_id, description, unit, quantity, unit_price from invoice_items where invoice_id = r.id;
  perform recalc_invoice(n.id);
  perform log_invoice(n.id, 'creó una nota de crédito para ' || r.code);
  select * into n from invoices where id = n.id;
  return n;
end $$;

create or replace function public.tg_quote_invoiced() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if old.status = 'Aprobada' and new.status <> 'Aprobada' and exists (
    select 1 from invoice_items i join invoices v on v.id = i.invoice_id where i.quote_id = new.id and v.status <> 'Anulada') then
    raise exception 'La cotización ya tiene facturas: no se puede modificar ni anular' using errcode = '22023';
  end if;
  return new;
end $$;

create or replace function public.search_text(v public.invoices) returns text
language sql stable set search_path = public as $$
  select translate(lower(concat_ws(' ', v.code, v.series || '-' || lpad(v.number::text, 8, '0'), v.doc_type, v.client_order, v.client_name, v.client_doc, c.name,
      (select string_agg(distinct q.code, ' ') from invoice_items i join quotes q on q.id = i.quote_id where i.invoice_id = v.id))),
    'áéíóúàèìòùäëïöüâêîôûñç', 'aeiouaeiouaeiouaeiounc')
  from (select 1) one left join clients c on c.id = v.client_id;
$$;

notify pgrst, 'reload schema';
insert into public.schema_migrations (name) values ('020_invoice_quotes.sql') on conflict do nothing;
