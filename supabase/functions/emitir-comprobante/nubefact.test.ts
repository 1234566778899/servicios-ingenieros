import { fromNubefact, toNubefact } from './nubefact.ts';
const eq = (a: unknown, b: unknown) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${JSON.stringify(a)} ≠ ${JSON.stringify(b)}`); };
const v = { id: 'x', doc_type: 'Factura', series: 'F001', number: 7, client_doc: '20999999991', client_name: 'DEMO', issue_date: '2026-12-28', due_date: '2027-01-27', currency: 'PEN',
  igv_rate: 18, subtotal: 600, igv: 108, total: 708, payment_condition: 'Crédito', detraction_rate: 0 };
const items = [{ description: 'A', unit: 'UND', quantity: 1, unit_price: 500 }, { description: 'B', unit: 'SERV', quantity: 5, unit_price: 20 }];
Deno.test('mismos importes que el ejemplo oficial', () => {
  const j: any = toNubefact(v, items, null);
  eq([j.tipo_de_comprobante, j.fecha_de_emision, j.cliente_tipo_de_documento, j.total_gravada, j.total_igv, j.total], [1, '28-12-2026', 6, 600, 108, 708]);
  eq(j.items.map((i: any) => [i.unidad_de_medida, i.precio_unitario, i.subtotal, i.igv, i.total]), [['NIU', 590, 500, 90, 590], ['ZZ', 23.6, 100, 18, 118]]);
  eq(j.venta_al_credito, [{ cuota: 1, fecha_de_pago: '27-01-2027', importe: 708 }]);
});
Deno.test('nota de crédito apunta al original', () => {
  const j: any = toNubefact({ ...v, doc_type: 'Nota de crédito', total: 118 }, items, v);
  eq([j.tipo_de_comprobante, j.documento_que_se_modifica_tipo, j.documento_que_se_modifica_serie, j.documento_que_se_modifica_numero, j.venta_al_credito], [3, 1, 'F001', 7, undefined]);
});
Deno.test('sin IGV o sin código de detracción no se envía', () => {
  for (const x of [{ igv_rate: 0 }, { detraction_rate: 12 }]) { let failed = false; try { toNubefact({ ...v, ...x }, items, null); } catch { failed = true; } eq(failed, true); }
});
Deno.test('respuestas', () => {
  eq(fromNubefact(false, { errors: 'Ya existe' }).status, 'Rechazada'); eq(fromNubefact(true, { aceptada_por_sunat: true }).status, 'Aceptada'); eq(fromNubefact(true, {}).status, 'Pendiente');
});
