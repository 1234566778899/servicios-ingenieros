-- Módulo de facturas (control de comprobantes, cobros y notas de crédito) y de reportes.
-- · Hoy el comprobante se emite fuera de la app (portal de SUNAT u otro sistema) y aquí se registra su serie y número:
--   billing_settings.provider = 'manual'. Con 'nubefact' lo emite la Edge Function emitir-comprobante, que usa
--   begin_invoice_emission / finish_invoice_emission; el resto del módulo no cambia.
-- · Se escribe solo con RPC: totales, saldos y estados los calcula el servidor.
-- · Una cotización no se puede facturar por más de su subtotal (cuentan los borradores; restan las notas de crédito emitidas).
-- · La ruta y el token del proveedor van en private.app_secrets (NUBEFACT_URL, NUBEFACT_TOKEN), nunca en estas tablas.
-- Se puede volver a ejecutar.

/* ───────────── 1. Permisos ───────────── */
do $$
begin
  if not exists (select 1 from public.permissions where id = 'facturas.consultar') then
    update public.permissions set position = position + 3 where position >= 7;
    insert into public.permissions (id, module, action, position) values
      ('facturas.consultar', 'Facturas', 'Consultar', 7),
      ('facturas.gestionar', 'Facturas', 'Registrar, anular y cobrar', 8),
      ('reportes.consultar', 'Reportes', 'Consultar (incluye costos y utilidad)', 9);
    insert into public.role_permissions (role_id, permission_id)
    select r, p from unnest(array['admin', 'supervisor']) r, unnest(array['facturas.consultar', 'facturas.gestionar', 'reportes.consultar']) p
    on conflict do nothing;
  end if;
end $$;

/* ───────────── 2. Tablas ───────────── */
create table if not exists public.billing_settings (
  id boolean primary key default true check (id),
  provider text not null default 'manual' constraint billing_provider_check check (provider in ('manual', 'nubefact')),
  invoice_series text not null default 'F001' constraint billing_invoice_series_check check (invoice_series ~ '^[A-Z0-9]{4}$'),
  receipt_series text not null default 'B001' constraint billing_receipt_series_check check (receipt_series ~ '^[A-Z0-9]{4}$'),
  credit_series text not null default 'FC01' constraint billing_credit_series_check check (credit_series ~ '^[A-Z0-9]{4}$'),
  credit_days int not null default 30 constraint billing_days_check check (credit_days between 0 and 365)
);
insert into public.billing_settings (id) values (true) on conflict do nothing;

create table if not exists public.invoices (
  id uuid primary key default gen_random_uuid(),
  doc_type text not null default 'Factura' constraint invoices_type_check check (doc_type in ('Factura', 'Boleta', 'Nota de crédito')),
  series text constraint invoices_series_check check (series ~ '^[A-Z0-9]{4}$'),
  number int constraint invoices_number_check check (number between 1 and 99999999),
  code text generated always as (series || '-' || number::text) stored,
  status text not null default 'Borrador' constraint invoices_status_check check (status in ('Borrador', 'Emitida', 'Anulada')),
  status_note text,
  issue_date date not null default current_date,
  due_date date not null default current_date,
  client_id uuid not null references public.clients(id),
  quote_id uuid references public.quotes(id),
  -- Nota de crédito: comprobante que corrige y motivo
  ref_invoice_id uuid references public.invoices(id),
  note_reason text,
  client_name text not null,
  client_doc text constraint invoices_doc_check check (client_doc ~ '^([0-9]{8}|[0-9]{11})$'),
  client_address text, client_email text,
  client_order text,
  currency text not null default 'PEN' constraint invoices_currency_check check (currency in ('PEN', 'USD')),
  exchange_rate numeric(8,4) constraint invoices_rate_check check (exchange_rate > 0),
  igv_rate numeric(5,2) not null default 18 constraint invoices_igv_check check (igv_rate between 0 and 100),
  payment_condition text not null default 'Crédito' constraint invoices_condition_check check (payment_condition in ('Contado', 'Crédito')),
  detraction_rate numeric(5,2) not null default 0 constraint invoices_detraction_check check (detraction_rate between 0 and 100),
  detraction_code text,
  notes text, internal_notes text,
  subtotal numeric(14,2) not null default 0, igv numeric(14,2) not null default 0, total numeric(14,2) not null default 0,
  paid numeric(14,2) not null default 0, credited numeric(14,2) not null default 0,
  balance numeric(14,2) generated always as (total - paid - credited) stored,
  -- Emisión electrónica
  provider text not null default 'manual',
  sunat_status text constraint invoices_sunat_check check (sunat_status in ('Enviando', 'Pendiente', 'Aceptada', 'Rechazada')),
  sunat_message text, provider_response jsonb,
  pdf_url text, xml_url text, cdr_url text,
  pdf_path text, xml_path text,
  version int not null default 1,
  created_by uuid references public.profiles(id) default auth.uid(),
  updated_by uuid references public.profiles(id) default auth.uid(),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  constraint invoices_number_key unique (doc_type, series, number),
  constraint invoices_ref_check check ((doc_type = 'Nota de crédito') = (ref_invoice_id is not null))
);
create index if not exists idx_invoices_date on public.invoices (issue_date desc);
create index if not exists idx_invoices_client on public.invoices (client_id);
create index if not exists idx_invoices_quote on public.invoices (quote_id);
create index if not exists idx_invoices_ref on public.invoices (ref_invoice_id);
create index if not exists idx_invoices_open on public.invoices (due_date) where status = 'Emitida' and balance > 0;

create table if not exists public.invoice_items (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid not null references public.invoices(id) on delete cascade,
  position int not null,
  quote_item_id uuid references public.quote_items(id) on delete set null,
  description text not null constraint invoice_items_description_check check (length(btrim(description)) > 0),
  unit text not null default 'UND',
  quantity numeric(12,3) not null default 1 constraint invoice_items_quantity_check check (quantity > 0),
  unit_price numeric(14,2) not null default 0 constraint invoice_items_price_check check (unit_price >= 0)
);
create index if not exists idx_invoice_items_invoice on public.invoice_items (invoice_id, position);
create index if not exists idx_invoice_items_quote on public.invoice_items (quote_item_id);

create table if not exists public.invoice_services (
  invoice_id uuid not null references public.invoices(id) on delete cascade,
  service_id uuid not null references public.services(id) on delete cascade,
  primary key (invoice_id, service_id)
);
create index if not exists idx_invoice_services_service on public.invoice_services (service_id);

create table if not exists public.invoice_payments (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid not null references public.invoices(id) on delete cascade,
  paid_on date not null,
  amount numeric(14,2) not null constraint invoice_payments_amount_check check (amount > 0),
  method text not null default 'Transferencia'
    constraint invoice_payments_method_check check (method in ('Transferencia', 'Depósito', 'Detracción', 'Retención', 'Cheque', 'Efectivo', 'Otro')),
  reference text,
  created_by uuid references public.profiles(id) default auth.uid(),
  created_at timestamptz not null default now()
);
create index if not exists idx_invoice_payments_invoice on public.invoice_payments (invoice_id);
create index if not exists idx_invoice_payments_date on public.invoice_payments (paid_on);

alter table public.activity_log add column if not exists invoice_id uuid references public.invoices(id) on delete cascade;
create index if not exists idx_activity_invoice on public.activity_log (invoice_id, created_at desc);

/* ───────────── 3. Seguridad ───────────── */
do $$
declare t text;
begin
  foreach t in array array['billing_settings', 'invoices', 'invoice_items', 'invoice_services', 'invoice_payments'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('drop policy if exists sel_%s on public.%I', t, t);
    execute format('create policy sel_%s on public.%I for select to authenticated using (has_perm(''facturas.consultar''))', t, t);
  end loop;
end $$;
-- El proveedor no se cambia desde la app: se activa al desplegar la Edge Function
grant update (invoice_series, receipt_series, credit_series, credit_days) on public.billing_settings to authenticated;
drop policy if exists upd_billing_settings on public.billing_settings;
create policy upd_billing_settings on public.billing_settings for update to authenticated
  using (has_perm('facturas.gestionar') and has_perm('catalogos.admin')) with check (has_perm('facturas.gestionar') and has_perm('catalogos.admin'));

drop policy if exists sel_activity on public.activity_log;
create policy sel_activity on public.activity_log for select to authenticated
  using (is_active_user() and (service_id is null or can_view_service(service_id))
         and (quote_id is null or has_perm('cotizaciones.consultar')) and (invoice_id is null or has_perm('facturas.consultar')));

-- PDF y XML del comprobante emitido
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('invoices', 'invoices', false, 10485760, array['application/pdf', 'text/xml', 'application/xml']) on conflict (id) do nothing;
drop policy if exists invoices_read on storage.objects;
create policy invoices_read on storage.objects for select to authenticated using (bucket_id = 'invoices' and public.has_perm('facturas.consultar'));
drop policy if exists invoices_insert on storage.objects;
create policy invoices_insert on storage.objects for insert to authenticated with check (bucket_id = 'invoices' and public.has_perm('facturas.gestionar'));
-- Solo se borra lo que ya no usa ningún comprobante
drop policy if exists invoices_delete on storage.objects;
create policy invoices_delete on storage.objects for delete to authenticated using (bucket_id = 'invoices' and public.has_perm('facturas.gestionar')
  and not exists (select 1 from public.invoices i where i.pdf_path = name or i.xml_path = name));

/* ───────────── 4. Funciones internas ───────────── */
create or replace function public.log_invoice(p_invoice uuid, p_action text) returns void
language sql security definer set search_path = public as $$
  insert into activity_log (invoice_id, user_id, action) values (p_invoice, auth.uid(), p_action);
$$;

create or replace function public.recalc_invoice(p_id uuid) returns void
language sql security definer set search_path = public as $$
  update invoices v set subtotal = t.sub, igv = round(t.sub * v.igv_rate / 100, 2), total = t.sub + round(t.sub * v.igv_rate / 100, 2),
    paid = coalesce((select sum(amount) from invoice_payments where invoice_id = p_id), 0),
    credited = coalesce((select sum(total) from invoices n where n.ref_invoice_id = p_id and n.status = 'Emitida'), 0)
  from (select coalesce(sum(round(quantity * unit_price, 2)), 0) sub from invoice_items where invoice_id = p_id) t where v.id = p_id;
$$;

-- Lo ya facturado de una cotización, sin contar p_except: importe sin IGV y cantidad por ítem
create or replace function public.quote_billing(p_quote uuid, p_except uuid default null) returns json
language sql stable set search_path = public as $$
  with v as (
    select id, subtotal, case when doc_type = 'Nota de crédito' then -1 else 1 end s from invoices
    where quote_id = p_quote and id is distinct from p_except
      and (status = 'Emitida' or (status = 'Borrador' and doc_type <> 'Nota de crédito')))
  select json_build_object('billed', coalesce((select sum(subtotal * s) from v), 0),
    'items', coalesce((select json_object_agg(quote_item_id, q) from (
      select i.quote_item_id, sum(i.quantity * v.s) q from invoice_items i join v on v.id = i.invoice_id
      where i.quote_item_id is not null group by 1) x), '{}'::json));
$$;

create or replace function public.lock_invoice(p_id uuid, p_version int) returns public.invoices
language plpgsql security definer set search_path = public as $$
declare v invoices;
begin
  if not has_perm('facturas.gestionar') then
    raise exception 'No tienes permiso para gestionar facturas' using errcode = '42501';
  end if;
  select * into v from invoices where id = p_id for update;
  if not found then
    raise exception 'El comprobante no existe' using errcode = '22023';
  end if;
  if v.version is distinct from p_version then
    raise exception 'Otra persona modificó este comprobante. Recárgalo para ver los cambios antes de continuar.' using errcode = '40001';
  end if;
  if v.sunat_status = 'Enviando' then
    raise exception 'El comprobante se está enviando a SUNAT. Consulta su estado antes de modificarlo.' using errcode = '22023';
  end if;
  return v;
end $$;

-- Requisitos para emitir, iguales al registrar a mano y al enviar al proveedor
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
  if v.quote_id is not null and v.doc_type <> 'Nota de crédito' and not exists (select 1 from quotes where id = v.quote_id and status = 'Aprobada') then
    raise exception 'La cotización ya no está aprobada' using errcode = '22023';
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

/* ───────────── 5. Guardar un borrador ───────────── */
create or replace function public.save_invoice(p_id uuid, p_version int, p_data jsonb, p_items jsonb, p_services uuid[] default '{}') returns public.invoices
language plpgsql security definer set search_path = public as $$
declare
  v invoices; d invoices; r invoices; q quotes; v_client clients;
  v_new boolean := p_id is null;
  v_ids uuid[];
  v_billed numeric;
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
    d.quote_id := v.quote_id; d.ref_invoice_id := v.ref_invoice_id;
    if v.ref_invoice_id is not null then d.doc_type := 'Nota de crédito'; end if;
  end if;
  d.doc_type := coalesce(d.doc_type, 'Factura');
  if (d.doc_type = 'Nota de crédito') <> (d.ref_invoice_id is not null) then
    raise exception 'La nota de crédito se crea desde el comprobante que corrige' using errcode = '22023';
  end if;
  if d.ref_invoice_id is not null then
    select * into r from invoices where id = d.ref_invoice_id for update;
    d.client_id := r.client_id; d.quote_id := r.quote_id; d.currency := r.currency; d.igv_rate := r.igv_rate;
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
  if d.quote_id is not null then
    select * into q from quotes where id = d.quote_id for update; -- dos borradores a la vez no pueden pasar el límite
    if not found then
      raise exception 'La cotización no existe' using errcode = '22023';
    end if;
    if q.client_id <> d.client_id or q.currency <> d.currency then
      raise exception 'El cliente y la moneda deben ser los de la cotización %', q.code using errcode = '22023';
    end if;
    if q.status <> 'Aprobada' and d.ref_invoice_id is null then
      raise exception 'La cotización % no está aprobada', q.code using errcode = '22023';
    end if;
  end if;
  if exists (select 1 from unnest(p_services) x where not exists (select 1 from services s where s.id = x and s.client_id = d.client_id)) then
    raise exception 'Uno de los servicios no es de este cliente' using errcode = '22023';
  end if;

  if v_new then
    insert into invoices (doc_type, client_id, client_name, quote_id, ref_invoice_id) values (d.doc_type, d.client_id, v_client.name, d.quote_id, d.ref_invoice_id)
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
  insert into invoice_items (id, invoice_id, position, quote_item_id, description, unit, quantity, unit_price)
  select i.id, v.id, x.n, (select qi.id from quote_items qi where qi.id = i.quote_item_id and qi.quote_id = d.quote_id), btrim(i.description),
         coalesce(nullif(upper(btrim(i.unit)), ''), 'UND'), i.quantity, coalesce(i.unit_price, 0)
  from jsonb_array_elements(coalesce(p_items, '[]')) with ordinality x(j, n), jsonb_populate_record(null::invoice_items, x.j) i
  on conflict (id) do update set position = excluded.position, quote_item_id = excluded.quote_item_id, description = excluded.description,
    unit = excluded.unit, quantity = excluded.quantity, unit_price = excluded.unit_price;
  delete from invoice_services where invoice_id = v.id;
  insert into invoice_services select v.id, x from (select distinct unnest(p_services) x) s;

  perform recalc_invoice(v.id);
  select * into v from invoices where id = v.id;
  if v.ref_invoice_id is not null and v.total + r.credited > r.total then
    raise exception 'La nota de crédito supera lo que queda por acreditar de % (%)', r.code, r.total - r.credited using errcode = '22023';
  end if;
  if d.quote_id is not null and v.ref_invoice_id is null then
    v_billed := (quote_billing(d.quote_id, v.id) ->> 'billed')::numeric;
    if v_billed + v.subtotal > q.subtotal then
      raise exception 'La cotización % tiene % por facturar (sin IGV) y este comprobante suma %', q.code, q.subtotal - v_billed, v.subtotal using errcode = '22023';
    end if;
  end if;
  perform log_invoice(v.id, case when v_new then 'creó el borrador de ' else 'editó el borrador de ' end || lower(v.doc_type));
  return v;
end $$;

-- Borrador de nota de crédito con los ítems del comprobante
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
  insert into invoices (doc_type, ref_invoice_id, note_reason, client_id, quote_id, client_name, client_doc, client_address, client_email, client_order,
    currency, exchange_rate, igv_rate, payment_condition, issue_date, due_date)
  values ('Nota de crédito', r.id, btrim(p_reason), r.client_id, r.quote_id, r.client_name, r.client_doc, r.client_address, r.client_email, r.client_order,
    r.currency, r.exchange_rate, r.igv_rate, 'Contado', (now() at time zone 'America/Lima')::date, (now() at time zone 'America/Lima')::date)
  returning * into n;
  insert into invoice_items (invoice_id, position, quote_item_id, description, unit, quantity, unit_price)
  select n.id, position, quote_item_id, description, unit, quantity, unit_price from invoice_items where invoice_id = r.id;
  perform recalc_invoice(n.id);
  perform log_invoice(n.id, 'creó una nota de crédito para ' || r.code);
  select * into n from invoices where id = n.id;
  return n;
end $$;

/* ───────────── 6. Emitir, corregir y anular ───────────── */
-- Registro manual: el comprobante ya se emitió fuera de la app
create or replace function public.issue_invoice(p_id uuid, p_version int, p_series text, p_number int, p_issue_date date) returns public.invoices
language plpgsql security definer set search_path = public as $$
declare v invoices; s text := upper(btrim(p_series));
begin
  v := lock_invoice(p_id, p_version);
  if (select provider from billing_settings) <> 'manual' then
    raise exception 'La emisión electrónica está activa: usa «Emitir»' using errcode = '22023';
  end if;
  perform check_invoice(v);
  if s is null or s !~ '^[A-Z0-9]{4}$' or p_number is null or p_number < 1 then
    raise exception 'Escribe la serie (4 caracteres, p. ej. F001) y el número' using errcode = '22023';
  end if;
  if exists (select 1 from invoices where doc_type = v.doc_type and series = s and number = p_number and id <> p_id) then
    raise exception '% %-% ya está registrada', v.doc_type, s, p_number using errcode = '22023';
  end if;
  if p_issue_date > (now() at time zone 'America/Lima')::date then
    raise exception 'La fecha de emisión no puede ser futura' using errcode = '22023';
  end if;
  update invoices set status = 'Emitida', series = s, number = p_number, issue_date = coalesce(p_issue_date, issue_date),
    due_date = case when payment_condition = 'Contado' then coalesce(p_issue_date, issue_date) else greatest(due_date, coalesce(p_issue_date, issue_date)) end,
    status_note = null, provider = 'manual', version = version + 1, updated_at = now(), updated_by = auth.uid()
  where id = p_id;
  if v.ref_invoice_id is not null then perform recalc_invoice(v.ref_invoice_id); end if;
  select * into v from invoices where id = p_id;
  perform log_invoice(p_id, 'registró la emisión de ' || v.code);
  return v;
end $$;

-- p_status: 'Anulada', o 'Borrador' para corregir un registro manual mal hecho
create or replace function public.set_invoice_status(p_id uuid, p_version int, p_status text, p_note text default null) returns public.invoices
language plpgsql security definer set search_path = public as $$
declare v invoices;
begin
  v := lock_invoice(p_id, p_version);
  if v.status <> 'Emitida' or p_status is null or p_status not in ('Anulada', 'Borrador') then
    raise exception 'No se puede pasar de % a %', v.status, p_status using errcode = '22023';
  end if;
  if v.provider <> 'manual' then
    raise exception 'Un comprobante electrónico se anula con el proveedor o con una nota de crédito' using errcode = '22023';
  end if;
  if v.paid > 0 then
    raise exception 'Tiene cobros registrados: quítalos antes de continuar' using errcode = '22023';
  end if;
  if exists (select 1 from invoices where ref_invoice_id = p_id and status <> 'Anulada') then
    raise exception 'Tiene notas de crédito: anúlalas o elimínalas antes de continuar' using errcode = '22023';
  end if;
  if p_status = 'Anulada' and nullif(btrim(p_note), '') is null then
    raise exception 'Indica el motivo de la anulación' using errcode = '22023';
  end if;
  update invoices set status = p_status, status_note = nullif(btrim(p_note), ''), version = version + 1, updated_at = now(), updated_by = auth.uid() where id = p_id;
  if v.ref_invoice_id is not null then perform recalc_invoice(v.ref_invoice_id); end if;
  perform log_invoice(p_id, case p_status when 'Anulada' then 'anuló ' || v.code || ': ' || btrim(p_note) else 'volvió a borrador ' || v.code end);
  select * into v from invoices where id = p_id;
  return v;
end $$;

create or replace function public.delete_invoice(p_id uuid, p_version int) returns void
language plpgsql security definer set search_path = public as $$
declare v invoices;
begin
  v := lock_invoice(p_id, p_version);
  if v.status <> 'Borrador' or v.sunat_status is not null then
    raise exception 'Solo se pueden eliminar borradores que no se enviaron a SUNAT' using errcode = '22023';
  end if;
  delete from invoices where id = p_id;
end $$;

create or replace function public.set_invoice_file(p_id uuid, p_kind text, p_path text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not has_perm('facturas.gestionar') then
    raise exception 'No tienes permiso para gestionar facturas' using errcode = '42501';
  end if;
  if p_kind not in ('pdf', 'xml') or p_path is not null and p_path not like p_id::text || '/%' then
    raise exception 'Archivo no válido' using errcode = '22023';
  end if;
  update invoices set pdf_path = case when p_kind = 'pdf' then p_path else pdf_path end, xml_path = case when p_kind = 'xml' then p_path else xml_path end where id = p_id;
  perform log_invoice(p_id, case when p_path is null then 'quitó el ' else 'adjuntó el ' end || upper(p_kind) || ' del comprobante');
end $$;

/* ───────────── 7. Cobros ───────────── */
create or replace function public.add_invoice_payment(p_invoice uuid, p_date date, p_amount numeric, p_method text, p_reference text default null) returns public.invoices
language plpgsql security definer set search_path = public as $$
declare v invoices;
begin
  if not has_perm('facturas.gestionar') then
    raise exception 'No tienes permiso para registrar cobros' using errcode = '42501';
  end if;
  select * into v from invoices where id = p_invoice for update;
  if not found or v.status <> 'Emitida' or v.doc_type = 'Nota de crédito' then
    raise exception 'Solo se cobran facturas y boletas emitidas' using errcode = '22023';
  end if;
  if p_amount is null or round(p_amount, 2) <= 0 then
    raise exception 'El importe del cobro debe ser mayor que cero' using errcode = '22023';
  end if;
  if round(p_amount, 2) > v.balance then
    raise exception 'El cobro supera el saldo pendiente (%)', v.balance using errcode = '22023';
  end if;
  if p_date is null or p_date > (now() at time zone 'America/Lima')::date then
    raise exception 'La fecha del cobro no puede ser futura' using errcode = '22023';
  end if;
  insert into invoice_payments (invoice_id, paid_on, amount, method, reference) values (p_invoice, p_date, round(p_amount, 2), p_method, nullif(btrim(p_reference), ''));
  update invoices set version = version + 1, updated_at = now(), updated_by = auth.uid() where id = p_invoice;
  perform recalc_invoice(p_invoice);
  perform log_invoice(p_invoice, 'registró un cobro de ' || v.currency || ' ' || round(p_amount, 2) || ' (' || lower(p_method) || ')');
  select * into v from invoices where id = p_invoice;
  return v;
end $$;

create or replace function public.delete_invoice_payment(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare p invoice_payments; v invoices;
begin
  if not has_perm('facturas.gestionar') then
    raise exception 'No tienes permiso para quitar cobros' using errcode = '42501';
  end if;
  select i.* into v from invoices i join invoice_payments x on x.invoice_id = i.id where x.id = p_id for update of i;
  delete from invoice_payments where id = p_id returning * into p;
  if not found then
    raise exception 'El cobro ya no existe' using errcode = '22023';
  end if;
  update invoices set version = version + 1, updated_at = now(), updated_by = auth.uid() where id = p.invoice_id;
  perform recalc_invoice(p.invoice_id);
  perform log_invoice(p.invoice_id, 'quitó el cobro de ' || v.currency || ' ' || p.amount || ' del ' || to_char(p.paid_on, 'DD/MM/YYYY'));
end $$;

/* ───────────── 8. Emisión con proveedor (la usa la Edge Function emitir-comprobante) ───────────── */
-- Con la sesión del usuario: valida, reserva el número y deja el comprobante «Enviando»
create or replace function public.begin_invoice_emission(p_id uuid, p_version int) returns public.invoices
language plpgsql security definer set search_path = public as $$
declare v invoices; b billing_settings; s text; n int;
begin
  v := lock_invoice(p_id, p_version);
  select * into b from billing_settings;
  if b.provider = 'manual' then
    raise exception 'La emisión electrónica no está activa' using errcode = '22023';
  end if;
  perform check_invoice(v);
  if v.number is null then
    s := case v.doc_type when 'Factura' then b.invoice_series when 'Boleta' then b.receipt_series else b.credit_series end;
    loop -- salta los números ya registrados a mano
      n := next_counter(v.doc_type || ' ' || s);
      exit when not exists (select 1 from invoices where doc_type = v.doc_type and series = s and number = n);
    end loop;
  end if;
  update invoices set series = coalesce(series, s), number = coalesce(number, n), provider = b.provider, sunat_status = 'Enviando', sunat_message = null,
    version = version + 1, updated_at = now(), updated_by = auth.uid() where id = p_id returning * into v;
  perform log_invoice(p_id, 'envió ' || v.code || ' a SUNAT');
  return v;
end $$;

-- Solo service_role. p_result: 'Pendiente' | 'Aceptada' | 'Rechazada' | 'Anulada'
create or replace function public.finish_invoice_emission(p_id uuid, p_result text, p_message text, p_response jsonb, p_pdf text, p_xml text, p_cdr text) returns public.invoices
language plpgsql security definer set search_path = public as $$
declare v invoices;
begin
  if p_result is null or p_result not in ('Pendiente', 'Aceptada', 'Rechazada', 'Anulada') then
    raise exception 'Resultado no válido' using errcode = '22023';
  end if;
  update invoices set
    status = case p_result when 'Anulada' then 'Anulada' when 'Rechazada' then status else 'Emitida' end,
    sunat_status = case p_result when 'Anulada' then sunat_status else p_result end,
    sunat_message = p_message, provider_response = p_response,
    pdf_url = coalesce(p_pdf, pdf_url), xml_url = coalesce(p_xml, xml_url), cdr_url = coalesce(p_cdr, cdr_url), version = version + 1, updated_at = now()
  where id = p_id returning * into v;
  if v.ref_invoice_id is not null then perform recalc_invoice(v.ref_invoice_id); end if;
  perform log_invoice(p_id, 'SUNAT: ' || v.code || ' ' || lower(p_result) || coalesce(' · ' || p_message, ''));
  return v;
end $$;

/* ───────────── 9. Cotizaciones y clientes ───────────── */
create or replace function public.tg_quote_invoiced() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if old.status = 'Aprobada' and new.status <> 'Aprobada' and exists (select 1 from invoices where quote_id = new.id and status <> 'Anulada') then
    raise exception 'La cotización ya tiene facturas: no se puede modificar ni anular' using errcode = '22023';
  end if;
  return new;
end $$;
drop trigger if exists trg_quote_invoiced on public.quotes;
create trigger trg_quote_invoiced before update of status on public.quotes for each row execute function public.tg_quote_invoiced();

create or replace function public.delete_client(p_id uuid) returns text
language plpgsql security definer set search_path = public as $$
begin
  if not public.has_perm('catalogos.admin') then
    raise exception 'No tienes permiso para eliminar clientes' using errcode = '42501';
  end if;
  delete from sites s where s.client_id = p_id
    and not exists (select 1 from services v where v.site_id = s.id) and not exists (select 1 from quotes q where q.site_id = s.id);
  update sites set active = false where client_id = p_id;
  if exists (select 1 from services where client_id = p_id) or exists (select 1 from sites where client_id = p_id)
     or exists (select 1 from quotes where client_id = p_id) or exists (select 1 from invoices where client_id = p_id) then
    update clients set active = false where id = p_id;
    return 'disabled';
  end if;
  delete from clients where id = p_id;
  return 'deleted';
end $$;

/* ───────────── 10. Consultas ───────────── */
create or replace function public.search_text(v public.invoices) returns text
language sql stable set search_path = public as $$
  select translate(lower(concat_ws(' ', v.code, v.series || '-' || lpad(v.number::text, 8, '0'), v.doc_type, v.client_order, v.client_name, v.client_doc, c.name, q.code)),
    'áéíóúàèìòùäëïöüâêîôûñç', 'aeiouaeiouaeiouaeiounc')
  from (select 1) one left join clients c on c.id = v.client_id left join quotes q on q.id = v.quote_id;
$$;

-- Montos en soles, con IGV
create or replace function public.invoice_stats() returns json
language sql stable set search_path = public as $$
  with t as (select (now() at time zone 'America/Lima')::date hoy),
  x as (select v.*, case when currency = 'USD' then coalesce(exchange_rate, 0) else 1 end tc, doc_type <> 'Nota de crédito' cobra from invoices v)
  select json_build_object(
    'borradores', count(*) filter (where status = 'Borrador'),
    'por_cobrar', coalesce(sum(balance * tc) filter (where cobra and status = 'Emitida' and balance > 0), 0),
    'por_cobrar_n', count(*) filter (where cobra and status = 'Emitida' and balance > 0),
    'vencido', coalesce(sum(balance * tc) filter (where cobra and status = 'Emitida' and balance > 0 and due_date < hoy), 0),
    'vencido_n', count(*) filter (where cobra and status = 'Emitida' and balance > 0 and due_date < hoy),
    'facturado_mes', coalesce(sum(case when cobra then total else -total end * tc) filter (where status = 'Emitida' and date_trunc('month', issue_date) = date_trunc('month', hoy)), 0),
    'cobrado_mes', (select coalesce(sum(p.amount * y.tc), 0) from invoice_payments p join x y on y.id = p.invoice_id, t where date_trunc('month', p.paid_on) = date_trunc('month', t.hoy))
  ) from x, t;
$$;

/* ───────────── 11. Reportes ───────────── */
-- Todo en soles. security definer: basta 'reportes.consultar', aunque el rol no vea cada módulo.
create or replace function public.report_guard(p_from date, p_to date) returns void
language plpgsql stable security definer set search_path = public as $$
begin
  if not has_perm('reportes.consultar') then
    raise exception 'No tienes permiso para ver reportes' using errcode = '42501';
  end if;
  if p_from is null or p_to is null or p_to < p_from or p_to > p_from + 1830 then
    raise exception 'Elige un periodo válido, de hasta 5 años' using errcode = '22023';
  end if;
end $$;

-- Ventas: cotizaciones emitidas en el periodo, sin IGV
create or replace function public.report_sales(p_from date, p_to date, p_client uuid default null) returns json
language plpgsql stable security definer set search_path = public as $$
begin
  perform report_guard(p_from, p_to);
  return (
    with q as (
      select x.*, case when currency = 'USD' then coalesce(exchange_rate, 0) else 1 end tc from quotes x
      where issue_date between p_from and p_to and (p_client is null or client_id = p_client)),
    a as (select *, subtotal * tc venta, cost_total * tc costo, commission_total * tc comision, profit * tc utilidad from q where status = 'Aprobada')
    select json_build_object(
      'sin_tc', (select count(*) from q where currency = 'USD' and exchange_rate is null),
      'venta', (select coalesce(sum(venta), 0) from a), 'costo', (select coalesce(sum(costo), 0) from a),
      'comision', (select coalesce(sum(comision), 0) from a), 'utilidad', (select coalesce(sum(utilidad), 0) from a),
      'estados', (select coalesce(json_agg(s), '[]') from (select status estado, count(*) n, sum(subtotal * tc) monto from q group by 1) s),
      'meses', (select json_agg(m order by m.mes) from (
        select to_char(g, 'YYYY-MM') mes, coalesce(sum(a.venta), 0) venta, coalesce(sum(a.utilidad), 0) utilidad, count(a.id) n
        from generate_series(date_trunc('month', p_from::timestamp), p_to::timestamp, '1 month') g left join a on date_trunc('month', a.issue_date::timestamp) = g group by g) m),
      'clientes', (select coalesce(json_agg(c order by c.venta desc), '[]') from (
        select k.name cliente, count(*) n, sum(venta) venta, sum(costo) costo, sum(comision) comision, sum(utilidad) utilidad from a join clients k on k.id = a.client_id group by k.id) c),
      'especialidades', (select coalesce(json_agg(e order by e.venta desc), '[]') from (
        select coalesce(specialty, 'Sin definir') especialidad, count(*) n, sum(venta) venta, sum(utilidad) utilidad from a group by 1) e)));
end $$;

-- Facturación y cobranza, con IGV. La cartera (por cobrar y por facturar) es a hoy, no del periodo
create or replace function public.report_billing(p_from date, p_to date, p_client uuid default null) returns json
language plpgsql stable security definer set search_path = public as $$
declare hoy date := (now() at time zone 'America/Lima')::date;
begin
  perform report_guard(p_from, p_to);
  return (
    with v as (
      select x.*, case when currency = 'USD' then coalesce(exchange_rate, 0) else 1 end tc, case when doc_type = 'Nota de crédito' then -1 else 1 end s
      from invoices x where status = 'Emitida' and (p_client is null or client_id = p_client)),
    f as (select * from v where issue_date between p_from and p_to),
    p as (select y.paid_on, y.method, y.amount * v.tc monto from invoice_payments y join v on v.id = y.invoice_id where y.paid_on between p_from and p_to),
    c as (select v.*, balance * tc saldo, hoy - due_date dias from v where s = 1 and balance > 0),
    pf as (
      select q.id, q.code, q.subject, k.name cliente, q.currency, q.subtotal, (quote_billing(q.id) ->> 'billed')::numeric facturado,
             case when q.currency = 'USD' then coalesce(q.exchange_rate, 0) else 1 end tc
      from quotes q join clients k on k.id = q.client_id where q.status = 'Aprobada' and (p_client is null or q.client_id = p_client))
    select json_build_object(
      'facturado', (select coalesce(sum(total * s * tc), 0) from f), 'comprobantes', (select count(*) from f where s = 1),
      'notas', (select coalesce(sum(total * tc), 0) from f where s = -1), 'cobrado', (select coalesce(sum(monto), 0) from p),
      'por_cobrar', (select coalesce(sum(saldo), 0) from c), 'vencido', (select coalesce(sum(saldo), 0) from c where dias > 0),
      'por_facturar', (select coalesce(sum((subtotal - facturado) * tc), 0) from pf where subtotal > facturado),
      'meses', (select json_agg(m order by m.mes) from (
        select to_char(g, 'YYYY-MM') mes,
          (select coalesce(sum(total * s * tc), 0) from f where date_trunc('month', issue_date::timestamp) = g) facturado,
          (select coalesce(sum(monto), 0) from p where date_trunc('month', paid_on::timestamp) = g) cobrado
        from generate_series(date_trunc('month', p_from::timestamp), p_to::timestamp, '1 month') g) m),
      'antiguedad', (select json_agg(z order by z.orden) from (
        select b.orden, b.tramo, count(c.id) n, coalesce(sum(c.saldo), 0) monto
        from (values (0, 'Por vencer', -100000, 0), (1, '1 a 30 días', 1, 30), (2, '31 a 60 días', 31, 60), (3, '61 a 90 días', 61, 90), (4, 'Más de 90 días', 91, 100000)) b(orden, tramo, a, z)
        left join c on c.dias between b.a and b.z group by 1, 2) z),
      'deudores', (select coalesce(json_agg(d order by d.saldo desc), '[]') from (
        select k.name cliente, count(*) n, sum(saldo) saldo, coalesce(sum(saldo) filter (where dias > 0), 0) vencido, greatest(max(dias), 0) dias from c join clients k on k.id = c.client_id group by k.id) d),
      'pendientes', (select coalesce(json_agg(d order by d.vence), '[]') from (
        select c.id, c.code comprobante, k.name cliente, c.issue_date emision, c.due_date vence, greatest(c.dias, 0) dias, c.currency moneda, c.total, c.balance saldo from c join clients k on k.id = c.client_id) d),
      'por_facturar_lista', (select coalesce(json_agg(d order by d.codigo), '[]') from (
        select id, code codigo, subject asunto, cliente, currency moneda, subtotal, facturado, subtotal - facturado pendiente from pf where subtotal > facturado) d)));
end $$;

-- Servicios ejecutados en el periodo
create or replace function public.report_services(p_from date, p_to date, p_client uuid default null) returns json
language plpgsql stable security definer set search_path = public as $$
begin
  perform report_guard(p_from, p_to);
  return (
    with s as (
      select x.*, x.status = 'Informe generado' informe,
        exists (select 1 from invoice_services i join invoices v on v.id = i.invoice_id where i.service_id = x.id and v.status = 'Emitida' and v.doc_type <> 'Nota de crédito') facturado
      from services x where execution_date between p_from and p_to and (p_client is null or client_id = p_client))
    select json_build_object(
      'total', (select count(*) from s), 'con_informe', (select count(*) from s where informe), 'facturados', (select count(*) from s where facturado),
      'sedes', (select count(distinct site_id) from s),
      'meses', (select json_agg(m order by m.mes) from (
        select to_char(g, 'YYYY-MM') mes, count(s.id) filter (where informe) con_informe, count(s.id) filter (where not informe) sin_informe
        from generate_series(date_trunc('month', p_from::timestamp), p_to::timestamp, '1 month') g left join s on date_trunc('month', s.execution_date::timestamp) = g group by g) m),
      'tipos', (select coalesce(json_agg(t order by t.n desc), '[]') from (select service_type nombre, count(*) n, count(*) filter (where informe) con_informe from s group by 1) t),
      'especialidades', (select coalesce(json_agg(t order by t.n desc), '[]') from (select specialty nombre, count(*) n, count(*) filter (where informe) con_informe from s group by 1) t),
      'clientes', (select coalesce(json_agg(t order by t.n desc), '[]') from (
        select k.name nombre, count(*) n, count(*) filter (where informe) con_informe, count(*) filter (where facturado) facturados from s join clients k on k.id = s.client_id group by k.id) t),
      'tecnicos', (select coalesce(json_agg(t order by t.n desc), '[]') from (
        select coalesce(u.full_name, 'Sin asignar') nombre, count(*) n, count(*) filter (where informe) con_informe from s left join profiles u on u.id = s.lead_tech_id group by u.id, u.full_name) t)));
end $$;

/* ───────────── 12. Quién puede ejecutar ───────────── */
revoke all on function public.log_invoice(uuid, text), public.recalc_invoice(uuid), public.lock_invoice(uuid, int), public.check_invoice(public.invoices),
  public.finish_invoice_emission(uuid, text, text, jsonb, text, text, text), public.tg_quote_invoiced(), public.report_guard(date, date) from public, anon, authenticated;
grant execute on function public.finish_invoice_emission(uuid, text, text, jsonb, text, text, text) to service_role;
do $$
declare f text;
begin
  foreach f in array array['quote_billing(uuid, uuid)', 'save_invoice(uuid, int, jsonb, jsonb, uuid[])', 'create_credit_note(uuid, text)',
    'issue_invoice(uuid, int, text, int, date)', 'set_invoice_status(uuid, int, text, text)', 'delete_invoice(uuid, int)', 'set_invoice_file(uuid, text, text)',
    'add_invoice_payment(uuid, date, numeric, text, text)', 'delete_invoice_payment(uuid)', 'begin_invoice_emission(uuid, int)', 'search_text(public.invoices)',
    'invoice_stats()', 'report_sales(date, date, uuid)', 'report_billing(date, date, uuid)', 'report_services(date, date, uuid)'] loop
    execute 'revoke all on function public.' || f || ' from public, anon';
    execute 'grant execute on function public.' || f || ' to authenticated';
  end loop;
end $$;

notify pgrst, 'reload schema';
insert into public.schema_migrations (name) values ('019_invoices.sql') on conflict do nothing;
