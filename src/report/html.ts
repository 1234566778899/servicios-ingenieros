import { siteAddress } from '../lib/format';
import { PHOTO, photoRows, rowLayout, type PhotoRow, type ReportImage, type ReportModel } from './model';
import { isRichEmpty, toRichHtml } from '../lib/richText';
import logo from '../assets/logo.png?inline';

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

const CSS = `
  @page { size: A4; margin: 0; }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: Arial, Helvetica, sans-serif; font-size: 10pt; color: #1b1b1b; background: #e8e8e8; }
  .page { width: 210mm; min-height: 297mm; padding: 14mm 16mm; margin: 0 auto 12px; background: #fff; page-break-after: always; }
  .page:last-child { page-break-after: auto; }
  @media print { body { background: #fff; } .page { margin: 0; } }
  table { width: 100%; border-collapse: collapse; }
  th, td { border: 1px solid #555; padding: 4px 6px; vertical-align: top; }
  th { background: #1f4e79; color: #fff; font-weight: bold; font-size: 8.5pt; text-transform: uppercase; }
  .hdr td { font-size: 8.5pt; }
  h2 { font-size: 11pt; background: #dde6f0; padding: 5px 8px; margin: 16px 0 8px; border-left: 4px solid #1f4e79; }
  h3 { font-size: 10pt; margin: 12px 0 6px; }
  .cover { display: flex; flex-direction: column; justify-content: center; align-items: center; text-align: center; min-height: 220mm; gap: 18px; }
  .cover h1 { font-size: 30pt; color: #000; margin: 0 8mm; line-height: 1.3; font-weight: 900; }
  .kv td:first-child { width: 32%; font-weight: bold; background: #f3f3f3; }
  .prow { display: flex; justify-content: center; align-items: center; gap: 4mm; margin-bottom: 4mm; page-break-inside: avoid; }
  .prow figure { margin: 0; text-align: center; flex: 0 0 auto; }
  .prow img { display: block; margin: 0 auto; }
  .prow figcaption { font-size: 7.5pt; color: #444; margin-top: 2px; }
  .stg { font-weight: bold; font-size: 9.5pt; background: #f3f3f3; border-left: 3px solid #1f4e79; padding: 3px 8px; margin: 8px 0 6px; }
  .desc { margin: 4px 0 10px; }
  .desc p:empty::before { content: '\\00a0'; }
  .desc ul, .desc ol { margin: 6px 0 6px 18px; padding: 0; }
  li { text-align: justify; line-height: 1.4; }
  .nc { color: #b00020; font-weight: bold; }
  p { margin: 6px 0; text-align: justify; line-height: 1.4; }
  ul { margin: 6px 0 6px 18px; padding: 0; }
`;

function header(m: ReportModel) {
  return `
  <table class="hdr">
    <tr>
      <td rowspan="3" style="width:28%;text-align:center;vertical-align:middle"><img src="${logo}" alt="Nórdico Ingenieros" style="width:150px"/></td>
      <td rowspan="3" style="text-align:center;vertical-align:middle;font-weight:bold">SERVICIO<br/>FORMATO: INFORME TÉCNICO</td>
      <td style="width:26%">Código: ${esc(m.template.code)}</td>
    </tr>
    <tr><td>Versión: ${esc(m.template.version)}</td></tr>
    <tr><td>Fecha de emisión: ${esc(m.template.issueDate)}</td></tr>
  </table>`;
}

const page = (m: ReportModel, body: string) => `<div class="page">${header(m)}${body}</div>`;

const cover = (m: ReportModel) => page(m, `
  <div class="cover">
    <h1>${esc(m.coverTitle).replace(' · ', '<br/>')}</h1>
  </div>`);

const memoria = (m: ReportModel, n: number) => `<h2>${n}. MEMORIA DESCRIPTIVA</h2>
  ${m.description ? `<p>${esc(m.description)}</p>` : ''}
  <table class="kv">
    <tr><td>Cliente</td><td>${esc(m.clientName)}</td></tr>
    <tr><td>Tienda / Sede</td><td>${esc(m.site?.name ?? '')}</td></tr>
    <tr><td>Dirección</td><td>${esc(siteAddress(m.site) || '—')}</td></tr>
    <tr><td>Tipo de servicio</td><td>${esc(m.serviceType)}</td></tr>
    <tr><td>Fecha de ejecución</td><td>${esc(m.executionDate)}</td></tr>
    <tr><td>Orden de trabajo</td><td>${esc(m.workOrder)}</td></tr>
  </table>`;

/** Celda de foto: la imagen (con sus figuras) y, si lo hay, el comentario debajo */
const mm = (n: number) => `${n.toFixed(1)}mm`;
/** `grp`: grupo dentro del que se puede intercambiar la foto arrastrándola en la vista previa */
const imgTag = (img: ReportImage, w: number, h: number, grp = '') =>
  `<img src="${img.dataUrl}" data-photo="${img.id}" data-scale="${img.scale}" data-grp="${grp}" style="width:${mm(w)};height:${mm(h)}"/>`;

/** Fila de fotos (ver `photoRows`): 2 en cuadrícula o 1 a todo el ancho (media hoja), centradas. Medidas en mm. */
const photoRow = (row: PhotoRow, grp: string) => {
  const sizes = rowLayout(row, PHOTO.width, PHOTO.gap, PHOTO.height);
  return `<div class="prow">${row.images.map((img, i) =>
    `<figure style="min-width:${mm(sizes[i].cell)}">${imgTag(img, sizes[i].w, sizes[i].h, grp)}${img.caption ? `<figcaption>${esc(img.caption)}</figcaption>` : ''}</figure>`).join('')}</div>`;
};
const rowHeight = (row: PhotoRow) =>
  Math.max(...rowLayout(row, PHOTO.width, PHOTO.gap, PHOTO.height).map((x) => x.h)) + (row.images.some((x) => x.caption) ? 4 : 0) + 4;

/** Bloque del registro fotográfico: `h` = alto aproximado en mm; `keep` = va en la misma hoja que el siguiente (títulos);
 *  `newPage` = empieza hoja nueva (cada sección o equipo, como en Word). */
type Block = { html: string; h: number; keep?: boolean; newPage?: boolean };
/** Alto útil de una hoja de la vista previa (297 mm − márgenes − encabezado), en mm */
const PAGE_H = 247;
const textHeight = (text: string) => (text ? Math.ceil(text.length / 95) * 5.5 + 4 : 0);
const photoBlocks = (images: ReportImage[], grp: string): Block[] =>
  photoRows(images).map((row) => ({ html: photoRow(row, grp), h: rowHeight(row) }));

/** Reparte los bloques en hojas, como las va llenando Word: una fila de fotos que no entra pasa a la hoja siguiente. */
function paginate(m: ReportModel, blocks: Block[]) {
  const pages: string[][] = [];
  let used = Infinity;
  for (let i = 0; i < blocks.length;) {
    // Un título va con lo que le sigue
    let j = i;
    while (blocks[j].keep && j + 1 < blocks.length) j++;
    const unit = blocks.slice(i, j + 1);
    const h = unit.reduce((a, b) => a + b.h, 0);
    if (blocks[i].newPage || used + h > PAGE_H) {
      pages.push([]);
      used = 0;
    }
    pages.at(-1)!.push(...unit.map((b) => b.html));
    used += h;
    i = j + 1;
  }
  return pages.map((p) => page(m, p.join('')));
}

const bullets = (xs: string[]) => `<ul>${xs.map((d) => `<li>${esc(d)}</li>`).join('')}</ul>`;
const doc = (m: ReportModel, pages: string[]) =>
  `<!doctype html><html lang="es"><head><meta charset="utf-8"/><title>${esc(m.baseName)}</title><style>${CSS}</style></head><body>${pages.join('')}</body></html>`;

/** Servicio sin equipos: secciones numeradas según lo que tenga (como los informes de pintura, SCI, etc.).
 *  Las secciones sin datos no aparecen. */
function renderServiceHtml(m: ReportModel) {
  const has = (k: string) => m.sections.includes(k);
  const pages: string[] = [];
  let n = 0;
  if (has('portada')) pages.push(cover(m));

  let body = '';
  if (has('memoria')) body += memoria(m, ++n);
  if (has('detalles')) {
    if (m.prevDetails.length) body += `<h2>${++n}. DETALLES PREVIOS</h2>${bullets(m.prevDetails)}`;
    if (m.workItems.length) body += `<h2>${++n}. TRABAJOS REALIZADOS</h2>${bullets(m.workItems)}`;
  }
  if (body) pages.push(page(m, body));

  const groups = m.photoGroups.filter((g) => g.images.length);
  if (has('fotos') && groups.length) {
    const sec = ++n;
    pages.push(...paginate(m, groups.flatMap((g, i): Block[] => {
      const desc = isRichEmpty(g.description) ? '' : toRichHtml(g.description);
      return [
        ...(i === 0 ? [{ html: `<h2>${sec}. REGISTRO FOTOGRÁFICO</h2>`, h: 13, keep: true, newPage: true }] : []),
        { html: `<h3>${sec}.${i + 1}. ${esc(g.title)}</h3>`, h: 10, keep: true, newPage: i > 0 },
        ...(desc ? [{ html: `<div class="desc">${desc}</div>`, h: textHeight(desc.replace(/<[^>]+>/g, '')), keep: true }] : []),
        ...photoBlocks(g.images, `g${i}`),
      ];
    })));
  }

  let tail = '';
  if (has('conclusiones')) {
    if (m.conclusions.length) tail += `<h2>${++n}. CONCLUSIONES</h2>${bullets(m.conclusions)}`;
    if (m.observations.length) tail += `<h2>${++n}. OBSERVACIONES</h2>${bullets(m.observations)}`;
    if (m.recommendations.length) tail += `<h2>${++n}. RECOMENDACIONES</h2>${bullets(m.recommendations)}`;
  }
  if (tail) pages.push(page(m, tail));
  return doc(m, pages);
}

export function renderReportHtml(m: ReportModel) {
  if (!m.withEquipment) return renderServiceHtml(m);
  const has = (k: string) => m.sections.includes(k);
  const pages: string[] = [];
  let n = 0;

  if (has('portada')) pages.push(cover(m));

  let body = '';
  if (has('memoria')) body += memoria(m, ++n);
  if (has('detalles') && (m.prevDetails.length || m.equipmentSummary)) {
    body += `<h2>${++n}. DETALLES PREVIOS</h2>
      ${m.prevDetails.length ? bullets(m.prevDetails) : ''}
      ${m.equipmentSummary ? `<p>• ${esc(m.equipmentSummary)}</p>` : ''}`;
  }
  if (has('equipos') && m.equipment.length) {
    body += `<h2>${++n}. LISTA DE EQUIPOS</h2>
      <table>
        <tr><th>N.º</th><th>Código</th><th>Tipo de equipo</th><th>Capacidad</th><th>Marca / Modelo</th><th>Serie</th><th>Estado final</th><th>Observación</th></tr>
        ${m.equipment.map((e) => `<tr><td>${e.n}</td><td>${esc(e.code)}</td><td>${esc(e.type)}</td><td>${esc(e.capacity)}</td><td>${esc(e.brandModel)}</td><td>${esc(e.serial)}</td><td class="${e.status === 'No conforme' ? 'nc' : ''}">${esc(e.status)}</td><td>${esc(e.observation)}</td></tr>`).join('')}
      </table>`;
  }
  if (body) pages.push(page(m, body));

  const checklists = m.equipment.filter((e) => e.checklist.length);
  if (has('checklist') && checklists.length) {
    pages.push(page(m, `<h2>${++n}. CHECKLIST DE MANTENIMIENTO</h2>` + checklists.map((e) => `
      <h3>${esc(e.code)} · ${esc(e.type)} ${esc(e.capacity)}</h3>
      <table>
        <tr><th style="width:6%">N.º</th><th style="width:18%">Categoría</th><th>Actividad</th><th style="width:16%">Resultado</th><th style="width:22%">Observación / valor</th></tr>
        ${e.checklist.map((c) => `<tr><td>${c.n}</td><td>${esc(c.category)}</td><td>${esc(c.activity)}</td><td class="${c.result === 'No conforme' ? 'nc' : ''}">${esc(c.result)}</td><td>${esc(c.value)}</td></tr>`).join('')}
      </table>`).join('')));
  }

  const withPhotos = m.equipment.filter((e) => e.photos.length);
  if (has('fotos') && withPhotos.length) {
    const sec = ++n;
    pages.push(...paginate(m, withPhotos.flatMap((e, i): Block[] => [
      ...(i === 0 ? [{ html: `<h2>${sec}. REGISTRO FOTOGRÁFICO</h2>`, h: 13, keep: true, newPage: true }] : []),
      { html: `<h3>${esc(e.code)} · ${esc(e.type)} ${esc(e.capacity)}</h3>`, h: 10, keep: true, newPage: i > 0 },
      ...e.photos.flatMap((st, si): Block[] => [
        { html: `<div class="stg">${esc(st.stage)}</div>`, h: 9, keep: true },
        ...photoBlocks(st.images, `e${i}-${si}`),
      ]),
    ])));
  }

  let tail = '';
  if (has('hallazgos') && m.findings.length) {
    tail += `<h2>${++n}. HALLAZGOS Y DEFICIENCIAS</h2>
      <table>
        <tr><th>N.º</th><th>Equipo</th><th>Hallazgo</th><th>Causa probable</th><th>Acción realizada</th><th>Recomendación</th><th>Prioridad</th></tr>
        ${m.findings.map((f) => `<tr><td>${f.n}</td><td>${esc(f.code)}</td><td>${esc(f.finding)}</td><td>${esc(f.cause)}</td><td>${esc(f.action)}</td><td>${esc(f.recommendation)}</td><td>${esc(f.priority)}</td></tr>`).join('')}
      </table>`;
  }
  if (has('conclusiones') && (m.conclusions.length || m.recommendations.length)) {
    tail += `<h2>${++n}. ${[m.conclusions.length && 'CONCLUSIONES', m.recommendations.length && 'RECOMENDACIONES'].filter(Boolean).join(' Y ')}</h2>
      ${m.conclusions.length ? `<h3>Conclusiones</h3>${m.conclusions.map((c) => `<p>${esc(c)}</p>`).join('')}` : ''}
      ${m.recommendations.length ? `<h3>Recomendaciones</h3>${m.recommendations.map((c) => `<p>${esc(c)}</p>`).join('')}` : ''}`;
  }
  if (tail) pages.push(page(m, tail));

  return doc(m, pages);
}

export function pageCount(m: ReportModel) {
  return (renderReportHtml(m).match(/class="page"/g) ?? []).length;
}
