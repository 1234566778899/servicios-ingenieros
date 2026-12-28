import type { Annotation } from './annotations';

export type Stage = 'antes' | 'durante' | 'despues';
export type ServiceStatus = 'En registro' | 'Fotos pendientes' | 'Informe generado';
export type Priority = 'Alta' | 'Media' | 'Baja';

export interface Profile {
  id: string;
  full_name: string;
  dni: string | null;
  /** Correo real: solo para restablecer la contraseña (el ingreso es con DNI) */
  email: string | null;
  cargo: string | null;
  role_id: string;
  active: boolean;
  deactivated_reason: string | null;
  last_seen_at: string | null;
  must_change_password: boolean;
}

/** Cliente = marca (UPN, BBVA…); la razón social y el RUC son de quien contrata el servicio. */
export interface Client { id: string; name: string; business_name: string | null; ruc: string | null; address: string | null; active: boolean }
export interface Site {
  id: string; client_id: string; name: string; short_name: string | null;
  address: string | null; equipment_prefix: string | null; contact_name: string | null;
  code: string | null; district: string | null; province: string | null; active: boolean;
}
export interface EquipmentType { id: string; name: string; default_unit: string | null }
/** Opción de catálogo simple: tipos de servicio y especialidades */
export interface CatalogOption { id: string; name: string; active: boolean; position: number; has_equipment?: boolean }

/** Equipo del inventario de una sede; al agregarlo a un servicio se copia en service_equipment. */
export interface SiteEquipment {
  id: string; site_id: string; code: string; equipment_type_id: string | null; system: string | null;
  capacity: string | null; unit: string | null; brand: string | null; model: string | null; serial: string | null;
  location: string | null; active: boolean; position: number; updated_at: string;
}

export interface Service {
  id: string; code: string; work_order: string | null; service_type: string;
  client_id: string; site_id: string; specialty: string; execution_date: string;
  lead_tech_id: string | null; support_tech_ids: string[]; site_contact: string | null;
  cover_title: string | null; description: string | null; prev_details: string[]; work_items: string[];
  report_template_id: string | null; status: ServiceStatus;
  conclusions: string | null; observations: string | null; recommendations: string | null; version: number;
  /** Cotización aprobada de la que nació el servicio */
  quote_id: string | null;
  created_by: string | null; updated_by: string | null; created_at: string; updated_at: string;
}

export interface ServiceEquipment {
  id: string; service_id: string; site_equipment_id: string | null; checklist_template_id: string | null; position: number;
  final_status: 'Pendiente' | 'Conforme' | 'No conforme'; observation: string | null;
  code: string | null; equipment_type_id: string | null; capacity: string | null; unit: string | null;
  brand: string | null; model: string | null; serial: string | null;
}

export interface TemplateItem {
  id: string; template_id: string; position: number; category: string; activity: string;
  response_type: 'cn' | 'cn_value'; value_unit: string | null; required: boolean;
}
export interface ChecklistTemplate {
  id: string; equipment_type_id: string; version: number; is_current: boolean; created_at: string;
}
export interface ChecklistResult {
  id?: string; service_equipment_id: string; template_item_id: string;
  result: 'C' | 'NC' | 'NA' | null; value: string | null;
}
/** Foto de un equipo (con etapa) o de una sección del servicio (servicios sin equipos). */
export interface Photo {
  id: string; service_id: string; service_equipment_id: string | null; group_id: string | null;
  stage: Stage | null; position: number; storage_path: string;
  /** Comentario que aparece debajo de la foto en el informe */
  caption: string | null;
  annotations: Annotation[];
  /** Tamaño en el informe respecto del automático (1 = 100 %) */
  scale: number;
}
export interface PhotoGroup { id: string; service_id: string; position: number; title: string; description: string | null }

export type ConceptKind = 'detalle' | 'trabajo' | 'foto' | 'conclusion' | 'observacion' | 'recomendacion';
export interface Concept {
  id: string; kind: ConceptKind; specialty: string; text: string; uses: number; last_used_at: string | null; created_by: string | null;
}
export interface Finding {
  id: string; service_id: string; service_equipment_id: string; template_item_id: string | null;
  catalog_id: string | null; finding: string; probable_cause: string | null; action_taken: string | null;
  recommendation: string | null; priority: Priority; photo_id: string | null; position: number;
}
export interface CatalogFinding {
  id: string; code: string; finding: string; category: string | null; equipment_type_id: string | null;
  probable_cause: string | null; suggested_action: string | null; recommendation: string | null; priority: Priority;
}
export interface ReportTemplate {
  id: string; code: string; name: string; service_type: string | null; version: number;
  issued_at: string | null; status: 'Activa' | 'Borrador' | 'Inactiva'; sections: string[]; notes: string | null;
}
export interface Report {
  id: string; number: string; service_id: string; template_id: string | null; version: number;
  issue_date: string; docx_path: string | null; pdf_path: string | null; docx_size: number | null;
  pdf_size: number | null; file_base_name: string | null; generated_by: string | null; generated_at: string;
}

export type QuoteStatus = 'Borrador' | 'Enviada' | 'Aprobada' | 'Rechazada' | 'Anulada';
export interface Quote {
  id: string; series: string; number: number; code: string; revision: number; status: QuoteStatus; status_note: string | null;
  issue_date: string; valid_until: string | null; client_id: string; site_id: string | null;
  /** Copia de los datos fiscales al cotizar */
  client_name: string; client_ruc: string | null; client_address: string | null; contact_name: string | null;
  subject: string; service_type: string | null; specialty: string | null;
  currency: 'PEN' | 'USD'; exchange_rate: number | null; igv_rate: number;
  payment_terms: string | null; delivery_time: string | null; warranty: string | null; notes: string | null; internal_notes: string | null;
  client_order: string | null;
  subtotal: number; igv: number; total: number; cost_total: number; commission_total: number; profit: number;
  sent_at: string | null; decided_at: string | null; version: number;
  created_by: string | null; updated_by: string | null; created_at: string; updated_at: string;
}
/** Precios y costos sin IGV, en la moneda de la cotización */
export interface QuoteItem {
  id: string; quote_id?: string; position?: number; description: string; supplier_id: string | null; unit: string;
  quantity: number; unit_price: number; unit_cost: number; commission: number;
}
export interface Supplier { id: string; name: string; ruc: string | null; contact_name: string | null; phone: string | null; email: string | null; active: boolean }
export interface QuoteSettings {
  company_name: string; company_ruc: string | null; company_address: string | null; company_phone: string | null; company_email: string | null;
  bank_accounts: string | null; payment_terms: string | null; delivery_time: string | null; warranty: string | null; notes: string | null; valid_days: number;
}

export type InvoiceType = 'Factura' | 'Boleta' | 'Nota de crédito';
export type InvoiceStatus = 'Borrador' | 'Emitida' | 'Anulada';
export interface Invoice {
  id: string; doc_type: InvoiceType; series: string | null; number: number | null; code: string | null; status: InvoiceStatus; status_note: string | null;
  issue_date: string; due_date: string; client_id: string; ref_invoice_id: string | null; note_reason: string | null;
  client_name: string; client_doc: string | null; client_address: string | null; client_email: string | null; client_order: string | null;
  currency: 'PEN' | 'USD'; exchange_rate: number | null; igv_rate: number; payment_condition: 'Contado' | 'Crédito';
  detraction_rate: number; detraction_code: string | null; notes: string | null; internal_notes: string | null;
  subtotal: number; igv: number; total: number; paid: number; credited: number; balance: number;
  provider: string; sunat_status: 'Enviando' | 'Pendiente' | 'Aceptada' | 'Rechazada' | 'De baja' | null; sunat_message: string | null;
  pdf_url: string | null; xml_url: string | null; cdr_url: string | null; pdf_path: string | null; xml_path: string | null;
  version: number; created_by: string | null; created_at: string; updated_at: string;
}
/** quote_id: cotización que factura la línea; un comprobante puede cubrir varias */
export interface InvoiceItem { id: string; quote_id: string | null; quote_item_id: string | null; description: string; unit: string; quantity: number; unit_price: number }
/** Cotización aprobada con lo que falta facturar (sin IGV), en total y por ítem */
export interface BillableQuote {
  id: string; code: string; subject: string; currency: 'PEN' | 'USD'; exchange_rate: number | null; igv_rate: number; client_order: string | null;
  client_name: string; client_doc: string | null; client_address: string | null; subtotal: number; left: number;
  items: { id: string; description: string; unit: string; unit_price: number; quantity: number }[];
}
export interface InvoicePayment { id: string; invoice_id: string; paid_on: string; amount: number; method: string; reference: string | null; created_by: string | null }
/** provider 'manual': el comprobante se emite fuera de la app y aquí se registra su número */
export interface BillingSettings { provider: 'manual' | 'nubefact'; invoice_series: string; receipt_series: string; credit_series: string; credit_days: number }

export const STAGES: { id: Stage; label: string }[] = [
  { id: 'antes', label: 'Antes' },
  { id: 'durante', label: 'Durante' },
  { id: 'despues', label: 'Después' },
];
