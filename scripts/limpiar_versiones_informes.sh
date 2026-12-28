#!/usr/bin/env bash
# Limpieza única (migración 017): deja solo el Word de la última versión de cada servicio.
# Las versiones anteriores quedan en el historial «sin archivos» y sus Word se borran de Storage.
# Uso: PGPASSWORD=… SUPABASE_SERVICE_ROLE=<JWT service_role> scripts/limpiar_versiones_informes.sh
set -euo pipefail
: "${PGPASSWORD:?Falta PGPASSWORD}"
: "${SUPABASE_SERVICE_ROLE:?Falta SUPABASE_SERVICE_ROLE (JWT service_role)}"
URL="https://ispohbedwibewesyzagc.supabase.co"
CONN="host=aws-0-us-east-1.pooler.supabase.com port=5432 user=postgres.ispohbedwibewesyzagc dbname=postgres sslmode=require"

# 1) Quitar las rutas de las versiones anteriores (en una transacción) y obtener los archivos que quedan sin usar
PATHS=$(psql "$CONN" -X -At -v ON_ERROR_STOP=1 <<'SQL'
with keep as (
  select distinct on (service_id) id from reports
   where docx_path is not null or pdf_path is not null
   order by service_id, version desc, generated_at desc
), old as (
  update reports r set docx_path = null, pdf_path = null, docx_size = null
    from reports o
   where o.id = r.id and r.id not in (select id from keep)
     and (r.docx_path is not null or r.pdf_path is not null)
  returning o.docx_path, o.pdf_path
)
select p from (select docx_path p from old union select pdf_path from old) x where p is not null;
SQL
)

# 2) Archivos del bucket que ya no usa ningún informe (incluye los recién liberados y huérfanos antiguos)
ORPHANS=$(psql "$CONN" -X -At -v ON_ERROR_STOP=1 -c "
  select name from storage.objects o where bucket_id = 'reports'
     and not exists (select 1 from reports r where r.docx_path = o.name or r.pdf_path = o.name);")

FILES=$(printf '%s\n%s\n' "$PATHS" "$ORPHANS" | sed '/^$/d' | sort -u)
COUNT=$(printf '%s\n' "$FILES" | sed '/^$/d' | wc -l | tr -d ' ')
echo "Archivos a borrar de Storage: $COUNT"
[ "$COUNT" -eq 0 ] && exit 0

# 3) Borrar con la API de Storage (desde SQL no se puede)
JSON=$(printf '%s\n' "$FILES" | python3 -c 'import json,sys; print(json.dumps({"prefixes":[l.strip() for l in sys.stdin if l.strip()]}))')
curl -sS -X DELETE "$URL/storage/v1/object/reports" \
  -H "apikey: $SUPABASE_SERVICE_ROLE" -H "Authorization: Bearer $SUPABASE_SERVICE_ROLE" \
  -H "Content-Type: application/json" -d "$JSON" | python3 -c 'import json,sys; d=json.load(sys.stdin); print("Borrados:", len(d) if isinstance(d,list) else d)'

psql "$CONN" -X -c "select count(*) archivos, pg_size_pretty(sum((metadata->>'size')::bigint)) tamaño from storage.objects where bucket_id = 'reports';"
