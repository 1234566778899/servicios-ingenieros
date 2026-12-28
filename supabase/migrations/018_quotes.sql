-- Módulo de cotizaciones: proveedores, cotizaciones con precio y costo por ítem, y su enlace con los servicios.
-- · Las cotizaciones se escriben solo con las RPC (save_quote, set_quote_status, duplicate_quote): numeración, totales
--   y estados los calcula el servidor. La tabla solo se puede leer, y solo con el permiso 'cotizaciones.consultar'
--   (lleva costos y márgenes: el técnico no lo tiene).
-- · Los ítems conservan su id al guardar: las facturas podrán apuntar a ellos más adelante.
-- · Un servicio puede nacer de una cotización aprobada (services.quote_id); una cotización puede tener varios servicios.
-- Numeración: contador 'COTP'. Para continuar la del sistema anterior, antes de usarlo:
--   insert into counters (key, value) values ('COTP', <último número usado>) on conflict (key) do update set value = excluded.value;
-- Se puede volver a ejecutar.

/* ───────────── 1. Permisos ───────────── */
do $$
begin
  if not exists (select 1 from public.permissions where id = 'cotizaciones.consultar') then
    update public.permissions set position = position + 2 where position >= 5;
    insert into public.permissions (id, module, action, position) values
      ('cotizaciones.consultar', 'Cotizaciones', 'Consultar (incluye costos y utilidad)', 5),
      ('cotizaciones.gestionar', 'Cotizaciones', 'Crear, editar y cambiar estado', 6);
    insert into public.role_permissions (role_id, permission_id)
    select r, p from unnest(array['admin', 'supervisor']) r, unnest(array['cotizaciones.consultar', 'cotizaciones.gestionar']) p
    on conflict do nothing;
  end if;
end $$;

/* ───────────── 2. Tablas ───────────── */
-- Dirección fiscal del cliente (sale en la cotización y servirá para la factura)
alter table public.clients add column if not exists address text;

create table if not exists public.suppliers (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(btrim(name)) > 0),
  ruc text constraint suppliers_ruc_check check (ruc ~ '^[0-9]{11}$'),
  contact_name text, phone text, email text,
  active boolean not null default true,
  created_at timestamptz not null default now()
);
create unique index if not exists suppliers_name_key on public.suppliers (lower(name));

-- Datos de la empresa y textos por defecto de las cotizaciones (una sola fila)
create table if not exists public.quote_settings (
  id boolean primary key default true check (id),
  company_name text not null default 'Nórdico Ingenieros',
  company_ruc text, company_address text, company_phone text, company_email text,
  bank_accounts text,
  payment_terms text, delivery_time text, warranty text, notes text,
  valid_days int not null default 15 check (valid_days between 1 and 365)
);
insert into public.quote_settings (id) values (true) on conflict do nothing;

create table if not exists public.quotes (
  id uuid primary key default gen_random_uuid(),
  series text not null default 'COTP',
  number int not null,
  code text not null,
  revision int not null default 1,
  status text not null default 'Borrador'
    constraint quotes_status_check check (status in ('Borrador', 'Enviada', 'Aprobada', 'Rechazada', 'Anulada')),
  status_note text,
  issue_date date not null default current_date,
  valid_until date,
  client_id uuid not null references public.clients(id),
  site_id uuid references public.sites(id),
  -- Copia de los datos fiscales: la cotización no cambia si luego se edita el cliente
  client_name text not null, client_ruc text, client_address text, contact_name text,
  subject text not null constraint quotes_subject_check check (length(btrim(subject)) > 0),
  service_type text, specialty text,
  currency text not null default 'PEN' constraint quotes_currency_check check (currency in ('PEN', 'USD')),
  exchange_rate numeric(8,4) constraint quotes_rate_check check (exchange_rate > 0),
  igv_rate numeric(5,2) not null default 18 check (igv_rate between 0 and 100),
  payment_terms text, delivery_time text, warranty text, notes text, internal_notes text,
  -- Orden de compra o de servicio con la que el cliente aprobó
  client_order text,
  subtotal numeric(14,2) not null default 0, igv numeric(14,2) not null default 0, total numeric(14,2) not null default 0,
  cost_total numeric(14,2) not null default 0, commission_total numeric(14,2) not null default 0,
  profit numeric(14,2) generated always as (subtotal - cost_total - commission_total) stored,
  sent_at timestamptz, decided_at timestamptz,
  version int not null default 1,
  created_by uuid references public.profiles(id) default auth.uid(),
  updated_by uuid references public.profiles(id) default auth.uid(),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  constraint quotes_series_number_key unique (series, number),
  constraint quotes_code_key unique (code)
);
create index if not exists idx_quotes_date on public.quotes (issue_date desc, number desc);
create index if not exists idx_quotes_client on public.quotes (client_id);

create table if not exists public.quote_items (
  id uuid primary key default gen_random_uuid(),
  quote_id uuid not null references public.quotes(id) on delete cascade,
  position int not null,
  description text not null constraint quote_items_description_check check (length(btrim(description)) > 0),
  supplier_id uuid references public.suppliers(id),
  unit text not null default 'UND',
  quantity numeric(12,3) not null default 1 constraint quote_items_quantity_check check (quantity > 0),
  -- Sin IGV, en la moneda de la cotización
  unit_price numeric(14,2) not null default 0 constraint quote_items_price_check check (unit_price >= 0),
  unit_cost numeric(14,2) not null default 0 constraint quote_items_cost_check check (unit_cost >= 0),
  commission numeric(14,2) not null default 0 constraint quote_items_commission_check check (commission >= 0)
);
create index if not exists idx_quote_items_quote on public.quote_items (quote_id, position);

alter table public.services add column if not exists quote_id uuid references public.quotes(id);
create index if not exists idx_services_quote on public.services (quote_id);
alter table public.activity_log add column if not exists quote_id uuid references public.quotes(id) on delete cascade;
create index if not exists idx_activity_quote on public.activity_log (quote_id, created_at desc);

/* ───────────── 3. Seguridad ───────────── */
alter table public.suppliers enable row level security;
alter table public.quote_settings enable row level security;
alter table public.quotes enable row level security;
alter table public.quote_items enable row level security;
revoke all on public.suppliers, public.quote_settings, public.quotes, public.quote_items from anon, authenticated;
grant select, insert, update on public.suppliers to authenticated;
grant select, update on public.quote_settings to authenticated;
grant select on public.quotes, public.quote_items to authenticated;

drop policy if exists sel_suppliers on public.suppliers;
create policy sel_suppliers on public.suppliers for select to authenticated using (has_perm('cotizaciones.consultar'));
drop policy if exists ins_suppliers on public.suppliers;
create policy ins_suppliers on public.suppliers for insert to authenticated with check (has_perm('cotizaciones.gestionar'));
drop policy if exists upd_suppliers on public.suppliers;
create policy upd_suppliers on public.suppliers for update to authenticated
  using (has_perm('cotizaciones.gestionar')) with check (has_perm('cotizaciones.gestionar'));
drop policy if exists sel_quote_settings on public.quote_settings;
create policy sel_quote_settings on public.quote_settings for select to authenticated using (has_perm('cotizaciones.consultar'));
drop policy if exists upd_quote_settings on public.quote_settings;
create policy upd_quote_settings on public.quote_settings for update to authenticated
  using (has_perm('cotizaciones.gestionar') and has_perm('catalogos.admin'))
  with check (has_perm('cotizaciones.gestionar') and has_perm('catalogos.admin'));
drop policy if exists sel_quotes on public.quotes;
create policy sel_quotes on public.quotes for select to authenticated using (has_perm('cotizaciones.consultar'));
drop policy if exists sel_quote_items on public.quote_items;
create policy sel_quote_items on public.quote_items for select to authenticated using (has_perm('cotizaciones.consultar'));

-- La actividad de una cotización solo la ve quien puede consultar cotizaciones
drop policy if exists sel_activity on public.activity_log;
create policy sel_activity on public.activity_log for select to authenticated
  using (is_active_user() and (service_id is null or can_view_service(service_id))
         and (quote_id is null or has_perm('cotizaciones.consultar')));

/* ───────────── 4. Guardar ───────────── */
create or replace function public.log_quote(p_quote uuid, p_action text) returns void
language sql security definer set search_path = public as $$
  insert into activity_log (quote_id, user_id, action) values (p_quote, auth.uid(), p_action);
$$;
revoke all on function public.log_quote(uuid, text) from public, anon, authenticated;

create or replace function public.recalc_quote(p_id uuid) returns void
language sql security definer set search_path = public as $$
  update quotes q set subtotal = t.sub, cost_total = t.cost, commission_total = t.com,
    igv = round(t.sub * q.igv_rate / 100, 2), total = t.sub + round(t.sub * q.igv_rate / 100, 2)
  from (
    select coalesce(sum(round(quantity * unit_price, 2)), 0) sub, coalesce(sum(round(quantity * unit_cost, 2)), 0) cost,
           coalesce(sum(commission), 0) com
    from quote_items where quote_id = p_id
  ) t where q.id = p_id;
$$;
revoke all on function public.recalc_quote(uuid) from public, anon, authenticated;

-- Crea (p_id null) o actualiza un borrador con todos sus ítems, en una sola transacción
create or replace function public.save_quote(p_id uuid, p_version int, p_data jsonb, p_items jsonb) returns public.quotes
language plpgsql security definer set search_path = public as $$
declare
  q quotes;
  d quotes;
  v_client clients;
  v_new boolean := p_id is null;
  v_number int;
  v_count int := coalesce(jsonb_array_length(p_items), 0);
  v_ids uuid[];
begin
  if not has_perm('cotizaciones.gestionar') then
    raise exception 'No tienes permiso para editar cotizaciones' using errcode = '42501';
  end if;
  if v_count > 500 then
    raise exception 'La cotización admite hasta 500 ítems' using errcode = '22023';
  end if;
  d := jsonb_populate_record(null::quotes, p_data);
  if nullif(btrim(coalesce(d.subject, '')), '') is null then
    raise exception 'Escribe el asunto de la cotización' using errcode = '22023';
  end if;
  select * into v_client from clients where id = d.client_id;
  if not found then
    raise exception 'Elige un cliente' using errcode = '22023';
  end if;
  if d.site_id is not null and not exists (select 1 from sites where id = d.site_id and client_id = d.client_id) then
    raise exception 'La sede no pertenece a ese cliente' using errcode = '22023';
  end if;
  if d.valid_until < d.issue_date then
    raise exception 'La fecha de vencimiento no puede ser anterior a la de emisión' using errcode = '22023';
  end if;

  if v_new then
    v_number := next_counter('COTP');
    insert into quotes (number, code, client_id, client_name, subject)
    values (v_number, 'COTP-' || lpad(v_number::text, 8, '0'), d.client_id, v_client.name, d.subject)
    returning * into q;
  else
    select * into q from quotes where id = p_id for update;
    if not found then
      raise exception 'La cotización no existe' using errcode = '22023';
    end if;
    if q.version is distinct from p_version then
      raise exception 'Otra persona modificó esta cotización mientras la editabas. Recárgala para ver los cambios antes de guardar.' using errcode = '40001';
    end if;
    if q.status <> 'Borrador' then
      raise exception 'Solo se puede editar un borrador. Usa «Volver a borrador» para modificarla.' using errcode = '22023';
    end if;
  end if;

  update quotes set
    issue_date = coalesce(d.issue_date, issue_date), valid_until = d.valid_until,
    client_id = d.client_id, site_id = d.site_id,
    client_name = coalesce(nullif(btrim(d.client_name), ''), v_client.business_name, v_client.name),
    client_ruc = nullif(btrim(d.client_ruc), ''), client_address = nullif(btrim(d.client_address), ''),
    contact_name = nullif(btrim(d.contact_name), ''),
    subject = btrim(d.subject), service_type = nullif(d.service_type, ''), specialty = nullif(d.specialty, ''),
    currency = coalesce(d.currency, 'PEN'), exchange_rate = d.exchange_rate, igv_rate = coalesce(d.igv_rate, 18),
    payment_terms = nullif(btrim(d.payment_terms), ''), delivery_time = nullif(btrim(d.delivery_time), ''),
    warranty = nullif(btrim(d.warranty), ''), notes = nullif(btrim(d.notes), ''), internal_notes = nullif(btrim(d.internal_notes), ''),
    version = case when v_new then version else version + 1 end, updated_at = now(), updated_by = auth.uid()
  where id = q.id;

  -- Ítems: se conservan los ids existentes, se agregan los nuevos y se borran los quitados
  select coalesce(array_agg((x ->> 'id')::uuid), '{}') into v_ids from jsonb_array_elements(coalesce(p_items, '[]')) x;
  if exists (select 1 from quote_items where id = any (v_ids) and quote_id <> q.id) then
    raise exception 'Uno de los ítems pertenece a otra cotización' using errcode = '22023';
  end if;
  delete from quote_items where quote_id = q.id and not (id = any (v_ids));
  insert into quote_items (id, quote_id, position, description, supplier_id, unit, quantity, unit_price, unit_cost, commission)
  select i.id, q.id, x.n, btrim(i.description), i.supplier_id, coalesce(nullif(upper(btrim(i.unit)), ''), 'UND'),
         i.quantity, coalesce(i.unit_price, 0), coalesce(i.unit_cost, 0), coalesce(i.commission, 0)
  from jsonb_array_elements(coalesce(p_items, '[]')) with ordinality x(j, n), jsonb_populate_record(null::quote_items, x.j) i
  on conflict (id) do update set position = excluded.position, description = excluded.description, supplier_id = excluded.supplier_id,
    unit = excluded.unit, quantity = excluded.quantity, unit_price = excluded.unit_price, unit_cost = excluded.unit_cost, commission = excluded.commission;

  perform recalc_quote(q.id);
  perform log_quote(q.id, case when v_new then 'creó la cotización ' else 'editó la cotización ' end || q.code);
  select * into q from quotes where id = q.id;
  return q;
end $$;

/* ───────────── 5. Estados ───────────── */
-- Borrador → Enviada → Aprobada / Rechazada. «Volver a borrador» sube la revisión si ya había salido al cliente.
create or replace function public.set_quote_status(p_id uuid, p_version int, p_status text, p_note text default null, p_client_order text default null)
returns public.quotes
language plpgsql security definer set search_path = public as $$
declare
  q quotes;
  v_ok boolean;
begin
  if not has_perm('cotizaciones.gestionar') then
    raise exception 'No tienes permiso para cambiar el estado' using errcode = '42501';
  end if;
  select * into q from quotes where id = p_id for update;
  if not found then
    raise exception 'La cotización no existe' using errcode = '22023';
  end if;
  if q.version is distinct from p_version then
    raise exception 'Otra persona modificó esta cotización. Recárgala antes de cambiar el estado.' using errcode = '40001';
  end if;
  v_ok := case q.status
    when 'Borrador' then p_status in ('Enviada', 'Aprobada', 'Anulada')
    when 'Enviada' then p_status in ('Aprobada', 'Rechazada', 'Borrador', 'Anulada')
    when 'Aprobada' then p_status in ('Borrador', 'Anulada')
    when 'Rechazada' then p_status in ('Borrador', 'Anulada')
    else false end;
  if not coalesce(v_ok, false) then
    raise exception 'No se puede pasar de % a %', q.status, p_status using errcode = '22023';
  end if;
  if p_status in ('Enviada', 'Aprobada') and q.total <= 0 then
    raise exception 'Agrega al menos un ítem con precio antes de continuar' using errcode = '22023';
  end if;
  if q.status = 'Aprobada' and exists (select 1 from services where quote_id = p_id) then
    raise exception 'La cotización ya tiene servicios registrados: no se puede modificar ni anular' using errcode = '22023';
  end if;

  update quotes set
    status = p_status, status_note = nullif(btrim(p_note), ''),
    client_order = case when p_status = 'Aprobada' then nullif(btrim(p_client_order), '') when p_status = 'Borrador' then null else client_order end,
    revision = revision + case when p_status = 'Borrador' and sent_at is not null then 1 else 0 end,
    sent_at = case when p_status = 'Enviada' then now() when p_status = 'Borrador' then null else sent_at end,
    decided_at = case when p_status in ('Aprobada', 'Rechazada') then now() when p_status = 'Borrador' then null else decided_at end,
    version = version + 1, updated_at = now(), updated_by = auth.uid()
  where id = p_id returning * into q;
  perform log_quote(p_id, case p_status
    when 'Enviada' then 'marcó como enviada la cotización ' when 'Aprobada' then 'registró la aprobación de la cotización '
    when 'Rechazada' then 'registró el rechazo de la cotización ' when 'Anulada' then 'anuló la cotización '
    else 'volvió a borrador la cotización ' end || q.code || coalesce(': ' || q.status_note, ''));
  return q;
end $$;

create or replace function public.duplicate_quote(p_id uuid) returns public.quotes
language plpgsql security definer set search_path = public as $$
declare
  s quotes;
  q quotes;
  n int;
begin
  if not has_perm('cotizaciones.gestionar') then
    raise exception 'No tienes permiso para crear cotizaciones' using errcode = '42501';
  end if;
  select * into s from quotes where id = p_id;
  if not found then
    raise exception 'La cotización no existe' using errcode = '22023';
  end if;
  n := next_counter('COTP');
  insert into quotes (number, code, issue_date, valid_until, client_id, site_id, client_name, client_ruc, client_address, contact_name, subject,
    service_type, specialty, currency, exchange_rate, igv_rate, payment_terms, delivery_time, warranty, notes, internal_notes)
  values (n, 'COTP-' || lpad(n::text, 8, '0'), (now() at time zone 'America/Lima')::date,
    (now() at time zone 'America/Lima')::date + (select valid_days from quote_settings), s.client_id, s.site_id, s.client_name, s.client_ruc,
    s.client_address, s.contact_name, s.subject, s.service_type, s.specialty, s.currency, s.exchange_rate, s.igv_rate, s.payment_terms,
    s.delivery_time, s.warranty, s.notes, s.internal_notes)
  returning * into q;
  insert into quote_items (quote_id, position, description, supplier_id, unit, quantity, unit_price, unit_cost, commission)
  select q.id, position, description, supplier_id, unit, quantity, unit_price, unit_cost, commission from quote_items where quote_id = p_id;
  perform recalc_quote(q.id);
  perform log_quote(q.id, 'duplicó ' || s.code || ' como ' || q.code);
  select * into q from quotes where id = q.id;
  return q;
end $$;

/* ───────────── 6. Consultas ───────────── */
create or replace function public.search_text(q public.quotes) returns text
language sql stable set search_path = public as $$
  select translate(
    lower(concat_ws(' ', q.code, q.number, q.client_order, q.subject, q.client_name, q.client_ruc, c.name, st.code, replace(st.code, ' ', ''), st.name)),
    'áéíóúàèìòùäëïöüâêîôûñç', 'aeiouaeiouaeiouaeiounc')
  from (select 1) one
  left join clients c on c.id = q.client_id
  left join sites st on st.id = q.site_id;
$$;

-- Último precio, costo y proveedor de cada concepto ya cotizado: se sugieren al escribir la descripción
create or replace function public.quote_item_history() returns table (
  description text, unit text, unit_price numeric, unit_cost numeric, supplier_id uuid, currency text, uses bigint, last_date date)
language sql stable set search_path = public as $$
  select distinct on (lower(i.description)) i.description, i.unit, i.unit_price, i.unit_cost, i.supplier_id, q.currency,
         count(*) over (partition by lower(i.description)), q.issue_date
  from quote_items i join quotes q on q.id = i.quote_id
  where q.status <> 'Anulada'
  order by lower(i.description), q.issue_date desc, q.number desc
  limit 1000;
$$;

-- Resumen de la lista: montos en soles (los de dólares, con el tipo de cambio de cada cotización)
create or replace function public.quote_stats() returns json
language sql stable set search_path = public as $$
  with t as (select (now() at time zone 'America/Lima')::date hoy),
  x as (select q.*, case when currency = 'USD' then coalesce(exchange_rate, 0) else 1 end tc from quotes q)
  select json_build_object(
    'borradores', count(*) filter (where status = 'Borrador'),
    'enviadas', count(*) filter (where status = 'Enviada'),
    'enviadas_monto', coalesce(sum(total * tc) filter (where status = 'Enviada'), 0),
    'vencidas', count(*) filter (where status = 'Enviada' and valid_until < hoy),
    'aprobadas_mes', count(*) filter (where status = 'Aprobada' and date_trunc('month', decided_at at time zone 'America/Lima') = date_trunc('month', hoy::timestamp)),
    'aprobadas_mes_monto', coalesce(sum(total * tc) filter (where status = 'Aprobada' and date_trunc('month', decided_at at time zone 'America/Lima') = date_trunc('month', hoy::timestamp)), 0),
    'sin_servicio', count(*) filter (where status = 'Aprobada' and not exists (select 1 from services s where s.quote_id = x.id))
  ) from x, t;
$$;

revoke all on function public.save_quote(uuid, int, jsonb, jsonb), public.set_quote_status(uuid, int, text, text, text), public.duplicate_quote(uuid),
  public.search_text(public.quotes), public.quote_item_history(), public.quote_stats() from public, anon;
grant execute on function public.save_quote(uuid, int, jsonb, jsonb), public.set_quote_status(uuid, int, text, text, text), public.duplicate_quote(uuid),
  public.search_text(public.quotes), public.quote_item_history(), public.quote_stats() to authenticated;

/* ───────────── 7. Enlace con los servicios ───────────── */
-- Solo se enlaza una cotización aprobada del mismo cliente, y solo quien puede gestionar cotizaciones
create or replace function public.tg_service_quote() returns trigger
language plpgsql security definer set search_path = public as $$
declare q quotes;
begin
  if tg_op = 'UPDATE' and new.quote_id is not distinct from old.quote_id and new.client_id is not distinct from old.client_id then
    return new;
  end if;
  if tg_op = 'UPDATE' and new.quote_id is distinct from old.quote_id and auth.uid() is not null and not has_perm('cotizaciones.gestionar') then
    raise exception 'No tienes permiso para cambiar la cotización del servicio' using errcode = '42501';
  end if;
  if new.quote_id is null then
    return new;
  end if;
  if tg_op = 'INSERT' and auth.uid() is not null and not has_perm('cotizaciones.gestionar') then
    raise exception 'No tienes permiso para crear servicios desde una cotización' using errcode = '42501';
  end if;
  -- Bloquea la cotización: que no vuelva a borrador mientras se registra el servicio
  select * into q from quotes where id = new.quote_id for share;
  if q.client_id is distinct from new.client_id then
    raise exception 'El cliente del servicio no es el de la cotización %', q.code using errcode = '22023';
  end if;
  if q.status <> 'Aprobada' then
    raise exception 'La cotización % no está aprobada', q.code using errcode = '22023';
  end if;
  return new;
end $$;
revoke all on function public.tg_service_quote() from public, anon, authenticated;
drop trigger if exists trg_service_quote on public.services;
create trigger trg_service_quote before insert or update of quote_id, client_id on public.services
  for each row execute function public.tg_service_quote();

/* ───────────── 8. Eliminar clientes y sedes: también cuentan las cotizaciones ───────────── */
create or replace function public.delete_site(p_id uuid) returns text
language plpgsql security definer set search_path = public as $$
begin
  if not public.has_perm('catalogos.admin') then
    raise exception 'No tienes permiso para eliminar sedes' using errcode = '42501';
  end if;
  if exists (select 1 from services where site_id = p_id) or exists (select 1 from quotes where site_id = p_id) then
    update sites set active = false where id = p_id;
    return 'disabled';
  end if;
  delete from sites where id = p_id; -- su inventario (site_equipment) se borra en cascada
  return 'deleted';
end $$;

create or replace function public.delete_client(p_id uuid) returns text
language plpgsql security definer set search_path = public as $$
begin
  if not public.has_perm('catalogos.admin') then
    raise exception 'No tienes permiso para eliminar clientes' using errcode = '42501';
  end if;
  -- Sedes: se borran las que no tienen servicios ni cotizaciones y se desactivan las demás
  delete from sites s where s.client_id = p_id
    and not exists (select 1 from services v where v.site_id = s.id) and not exists (select 1 from quotes q where q.site_id = s.id);
  update sites set active = false where client_id = p_id;
  if exists (select 1 from services where client_id = p_id) or exists (select 1 from sites where client_id = p_id)
     or exists (select 1 from quotes where client_id = p_id) then
    update clients set active = false where id = p_id;
    return 'disabled';
  end if;
  delete from clients where id = p_id;
  return 'deleted';
end $$;

notify pgrst, 'reload schema';

insert into public.schema_migrations (name) values ('018_quotes.sql') on conflict do nothing;
