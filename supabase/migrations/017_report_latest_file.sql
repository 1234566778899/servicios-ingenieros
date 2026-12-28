-- Informes: solo se conserva el Word de la última versión de cada servicio.
-- Cada Word lleva las fotos dentro (2–17 MB) y antes se guardaba cada versión generada: los informes ocupaban más
-- que todas las fotos. Las versiones anteriores siguen en el historial (número, fecha, quién), pero «sin archivos».
-- 1) RPC prune_report_files(servicio): quita las rutas de las versiones anteriores y devuelve los archivos que
--    quedaron sin usar para que la app los borre de Storage (desde SQL no se pueden borrar objetos de Storage).
-- 2) Storage: quien puede ver el servicio puede borrar un archivo de informes que ya no usa ningún informe.
-- Se puede volver a ejecutar.

create or replace function public.prune_report_files(p_service uuid) returns text[]
language plpgsql security definer set search_path = public as $$
declare
  v_keep uuid;
  v_paths text[];
begin
  if not public.can_view_service(p_service) then
    raise exception 'No tienes acceso a este servicio.';
  end if;

  -- La última versión que tiene archivo es la que se conserva
  select id into v_keep from reports
   where service_id = p_service and (docx_path is not null or pdf_path is not null)
   order by version desc, generated_at desc
   limit 1;
  if v_keep is null then
    return '{}';
  end if;

  with old as (
    update reports r set docx_path = null, pdf_path = null, docx_size = null
      from reports o
     where o.id = r.id and r.service_id = p_service and r.id <> v_keep
       and (r.docx_path is not null or r.pdf_path is not null)
    returning o.docx_path, o.pdf_path
  )
  select coalesce(array_agg(p), '{}') into v_paths
    from (select docx_path p from old union select pdf_path from old) x
   where p is not null
     -- Por si la versión conservada usa la misma ruta
     and not exists (select 1 from reports k where k.docx_path = x.p or k.pdf_path = x.p);

  return v_paths;
end;
$$;
revoke all on function public.prune_report_files(uuid) from public, anon;
grant execute on function public.prune_report_files(uuid) to authenticated;

drop policy if exists app_delete_files on storage.objects;
create policy app_delete_files on storage.objects for delete to authenticated
  using (
    (bucket_id = 'photos' and public.has_perm('fotos.gestionar'))
    or (bucket_id = 'reports' and public.has_perm('servicios.editar_otros'))
    -- Archivos de informes que ya no usa ningún informe (versiones anteriores), del servicio que el usuario ve
    or (bucket_id = 'reports' and public.is_active_user()
        and public.can_view_file(name, 'servicios.editar_otros')
        and not exists (select 1 from public.reports r where r.docx_path = name or r.pdf_path = name))
  );

notify pgrst, 'reload schema';

insert into public.schema_migrations (name) values ('017_report_latest_file.sql') on conflict do nothing;
