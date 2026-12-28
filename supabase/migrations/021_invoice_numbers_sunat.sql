-- Número automático y estado de SUNAT de los comprobantes.
-- · El número lo asigna la app al emitir: el siguiente de la serie según el contador ('Factura F001' en counters) o el mayor registrado.
--   Se asigna al emitir, no en el borrador, para no dejar saltos si el borrador se elimina.
-- · Estado de SUNAT: con proveedor lo pone la Edge Function; en registro manual lo marca el usuario tras verificarlo (set_sunat_status).
-- Se puede volver a ejecutar.

alter table public.invoices drop constraint if exists invoices_sunat_check;
alter table public.invoices add constraint invoices_sunat_check check (sunat_status in ('Enviando', 'Pendiente', 'Aceptada', 'Rechazada', 'De baja'));

create or replace function public.invoice_series(p_type text) returns text
language sql stable set search_path = public as $$
  select case p_type when 'Factura' then invoice_series when 'Boleta' then receipt_series else credit_series end from billing_settings;
$$;
create or replace function public.last_invoice_number(p_type text, p_series text) returns int
language sql stable security definer set search_path = public as $$
  select greatest(coalesce((select value from counters where key = p_type || ' ' || p_series), 0),
                  coalesce((select max(number) from invoices where doc_type = p_type and series = p_series), 0))::int;
$$;

-- El número que ya tiene (envío rechazado o registro corregido) o el siguiente de la serie
create or replace function public.assign_invoice_number(v public.invoices, out p_series text, out p_number int)
language plpgsql security definer set search_path = public as $$
begin
  p_series := v.series; p_number := v.number;
  if p_number is not null then return; end if;
  p_series := invoice_series(v.doc_type);
  -- Dos emisiones a la vez esperan su turno y no repiten número
  perform pg_advisory_xact_lock(hashtext('comprobante ' || v.doc_type || ' ' || p_series));
  p_number := last_invoice_number(v.doc_type, p_series) + 1;
  insert into counters (key, value) values (v.doc_type || ' ' || p_series, p_number) on conflict (key) do update set value = excluded.value;
end $$;

-- Serie, último número y siguiente de cada tipo
create or replace function public.invoice_numbers() returns json
language plpgsql stable security definer set search_path = public as $$
begin
  if not has_perm('facturas.consultar') then
    raise exception 'No tienes permiso para consultar facturas' using errcode = '42501';
  end if;
  return (select json_object_agg(t, json_build_object('series', invoice_series(t), 'last', last_invoice_number(t, invoice_series(t))))
    from unnest(array['Factura', 'Boleta', 'Nota de crédito']) t);
end $$;

-- Último número emitido fuera de la app, para continuar desde ahí
create or replace function public.set_last_invoice_number(p_type text, p_last int) returns void
language plpgsql security definer set search_path = public as $$
declare s text := invoice_series(p_type); m int;
begin
  if not (has_perm('facturas.gestionar') and has_perm('catalogos.admin')) then
    raise exception 'No tienes permiso para cambiar la numeración' using errcode = '42501';
  end if;
  if p_type is null or p_type not in ('Factura', 'Boleta', 'Nota de crédito') or p_last is null or p_last not between 0 and 99999998 then
    raise exception 'El último número no es válido' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtext('comprobante ' || p_type || ' ' || s));
  select max(number) into m from invoices where doc_type = p_type and series = s;
  if m > p_last then
    raise exception 'Ya está registrada %-%: el último número no puede ser menor', s, m using errcode = '22023';
  end if;
  insert into counters (key, value) values (p_type || ' ' || s, p_last) on conflict (key) do update set value = excluded.value;
end $$;

create or replace function public.issue_invoice(p_id uuid, p_version int, p_series text default null, p_number int default null, p_issue_date date default null) returns public.invoices
language plpgsql security definer set search_path = public as $$
declare v invoices; s text := upper(btrim(p_series)); n int := p_number;
begin
  v := lock_invoice(p_id, p_version);
  if (select provider from billing_settings) <> 'manual' then
    raise exception 'La emisión electrónica está activa: usa «Emitir»' using errcode = '22023';
  end if;
  perform check_invoice(v);
  if s is null and n is null then
    select * into s, n from assign_invoice_number(v);
  end if;
  if s is null or s !~ '^[A-Z0-9]{4}$' or n is null or n < 1 then
    raise exception 'Escribe la serie (4 caracteres, p. ej. F001) y el número' using errcode = '22023';
  end if;
  if exists (select 1 from invoices where doc_type = v.doc_type and series = s and number = n and id <> p_id) then
    raise exception '% %-% ya está registrada', v.doc_type, s, n using errcode = '22023';
  end if;
  if p_issue_date > (now() at time zone 'America/Lima')::date then
    raise exception 'La fecha de emisión no puede ser futura' using errcode = '22023';
  end if;
  update invoices set status = 'Emitida', series = s, number = n, issue_date = coalesce(p_issue_date, issue_date),
    due_date = case when payment_condition = 'Contado' then coalesce(p_issue_date, issue_date) else greatest(due_date, coalesce(p_issue_date, issue_date)) end,
    status_note = null, provider = 'manual', version = version + 1, updated_at = now(), updated_by = auth.uid()
  where id = p_id;
  if v.ref_invoice_id is not null then perform recalc_invoice(v.ref_invoice_id); end if;
  select * into v from invoices where id = p_id;
  perform log_invoice(p_id, 'registró la emisión de ' || v.code);
  return v;
end $$;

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
  select * into s, n from assign_invoice_number(v);
  update invoices set series = s, number = n, provider = b.provider, sunat_status = 'Enviando', sunat_message = null,
    version = version + 1, updated_at = now(), updated_by = auth.uid() where id = p_id returning * into v;
  perform log_invoice(p_id, 'envió ' || v.code || ' a SUNAT');
  return v;
end $$;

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
  update invoices set status = p_status, sunat_status = case when p_status = 'Borrador' then null else sunat_status end,
    sunat_message = case when p_status = 'Borrador' then null else sunat_message end, status_note = nullif(btrim(p_note), ''), version = version + 1, updated_at = now(), updated_by = auth.uid() where id = p_id;
  if v.ref_invoice_id is not null then perform recalc_invoice(v.ref_invoice_id); end if;
  perform log_invoice(p_id, case p_status when 'Anulada' then 'anuló ' || v.code || ': ' || btrim(p_note) else 'volvió a borrador ' || v.code end);
  select * into v from invoices where id = p_id;
  return v;
end $$;

create or replace function public.finish_invoice_emission(p_id uuid, p_result text, p_message text, p_response jsonb, p_pdf text, p_xml text, p_cdr text) returns public.invoices
language plpgsql security definer set search_path = public as $$
declare v invoices;
begin
  if p_result is null or p_result not in ('Pendiente', 'Aceptada', 'Rechazada', 'Anulada') then
    raise exception 'Resultado no válido' using errcode = '22023';
  end if;
  update invoices set
    status = case p_result when 'Anulada' then 'Anulada' when 'Rechazada' then status else 'Emitida' end,
    sunat_status = case p_result when 'Anulada' then 'De baja' else p_result end,
    sunat_message = p_message, provider_response = p_response,
    pdf_url = coalesce(p_pdf, pdf_url), xml_url = coalesce(p_xml, xml_url), cdr_url = coalesce(p_cdr, cdr_url), version = version + 1, updated_at = now()
  where id = p_id returning * into v;
  if v.ref_invoice_id is not null then perform recalc_invoice(v.ref_invoice_id); end if;
  perform log_invoice(p_id, 'SUNAT: ' || v.code || ' ' || lower(p_result) || coalesce(' · ' || p_message, ''));
  return v;
end $$;

-- Registro manual: lo que el usuario verificó en SUNAT. p_status null = sin confirmar
create or replace function public.set_sunat_status(p_id uuid, p_version int, p_status text, p_message text default null) returns public.invoices
language plpgsql security definer set search_path = public as $$
declare v invoices;
begin
  v := lock_invoice(p_id, p_version);
  if v.provider <> 'manual' then
    raise exception 'El estado de este comprobante lo actualiza el proveedor' using errcode = '22023';
  end if;
  if v.status = 'Borrador' then
    raise exception 'El comprobante aún no se emitió' using errcode = '22023';
  end if;
  if p_status not in ('Pendiente', 'Aceptada', 'Rechazada', 'De baja') or (p_status = 'De baja' and v.status <> 'Anulada') then
    raise exception 'Estado no válido para este comprobante' using errcode = '22023';
  end if;
  update invoices set sunat_status = p_status, sunat_message = nullif(btrim(p_message), ''), version = version + 1, updated_at = now(), updated_by = auth.uid()
  where id = p_id returning * into v;
  perform log_invoice(p_id, 'marcó en SUNAT: ' || lower(coalesce(p_status, 'sin confirmar')) || coalesce(' · ' || v.sunat_message, ''));
  return v;
end $$;

revoke all on function public.invoice_series(text), public.last_invoice_number(text, text), public.assign_invoice_number(public.invoices), public.invoice_numbers(),
  public.set_last_invoice_number(text, int), public.set_sunat_status(uuid, int, text, text) from public, anon, authenticated;
grant execute on function public.invoice_numbers(), public.set_last_invoice_number(text, int), public.set_sunat_status(uuid, int, text, text) to authenticated;

notify pgrst, 'reload schema';
insert into public.schema_migrations (name) values ('021_invoice_numbers_sunat.sql') on conflict do nothing;
