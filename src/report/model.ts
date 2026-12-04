import type { ServiceBundle } from '../lib/services';
import { downloadBytes, equipmentLabel, splitLines, usesEquipment } from '../lib/services';
import { equipmentSummary, conclusionsFrom, recommendationsFrom } from '../lib/texts';
import { fmtDate } from '../lib/format';
import { STAGES, type Photo, type ReportTemplate, type Site } from '../lib/types';
import { renderAnnotated, type Annotation } from '../lib/annotations';

/** caption = comentario del usuario (vacío si no escribió nada); scale = tamaño elegido en la vista previa (1 = automático) */
export interface ReportImage { id: string; bytes: Uint8Array; dataUrl: string; width: number; height: number; caption: string; scale: number }

export const MIN_SCALE = 0.3;
export const MAX_SCALE = 2.5;
export const clampScale = (s: number) => Math.round(Math.min(MAX_SCALE, Math.max(MIN_SCALE, s)) * 100) / 100;

export interface ReportModel {
  /** false: servicio sin equipos (trabajos realizados + fotos por sección + observaciones) */
  withEquipment: boolean;
  template: { code: string; name: string; version: string; issueDate: string };
  coverTitle: string;
  serviceType: string;
  serviceCode: string;
  clientName: string;
  site: Site | undefined;
  executionDate: string;
  workOrder: string;
  leadTech: string;
  supportTechs: string;
  description: string;
  prevDetails: string[];
  equipmentSummary: string;
  equipment: {
    n: number; code: string; type: string; capacity: string; brandModel: string; serial: string; status: string; observation: string;
    checklist: { n: number; category: string; activity: string; result: string; value: string }[];
    /** Solo las etapas con fotos, en su orden (se reparten por hoja con `photoRows`) */
    photos: { stage: string; images: ReportImage[] }[];
    /** Fotos registradas del equipo (0: no sale en el registro fotográfico) */
    photoCount: number;
  }[];
  findings: { n: number; code: string; finding: string; cause: string; action: string; recommendation: string; priority: string }[];
  workItems: string[];
  /** Secciones del registro fotográfico, con sus fotos en orden (se reparten por hoja con `photoRows`) */
  photoGroups: { title: string; description: string; images: ReportImage[] }[];
  conclusions: string[];
  observations: string[];
  recommendations: string[];
  sections: string[];
  /** Fotos que no se pudieron descargar (saldrían como recuadro vacío en el informe) */
  failedPhotos: number;
  baseName: string;
}

/** Medidas del registro fotográfico, en mm. Alto útil de la hoja A4 ≈ 250 mm (sin encabezado ni márgenes):
 *  dos filas de fotos de 100 mm caben en una hoja junto con el título de la sección y unas líneas de descripción. */
export const PHOTO = { width: 178, gap: 4, height: 100 } as const;

/** Fila del registro fotográfico. `wide`: la foto usa todo el ancho (media hoja); si no, va en una cuadrícula de 2 columnas. */
export interface PhotoRow { images: ReportImage[]; wide: boolean }

/** Reparte las fotos como pide el cliente: de 4 en 4 en cuadrícula 2 × 2 (4 por hoja); lo que sobra:
 *  3 → 2 arriba y 1 abajo centrada (mismo tamaño de cuadrícula), 2 → una debajo de otra a media hoja, 1 → media hoja.
 *  Las fotos conservan el orden elegido. */
export function photoRows(list: ReportImage[]): PhotoRow[] {
  const rows: PhotoRow[] = [];
  const full = list.length - (list.length % 4);
  for (let i = 0; i < full; i += 2) rows.push({ images: list.slice(i, i + 2), wide: false });
  const rest = list.slice(full);
  if (rest.length === 3) rows.push({ images: rest.slice(0, 2), wide: false }, { images: rest.slice(2), wide: false });
  else rest.forEach((im) => rows.push({ images: [im], wide: true }));
  return rows;
}

/** Tamaño de cada foto de la fila (en las unidades de `width`/`gap`/`height`) y el ancho de su celda.
 *  Cada foto se encaja sin recortar en su caja (media columna o todo el ancho × `height`) y se le aplica su escala;
 *  si la fila ya no entra en el ancho, se reduce entera. La celda es al menos de media columna, para que las
 *  fotos de la cuadrícula queden alineadas. */
export function rowLayout(row: PhotoRow, width: number, gap: number, height: number) {
  const col = row.wide ? width : (width - gap) / 2;
  const sizes = row.images.map((im) => fitImage(im, col, height, Infinity));
  const free = width - gap * (row.images.length - 1);
  const total = sizes.reduce((a, b) => a + b.w, 0);
  const k = total > free ? free / total : 1;
  const fitted = sizes.map((x) => ({ w: x.w * k, h: x.h * k }));
  const cells = fitted.map((x) => Math.max(x.w, col));
  const fits = cells.reduce((a, c) => a + c, 0) + gap * (cells.length - 1) <= width + 0.01;
  return fitted.map((x, i) => ({ ...x, cell: fits ? cells[i] : x.w }));
}

/** Foto ajustada a la caja (boxW × boxH) conservando la proporción, por su escala y sin pasar de maxW de ancho */
export function fitImage(im: ReportImage, boxW: number, boxH: number, maxW = boxW) {
  let f = Math.min(boxW / im.width, boxH / im.height) * im.scale;
  if (im.width * f > maxW) f = maxW / im.width;
  return { w: im.width * f, h: im.height * f };
}

/** Copia del modelo con otras escalas (las que se acaban de cambiar en la vista previa, sin volver a descargar fotos) */
export function withScales(m: ReportModel, scales: Record<string, number>): ReportModel {
  if (!Object.keys(scales).length) return m;
  const sc = (im: ReportImage): ReportImage => (scales[im.id] !== undefined ? { ...im, scale: scales[im.id] } : im);
  return {
    ...m,
    equipment: m.equipment.map((e) => ({ ...e, photos: e.photos.map((st) => ({ ...st, images: st.images.map(sc) })) })),
    photoGroups: m.photoGroups.map((g) => ({ ...g, images: g.images.map(sc) })),
  };
}

/** Copia del modelo con dos fotos intercambiadas (arrastrando en la vista previa, sin volver a descargar fotos).
 *  Solo se intercambian dentro de la misma sección o etapa del mismo equipo. */
export function withSwap(m: ReportModel, a: string, b: string): ReportModel {
  const all = [...m.photoGroups.flatMap((g) => g.images), ...m.equipment.flatMap((e) => e.photos.flatMap((st) => st.images))];
  const A = all.find((x) => x?.id === a);
  const B = all.find((x) => x?.id === b);
  if (!A || !B) return m;
  const sw = (im: ReportImage): ReportImage => (im.id === a ? B : im.id === b ? A : im);
  return {
    ...m,
    equipment: m.equipment.map((e) => ({ ...e, photos: e.photos.map((st) => ({ ...st, images: st.images.map(sw) })) })),
    photoGroups: m.photoGroups.map((g) => ({ ...g, images: g.images.map(sw) })),
  };
}

type Loaded = Omit<ReportImage, 'caption' | 'id' | 'scale'>;
// Las fotos ya descargadas se reutilizan: cambiar la fecha o la plantilla, o recargar tras generar, vuelve a armar el modelo
const imageCache = new Map<string, Promise<Loaded>>();
// Pocas descargas a la vez: un servicio con 100 fotos no las pide (ni decodifica) todas juntas
let active = 0;
const queue: (() => void)[] = [];
async function limited<T>(fn: () => Promise<T>): Promise<T> {
  if (active >= 6) await new Promise<void>((res) => queue.push(res));
  active++;
  try {
    return await fn();
  } finally {
    active--;
    queue.shift()?.();
  }
}

async function fetchImage(path: string): Promise<Loaded> {
  const bytes = await downloadBytes('photos', path);
  const blob = new Blob([bytes as BlobPart], { type: 'image/jpeg' });
  const bmp = await createImageBitmap(blob);
  const { width, height } = bmp;
  bmp.close();
  const dataUrl = await new Promise<string>((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(r.result as string);
    r.onerror = () => rej(r.error);
    r.readAsDataURL(blob);
  });
  return { bytes, dataUrl, width, height };
}

/** Dibuja las figuras sobre una copia de la foto: la original no cambia */
async function withAnnotations(img: Loaded, annotations: Annotation[]): Promise<Loaded> {
  const bmp = await createImageBitmap(new Blob([img.bytes as BlobPart], { type: 'image/jpeg' }));
  const canvas = renderAnnotated(bmp, annotations, Infinity, 1200);
  bmp.close();
  const blob = await new Promise<Blob>((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error('toBlob'))), 'image/jpeg', 0.9));
  const dataUrl = await new Promise<string>((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(r.result as string);
    r.onerror = () => rej(r.error);
    r.readAsDataURL(blob);
  });
  return { bytes: new Uint8Array(await blob.arrayBuffer()), dataUrl, width: canvas.width, height: canvas.height };
}

async function loadImage(p: Photo): Promise<ReportImage | null> {
  const path = p.storage_path;
  const annotations = p.annotations ?? [];
  let hit = imageCache.get(path);
  if (!hit) {
    hit = limited(() => fetchImage(path));
    imageCache.set(path, hit);
    // Tope de memoria (~150 fotos ≈ 100 MB): se descartan las más antiguas, de otros servicios
    while (imageCache.size > 150) imageCache.delete(imageCache.keys().next().value!);
    // Un fallo (p. ej. sin señal) no queda guardado: el próximo intento vuelve a descargar
    hit.catch(() => imageCache.delete(path));
  }
  try {
    const img = await hit;
    return {
      ...(annotations.length ? await withAnnotations(img, annotations) : img),
      id: p.id, caption: p.caption?.trim() ?? '', scale: Number(p.scale ?? 1) || 1,
    };
  } catch {
    return null;
  }
}

const RESULT: Record<string, string> = { C: 'Conforme', NC: 'No conforme', NA: 'N.A.' };

export async function buildReportModel(
  b: ServiceBundle,
  tpl: ReportTemplate,
  issueDate: string,
  names: {
    clientName: (id?: string | null) => string; typeName: (id?: string | null) => string;
    userName: (id?: string | null) => string; hasEquipment: (specialty: string) => boolean; site?: Site;
  },
  onProgress?: (done: number, total: number) => void,
): Promise<ReportModel> {
  const s = b.service;
  const codeOf = (id: string) => b.equipment.find((e) => e.id === id)?.code ?? '—';
  let done = 0;
  let failedPhotos = 0;
  const total = b.photos.length;
  const withEquipment = usesEquipment(b, names.hasEquipment);
  const image = async (p: Photo) => {
    const img = await loadImage(p);
    if (!img) failedPhotos++;
    onProgress?.(++done, total);
    return img;
  };
  /** Descarga las fotos (sin las que fallen: se avisa con failedPhotos) */
  const images = async (list: Photo[]) => (await Promise.all(list.map(image))).filter((x): x is ReportImage => !!x);

  const equipment = await Promise.all(
    b.equipment.map(async (e, i) => {
      const items = e.checklist_template_id ? b.items[e.checklist_template_id] ?? [] : [];
      const res = b.results.filter((r) => r.service_equipment_id === e.id);
      const photoCount = b.photos.filter((x) => x.service_equipment_id === e.id).length;
      const photos = await Promise.all(
        STAGES.map(async (st) => {
          const list = b.photos.filter((x) => x.service_equipment_id === e.id && x.stage === st.id).sort((x, y) => x.position - y.position);
          return { stage: st.label.toUpperCase(), images: await images(list) };
        }),
      ).then((xs) => xs.filter((st) => st.images.length));
      return {
        photoCount,
        // Por orden y no por la posición guardada: al quitar equipos quedan huecos (1, 2, 4…)
        n: i + 1,
        code: e.code ?? '—',
        type: names.typeName(e.equipment_type_id).toUpperCase(),
        capacity: equipmentLabel(e).toUpperCase(),
        brandModel: [e.brand, e.model].filter(Boolean).join(' / ').toUpperCase(),
        serial: e.serial || '—',
        status: e.final_status,
        observation: e.observation || (e.final_status === 'Conforme' ? 'Sin observaciones' : '—'),
        checklist: items.map((i, n) => {
          const r = res.find((x) => x.template_item_id === i.id);
          return { n: n + 1, category: i.category, activity: i.activity, result: r?.result ? RESULT[r.result] : '—', value: r?.value ?? '' };
        }),
        photos,
      };
    }),
  );

  const photoGroups = await Promise.all(
    [...b.photoGroups].sort((x, y) => x.position - y.position).map(async (g) => {
      const list = b.photos.filter((p) => p.group_id === g.id).sort((x, y) => x.position - y.position);
      return { title: g.title.toUpperCase(), description: g.description ?? '', images: await images(list) };
    }),
  );

  // Con equipos los textos se generan desde los hallazgos (salvo que se hayan editado) y van numerados
  const numbered = (xs: string[]) => xs.map((x, i) => `${i + 1}. ${x}`);
  let conclusions = splitLines(s.conclusions);
  let recommendations = splitLines(s.recommendations);
  if (withEquipment) {
    if (!s.conclusions) conclusions = splitLines(conclusionsFrom(b.findings, codeOf));
    if (!s.recommendations) recommendations = splitLines(recommendationsFrom(b.findings, codeOf));
    // Sin listar los códigos (al cliente no le gusta la ristra de MSCUS-01, MSCUS-02…)
    const sinHallazgo = b.equipment.filter((e) => !b.findings.some((f) => f.service_equipment_id === e.id)).length;
    if (sinHallazgo === b.equipment.length && sinHallazgo) {
      conclusions.push(sinHallazgo === 1 ? 'El equipo se encuentra conforme, sin observaciones.' : 'Todos los equipos se encuentran conformes, sin observaciones.');
    } else if (sinHallazgo) {
      conclusions.push(sinHallazgo === 1 ? 'El equipo restante se encuentra conforme, sin observaciones.' : 'Los demás equipos se encuentran conformes, sin observaciones.');
    }
    conclusions = numbered(conclusions);
    recommendations = numbered(recommendations);
  }

  const site = names.site;
  const shortType = s.service_type.toUpperCase();
  const dateTag = fmtDate(s.execution_date).replaceAll('/', '-');
  // El nombre del archivo es el título de la portada (sin caracteres que Windows no admite)
  const title = (s.cover_title ?? '').replaceAll(' · ', ' - ').replace(/\s+/g, ' ').trim()
    || `INFORME ${shortType} - ${(site?.name ?? '').toUpperCase()} - ${dateTag}`;

  return {
    withEquipment,
    template: {
      code: tpl.code, name: tpl.name, version: String(tpl.version).padStart(2, '0'),
      issueDate: fmtDate(issueDate).replace(/\//g, '.').replace(/\.(\d{2})(\d{2})$/, '.$2'),
    },
    coverTitle: s.cover_title ?? '',
    serviceType: s.service_type,
    serviceCode: s.code,
    clientName: names.clientName(s.client_id),
    site,
    executionDate: fmtDate(s.execution_date),
    workOrder: s.work_order ?? '—',
    leadTech: names.userName(s.lead_tech_id),
    supportTechs: s.support_tech_ids.map((id) => names.userName(id)).join(', ') || '—',
    description: s.description ?? '',
    prevDetails: s.prev_details ?? [],
    equipmentSummary: equipmentSummary(s.service_type, b.equipment, names.typeName),
    equipment,
    findings: b.findings.map((f, i) => ({
      n: i + 1, code: codeOf(f.service_equipment_id), finding: f.finding, cause: f.probable_cause ?? '',
      action: f.action_taken ?? '', recommendation: f.recommendation ?? '', priority: f.priority,
    })),
    workItems: s.work_items ?? [],
    photoGroups,
    conclusions,
    observations: splitLines(s.observations),
    recommendations,
    sections: tpl.sections,
    failedPhotos,
    baseName: title.replace(/[\\/:*?"<>|]/g, '').replace(/[. ]+$/, '').slice(0, 180),
  };
}
