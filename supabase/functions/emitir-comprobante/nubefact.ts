// Traduce un comprobante de la app al JSON de Nubefact y su respuesta a la de la app. Sin red ni base: se prueba con `deno test`.
// Los campos de envío siguen los ejemplos oficiales (EJEMPLOS-DE-ARCHIVOS-JSON, 12/2026). Los de la RESPUESTA y la cabecera de
// autenticación no están en esos ejemplos: confirmarlos con el manual y una cuenta de prueba antes de activar el proveedor.
// deno-lint-ignore-file no-explicit-any
const TYPE: Record<string, number> = { Factura: 1, Boleta: 2, 'Nota de crédito': 3 };
const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const date = (iso: string) => iso.split('-').reverse().join('-');

export function toNubefact(v: any, items: any[], ref: any | null) {
  if (Number(v.igv_rate) <= 0) throw new Error('Los comprobantes sin IGV (exonerados o inafectos) aún no se pueden emitir desde la app.');
  if (Number(v.detraction_rate) > 0 && !v.detraction_code) throw new Error('Falta el código de detracción del proveedor.');
  const rate = Number(v.igv_rate) / 100;
  const doc = v.client_doc ?? '';
  const credit = v.payment_condition === 'Crédito' && v.doc_type !== 'Nota de crédito';
  const detraction = Number(v.detraction_rate) > 0;
  const detractionTotal = r2(v.total * Number(v.detraction_rate) / 100);
  return {
    operacion: 'generar_comprobante', tipo_de_comprobante: TYPE[v.doc_type], serie: v.series, numero: v.number, sunat_transaction: detraction ? 30 : 1,
    cliente_tipo_de_documento: doc.length === 11 ? 6 : doc.length === 8 ? 1 : '-', cliente_numero_de_documento: doc || '-',
    cliente_denominacion: v.client_name, cliente_direccion: v.client_address ?? '', cliente_email: v.client_email ?? '',
    fecha_de_emision: date(v.issue_date), fecha_de_vencimiento: credit ? date(v.due_date) : '',
    moneda: v.currency === 'USD' ? 2 : 1, tipo_de_cambio: v.currency === 'USD' ? v.exchange_rate : '', porcentaje_de_igv: v.igv_rate,
    total_gravada: v.subtotal, total_igv: v.igv, total: v.total,
    detraccion: detraction, ...(detraction ? { detraccion_tipo: v.detraction_code, detraccion_total: detractionTotal, medio_de_pago_detraccion: 1 } : {}),
    observaciones: v.notes ?? '', orden_compra_servicio: v.client_order ?? '', codigo_unico: v.id,
    ...(ref ? { documento_que_se_modifica_tipo: TYPE[ref.doc_type], documento_que_se_modifica_serie: ref.series, documento_que_se_modifica_numero: ref.number,
      // 1 = anulación total (ejemplos oficiales). El código para una parcial falta confirmarlo con el manual
      tipo_de_nota_de_credito: Number(v.total) === Number(ref.total) ? 1 : 7 } : {}),
    enviar_automaticamente_a_la_sunat: true, enviar_automaticamente_al_cliente: false,
    medio_de_pago: credit ? 'credito' : '', formato_de_pdf: 'A4',
    items: items.map((i) => {
      const subtotal = r2(i.quantity * i.unit_price), igv = r2(subtotal * rate);
      return {
        // NIU: producto; ZZ: servicio
        unidad_de_medida: ['UND', 'NIU', 'PZA'].includes(i.unit) ? 'NIU' : 'ZZ', codigo: '', descripcion: i.description, cantidad: i.quantity,
        valor_unitario: i.unit_price, precio_unitario: r2(i.unit_price * (1 + rate)), subtotal, tipo_de_igv: 1, igv, total: r2(subtotal + igv),
        anticipo_regularizacion: false,
      };
    }),
    ...(credit ? { venta_al_credito: [{ cuota: 1, fecha_de_pago: date(v.due_date), importe: r2(v.total - (detraction ? detractionTotal : 0)) }] } : {}),
  };
}

export const query = (v: any, operacion: 'consultar_comprobante') => ({ operacion, tipo_de_comprobante: TYPE[v.doc_type], serie: v.series, numero: v.number });
export const cancel = (v: any, motivo: string) => ({ operacion: 'generar_anulacion', tipo_de_comprobante: TYPE[v.doc_type], serie: v.series, numero: v.number, motivo, codigo_unico: '' });

export interface Result { status: 'Pendiente' | 'Aceptada' | 'Rechazada'; message: string | null; pdf: string | null; xml: string | null; cdr: string | null }
export function fromNubefact(ok: boolean, body: any): Result {
  const none = { pdf: null, xml: null, cdr: null };
  if (!ok || body?.errors) return { status: 'Rechazada', message: String(body?.errors ?? 'El proveedor no aceptó el comprobante.'), ...none };
  return {
    status: body.aceptada_por_sunat ? 'Aceptada' : 'Pendiente', message: body.sunat_description || body.sunat_soap_error || null,
    pdf: body.enlace_del_pdf || null, xml: body.enlace_del_xml || null, cdr: body.enlace_del_cdr || null,
  };
}
