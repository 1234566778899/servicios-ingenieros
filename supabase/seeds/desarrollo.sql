-- Datos FICTICIOS para el proyecto de desarrollo. No ejecutar en producción.
do $$ begin
  if exists (select 1 from services) or (select count(*) from clients) > 5 then raise exception 'Esta base ya tiene datos: el seed es solo para desarrollo'; end if;
end $$;
insert into counters (key, value) values ('COTP', 6557) on conflict (key) do nothing;
insert into clients (id, name, business_name, ruc, address) values
 ('c0000000-0000-4000-8000-000000000001', 'DEPORTES ANDES (demo)', 'DEPORTES ANDES S.A.C.', '20999999991', 'Av. Ejemplo 1301, int. 301, Miraflores, Lima'),
 ('c0000000-0000-4000-8000-000000000002', 'BANCO PACÍFICO SUR (demo)', 'BANCO PACÍFICO SUR S.A.', '20999999992', 'Av. Demostración 450, San Isidro, Lima') on conflict do nothing;
insert into sites (id, client_id, name, code, address, district, province, contact_name) values
 ('50000000-0000-4000-8000-000000000001', 'c0000000-0000-4000-8000-000000000001', 'Mall Norte', 'DA101', 'Av. Ejemplo 100', 'INDEPENDENCIA', 'LIMA', 'Encargada de tienda'),
 ('50000000-0000-4000-8000-000000000002', 'c0000000-0000-4000-8000-000000000001', 'Plaza Centro', 'DA102', 'Jr. Ejemplo 200', 'LIMA', 'LIMA', null),
 ('50000000-0000-4000-8000-000000000003', 'c0000000-0000-4000-8000-000000000002', 'Agencia Principal', 'BP001', 'Av. Demostración 450', 'SAN ISIDRO', 'LIMA', null) on conflict do nothing;
insert into suppliers (name, ruc) values ('PROVEEDOR UNO E.I.R.L. (demo)', '20999999981'), ('PROVEEDOR DOS S.A.C. (demo)', '20999999982') on conflict do nothing;
insert into equipment_types (name, default_unit) values ('Split decorativo', 'BTU') on conflict do nothing;
insert into report_templates (code, name, service_type, issued_at) select 'F-DEMO-01', 'Informe técnico (demo)', 'Mantenimiento preventivo', current_date
 where not exists (select 1 from report_templates);
