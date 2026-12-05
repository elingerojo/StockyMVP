/**
 * Closed lists and shared constants.
 *
 * Una lista cerrada vive aqui y la base solo valida la forma. Los umbrales de
 * decision NO viven aqui: estan en backend/src/decision/parameters.ts (version 4).
 */

export const DECISIONES = ['PRODUCTOS', 'CATEGORIAS', 'ALTA_MANUAL'] as const;
export type Decision = (typeof DECISIONES)[number];

export const SALIDAS = ['E0_V', 'E0_M', 'E1', 'CATEGORIAS', 'ALTA_MANUAL'] as const;
export type Salida = (typeof SALIDAS)[number];

export const MOTIVOS = [
  'cold_start',
  'sin_evidencia',
  'coincidencia_variante',
  'color_incompatible',
  'coincidencia_modelo',
  'zona_gris',
  'candidatos_debiles',
  'empate_visual',
  'nivel_categoria',
] as const;
export type Motivo = (typeof MOTIVOS)[number];

export const CANDIDATO_NIVELES = ['SKU', 'PRODUCTO', 'CATEGORIA'] as const;
export type CandidatoNivel = (typeof CANDIDATO_NIVELES)[number];

export const FEEDBACK_RESULTADOS = [
  'correcto',
  'incorrecto',
  'alta_nueva',
  'derivado',
] as const;
export type FeedbackResultado = (typeof FEEDBACK_RESULTADOS)[number];

export const ESTADO_CATALOGO = ['BORRADOR', 'ACTIVO', 'ARCHIVADO'] as const;
export type EstadoCatalogo = (typeof ESTADO_CATALOGO)[number];

export const ESTADO_CICLO_VIDA = ['activo', 'agotado', 'purgado'] as const;
export type EstadoCicloVida = (typeof ESTADO_CICLO_VIDA)[number];

export const NIVELES_EXPERIENCIA = ['principiante', 'intermedio', 'avanzado'] as const;
export type NivelExperiencia = (typeof NIVELES_EXPERIENCIA)[number];

export const LOTE_TIPOS = ['capturas', 'efectos'] as const;
export type LoteTipo = (typeof LOTE_TIPOS)[number];

/** D13: interacciones que admiten lote. */
export const OPERACIONES_LOTE = [
  'movimiento',
  'alta_rapida',
  'promover',
  'archivar',
  'feedback',
] as const;
export type OperacionLote = (typeof OPERACIONES_LOTE)[number];

/** D30: codigos de item de lote y su reintento. Terminal nunca se reintenta. */
export const LOTE_ITEM_ERROR_CODES = {
  SKU_NO_ACTIVO: false,
  STOCK_INSUFICIENTE: false,
  FALTANTES_PENDIENTES: false,
  REFERENCIA_INEXISTENTE: false,
  IMAGEN_INVALIDA: false,
  VISION_NO_DISPONIBLE: true,
  BLOQUEO_TRANSITORIO: true,
} as const;
export type LoteItemErrorCode = keyof typeof LOTE_ITEM_ERROR_CODES;

/** Codigos al encolar (no crean filas). */
export const LOTE_ENQUEUE_CODES = {
  NIVEL_INSUFICIENTE: 403,
  OPERACION_NO_PERMITIDA: 403,
  LOTE_NO_CONFIRMADO: 422,
  LOTE_DEMASIADO_GRANDE: 422,
} as const;
export type LoteEnqueueCode = keyof typeof LOTE_ENQUEUE_CODES;

/** Default cap; the effective value comes from LOTE_MAX_ITEMS in the environment. */
export const DEFAULT_LOTE_MAX_ITEMS = 5;

/** Estados de un item de lote (00 §10). `OK` y `OMITIDO` liberan la foto. */
export const LOTE_ITEM_ESTADOS = [
  'PENDIENTE',
  'PROCESANDO',
  'OK',
  'ERROR',
  'OMITIDO',
] as const;
export type LoteItemEstado = (typeof LOTE_ITEM_ESTADOS)[number];

/** Estados de un lote (00 §10). El worker cierra en COMPLETADO/PARCIAL/FALLIDO. */
export const LOTE_ESTADOS = [
  'PENDIENTE',
  'PROCESANDO',
  'COMPLETADO',
  'PARCIAL',
  'FALLIDO',
  'CANCELADO',
] as const;
export type LoteEstado = (typeof LOTE_ESTADOS)[number];

/** `credencial` es procedencia al encolar, no autorizacion (00 §8). */
export const LOTE_CREDENCIALES = ['dispositivo', 'elevada'] as const;
export type LoteCredencial = (typeof LOTE_CREDENCIALES)[number];

/** Forma que la base exige para `lote_items.error_code`. */
export const LOTE_ERROR_CODE_PATTERN = /^[A-Z][A-Z_]*$/;

/** Solo los codigos marcados como reintentables vuelven a la cola (D30). */
export function loteItemReintenta(code: string): boolean {
  return (
    Object.prototype.hasOwnProperty.call(LOTE_ITEM_ERROR_CODES, code) &&
    LOTE_ITEM_ERROR_CODES[code as LoteItemErrorCode] === true
  );
}

/** Pertenencia a la lista cerrada de `shared` (D30). */
export function esLoteItemErrorCode(code: string): code is LoteItemErrorCode {
  return Object.prototype.hasOwnProperty.call(LOTE_ITEM_ERROR_CODES, code);
}

/** Codigos de item que un reintento manual puede volver a encolar. */
export const LOTE_ITEM_ERROR_CODES_REINTENTABLES = Object.keys(LOTE_ITEM_ERROR_CODES).filter(
  (code) => LOTE_ITEM_ERROR_CODES[code as LoteItemErrorCode],
) as LoteItemErrorCode[];

/** D21: version of the rule that translates motivo into salida. */
export const PRESENTACION_VERSION = 1;

/** I4b: a SKU ACTIVO requires at least two images. */
export const MIN_FOTOS_SKU = 2;

/** Completeness keys reported in `faltantes`. */
export const FALTANTES_KEYS = [
  'fotos',
  'codigo',
  'precio',
  'color_hex',
  'color_lab',
  'unidad',
  'categoria',
] as const;
export type FaltanteKey = (typeof FALTANTES_KEYS)[number];

/** Stable error codes for the API envelope. */
export const API_ERROR_CODES = {
  NO_AUTENTICADO: 401,
  DEMASIADAS_PETICIONES: 429,
  CREDENCIAL_INVALIDA: 401,
  INVITACION_INVALIDA: 401,
  INVITACION_CONSUMIDA: 401,
  ELEVACION_REQUERIDA: 403,
  NIVEL_INSUFICIENTE: 403,
  OPERACION_NO_PERMITIDA: 403,
  ORIGEN_NO_PERMITIDO: 403,
  REFERENCIA_INEXISTENTE: 404,
  NO_ENCONTRADO: 404,
  CONFLICTO: 409,
  PRODUCTO_ARCHIVADO: 409,
  SKU_NO_ACTIVO: 409,
  STOCK_INSUFICIENTE: 409,
  BLOQUEO_TRANSITORIO: 409,
  IDENTITY_IMMUTABLE: 422,
  FALTANTES_PENDIENTES: 422,
  IMAGEN_INVALIDA: 422,
  LOTE_NO_CONFIRMADO: 422,
  LOTE_DEMASIADO_GRANDE: 422,
  VALIDACION: 422,
  VISION_NO_DISPONIBLE: 503,
} as const;
export type ApiErrorCode = keyof typeof API_ERROR_CODES;
