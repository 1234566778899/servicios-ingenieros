// Edge Function: emite, consulta y anula comprobantes con el proveedor de facturación electrónica. NO está desplegada.
// Para activarla: desplegarla, guardar NUBEFACT_URL y NUBEFACT_TOKEN en private.app_secrets y poner billing_settings.provider = 'nubefact'.
// Los permisos y validaciones están en begin_invoice_emission; el resultado se guarda con finish_invoice_emission (service_role).
import { createClient } from 'npm:@supabase/supabase-js@2';
import { cancel, fromNubefact, query, toNubefact } from './nubefact.ts';

const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type' };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  const { action, id, version, reason } = await req.json().catch(() => ({}));
  if (!['emitir', 'consultar', 'anular'].includes(action) || typeof id !== 'string') return json({ error: 'Solicitud no válida.' }, 400);

  const url = Deno.env.get('SUPABASE_URL')!;
  const caller = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } } });
  const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  const { data: allowed } = await caller.rpc('has_perm', { p: 'facturas.gestionar' });
  if (!allowed) return json({ error: 'No tienes permiso para gestionar facturas.' }, 403);

  const [route, token] = await Promise.all(['NUBEFACT_URL', 'NUBEFACT_TOKEN'].map(async (n) => (await admin.rpc('get_app_secret', { p_name: n })).data as string | null));
  if (!route || !token) return json({ error: 'Falta configurar el proveedor de facturación.' }, 500);
  const send = async (body: unknown) => {
    const res = await fetch(route, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Token token="${token}"` }, body: JSON.stringify(body), signal: AbortSignal.timeout(40_000),
    });
    // Un error del servidor del proveedor no dice si el comprobante quedó registrado
    if (res.status >= 500) throw new Error(`Proveedor: ${res.status}`);
    return { ok: res.ok, body: await res.json() };
  };
  const finish = async (status: string, message: string | null, response: unknown, r?: { pdf: string | null; xml: string | null; cdr: string | null }) => {
    const { error } = await admin.rpc('finish_invoice_emission', {
      p_id: id, p_result: status, p_message: message, p_response: response, p_pdf: r?.pdf ?? null, p_xml: r?.xml ?? null, p_cdr: r?.cdr ?? null,
    });
    if (error) throw new Error(error.message);
    return json({ status, message });
  };

  const { data: current, error: readError } = await admin.from('invoices').select('*').eq('id', id).single();
  if (readError) return json({ error: 'El comprobante no existe.' }, 404);

  try {
    if (action === 'emitir') {
      const [{ data: items }, { data: ref }] = await Promise.all([
        admin.from('invoice_items').select('*').eq('invoice_id', id).order('position'),
        current.ref_invoice_id ? admin.from('invoices').select('*').eq('id', current.ref_invoice_id).single() : Promise.resolve({ data: null }),
      ]);
      // Antes de reservar el número: lo que no se puede enviar no debe dejarlo «Enviando»
      toNubefact(current, items ?? [], ref);
      const { data: v, error } = await caller.rpc('begin_invoice_emission', { p_id: id, p_version: version });
      if (error) return json({ error: error.message }, 400);
      const res = await send(toNubefact(v, items ?? [], ref));
      const r = fromNubefact(res.ok, res.body);
      return await finish(r.status, r.message, res.body, r);
    }
    if (!current.series || current.provider === 'manual' || !current.sunat_status) return json({ error: 'Este comprobante no se envió al proveedor.' }, 400);
    if (action === 'consultar') {
      const res = await send(query(current, 'consultar_comprobante'));
      const r = fromNubefact(res.ok, res.body);
      // Uno ya emitido no vuelve a rechazado por una consulta fallida
      if (r.status === 'Rechazada' && current.status === 'Emitida') return json({ error: r.message }, 502);
      return await finish(r.status, r.message, res.body, r);
    }
    if (current.status !== 'Emitida') return json({ error: 'Solo se anula un comprobante emitido.' }, 400);
    if (!String(reason ?? '').trim()) return json({ error: 'Indica el motivo de la anulación.' }, 400);
    if (Number(current.paid) > 0 || Number(current.credited) > 0) return json({ error: 'Tiene cobros o notas de crédito: quítalos antes de anular.' }, 400);
    const res = await send(cancel(current, String(reason).trim().slice(0, 100)));
    if (!res.ok || res.body?.errors) return json({ error: String(res.body?.errors ?? 'El proveedor no aceptó la anulación.') }, 502);
    return await finish('Anulada', String(reason).trim(), res.body);
  } catch (e) {
    console.error(action, id, e);
    const msg = e instanceof Error ? e.message : String(e);
    return json({ error: /proveedor:|timeout|timed out|fetch|network|JSON/i.test(msg) ? 'El proveedor no respondió. Usa «Consultar estado» antes de volver a enviar.' : msg }, 502);
  }
});
