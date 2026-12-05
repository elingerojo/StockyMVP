import { z } from 'zod';
import {
  DECISIONES,
  ESTADO_CATALOGO,
  ESTADO_CICLO_VIDA,
  FEEDBACK_RESULTADOS,
  LOTE_TIPOS,
  NIVELES_EXPERIENCIA,
  SALIDAS,
} from './constants';

export const uuidSchema = z.string().uuid();
export const hexColorSchema = z
  .string()
  .regex(/^#[0-9a-fA-F]{6}$/, 'color_hex debe ser #RRGGBB');

export const enrolarSchema = z.object({
  token: z.string().min(1),
  etiqueta: z.string().min(1).max(80),
});
export type EnrolarInput = z.infer<typeof enrolarSchema>;

export const elevarSchema = z.object({ pin: z.string().min(1) });
export type ElevarInput = z.infer<typeof elevarSchema>;

export const invitacionSchema = z.object({ etiqueta: z.string().min(1).max(80) });
export type InvitacionInput = z.infer<typeof invitacionSchema>;

export const presetSchema = z.object({ nivel: z.enum(NIVELES_EXPERIENCIA) });
export type PresetInput = z.infer<typeof presetSchema>;

export const feedbackSchema = z.object({
  resultado: z.enum(FEEDBACK_RESULTADOS),
  nota: z.string().max(2000).optional(),
  sku_id: uuidSchema.optional(),
});
export type FeedbackBody = z.infer<typeof feedbackSchema>;

export const drilldownSchema = z.object({ categoria_id: uuidSchema });
export type DrilldownBody = z.infer<typeof drilldownSchema>;

export const atributosSchema = z
  .record(z.union([z.string(), z.number(), z.boolean()]))
  .default({});

export const fotoIdsSchema = z.array(uuidSchema).default([]);

/** Nombre libre para dar de alta una categoría o ubicación desde el alta. */
export const nombreOperativoSchema = z.string().min(1).max(120);

/**
 * Alta de catálogo (F4). `categoria_nombre` y `ubicacion_nombres` permiten crear
 * la categoría y las ubicaciones en el mismo envío; el alta también acepta ids
 * existentes. La unidad no se crea: su catálogo es elevado.
 */
export const productoCreateSchema = z.object({
  nombre: z.string().min(1).max(200),
  descripcion: z.string().max(2000).optional(),
  categoria_id: uuidSchema.optional(),
  categoria_nombre: nombreOperativoSchema.optional(),
  ubicacion_nombres: z.array(nombreOperativoSchema).default([]),
  foto_ids: fotoIdsSchema,
  sku: z.object({
    codigo: z.string().min(1).max(80).optional(),
    atributos: atributosSchema,
    precio: z.number().nonnegative().optional(),
    costo_referencia: z.number().nonnegative().optional(),
    unidad_id: uuidSchema.optional(),
    color_hex: hexColorSchema.optional(),
    ubicacion_ids: z.array(uuidSchema).default([]),
  }),
});
export type ProductoCreateInput = z.infer<typeof productoCreateSchema>;

export const skuCreateSchema = z.object({
  producto_id: uuidSchema,
  codigo: z.string().min(1).max(80).optional(),
  atributos: atributosSchema,
  precio: z.number().nonnegative().optional(),
  costo_referencia: z.number().nonnegative().optional(),
  unidad_id: uuidSchema.optional(),
  color_hex: hexColorSchema.optional(),
  foto_ids: fotoIdsSchema,
  ubicacion_ids: z.array(uuidSchema).default([]),
  ubicacion_nombres: z.array(nombreOperativoSchema).default([]),
});
export type SkuCreateInput = z.infer<typeof skuCreateSchema>;

/** Catálogos operativos (F4): categorías y ubicaciones con sesión de dispositivo. */
export const categoriaCreateSchema = z.object({
  nombre: nombreOperativoSchema,
  parent_id: uuidSchema.optional(),
});
export type CategoriaCreateInput = z.infer<typeof categoriaCreateSchema>;

export const ubicacionCreateSchema = z.object({
  codigo: z.string().min(1).max(60),
  nombre: z.string().min(1).max(160),
  pasillo: z.string().max(60).optional(),
  estante: z.string().max(60).optional(),
  zona: z.enum(['fija', 'temporal']).default('fija'),
});
export type UbicacionCreateInput = z.infer<typeof ubicacionCreateSchema>;

/** Catálogo de unidades: configuración, su alta exige sesión elevada. */
export const unidadCreateSchema = z.object({
  codigo: z.string().min(1).max(40),
  nombre: z.string().min(1).max(80),
});
export type UnidadCreateInput = z.infer<typeof unidadCreateSchema>;

/**
 * Edición ligera de un SKU (F4/F5). `foto_ids` solo se acepta en BORRADOR.
 * El handler rechaza `codigo`, `producto_id` y vectores con
 * `422 IDENTITY_IMMUTABLE`; aquí se aceptan para poder diagnosticarlos.
 */
export const skuPatchSchema = z
  .object({
    precio: z.number().nonnegative().optional(),
    costo_referencia: z.number().nonnegative().optional(),
    atributos: atributosSchema.optional(),
    unidad_id: uuidSchema.optional(),
    color_hex: hexColorSchema.optional(),
    foto_ids: z.array(uuidSchema).optional(),
  })
  .passthrough();
export type SkuPatchInput = z.infer<typeof skuPatchSchema>;

/**
 * Edición del modelo (F5): solo nombre, descripción y categoría. `categoria_id`
 * admite `null` para volver a la categoría por-definir.
 */
export const productoPatchSchema = z
  .object({
    nombre: z.string().min(1).max(200).optional(),
    descripcion: z.string().max(2000).nullable().optional(),
    categoria_id: uuidSchema.nullable().optional(),
  })
  .passthrough();
export type ProductoPatchInput = z.infer<typeof productoPatchSchema>;

/**
 * Merge (F5): `:id` es el padre que sobrevive; `fusionar_ids` son los padres
 * que se absorben. Sus SKU y referencias de nivel modelo se reasignan.
 */
export const productoMergeSchema = z.object({
  fusionar_ids: z.array(uuidSchema).min(1).max(50),
});
export type ProductoMergeInput = z.infer<typeof productoMergeSchema>;

/**
 * Consulta de `GET /capturas` (F7): la lectura global exige elevación. Con
 * `pendientes=1` devuelve la cola de triage enriquecida; los filtros de
 * decisión, salida y motivo sirven a la pantalla de auditoría.
 */
export const capturasListQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(50),
  decision: z.enum(DECISIONES).optional(),
  salida: z.enum(SALIDAS).optional(),
  motivo: z.string().max(60).optional(),
  pendientes: z.enum(['0', '1']).optional(),
});
export type CapturasListQuery = z.infer<typeof capturasListQuerySchema>;

/**
 * `PUT /experience` (F8): solo administración escribe el nivel persistente. El
 * preset de sesión usa `presetSchema` y no deja rastro en el historial.
 */
export const experiencePutSchema = z.object({
  nivel: z.enum(NIVELES_EXPERIENCIA),
  nota: z.string().max(2000).optional(),
});
export type ExperiencePutInput = z.infer<typeof experiencePutSchema>;

/** `POST /experience/activity`: contadores acumulados que disparan P1. */
export const actividadSchema = z.object({
  altas: z.number().int().min(0).max(1000).default(0),
  capturas: z.number().int().min(0).max(1000).default(0),
  consultas: z.number().int().min(0).max(1000).default(0),
  correcciones: z.number().int().min(0).max(1000).default(0),
});
export type ActividadBody = z.infer<typeof actividadSchema>;

/** `POST /autoguardados`: el formulario de alta en curso (F8). */
export const autoguardadoCreateSchema = z.object({
  payload: z.record(z.unknown()).default({}),
  foto_ids: z.array(uuidSchema).default([]),
});
export type AutoguardadoCreateInput = z.infer<typeof autoguardadoCreateSchema>;

export const autoguardadoPatchSchema = z.object({
  payload: z.record(z.unknown()).optional(),
  foto_ids: z.array(uuidSchema).optional(),
  estado: z.enum(['abierto', 'aplicado', 'descartado']).optional(),
});
export type AutoguardadoPatchInput = z.infer<typeof autoguardadoPatchSchema>;

/** `POST /maintenance/purge` (F7): el modo informe no actúa. */
export const purgaSchema = z.object({
  modo: z.enum(['informe', 'aplicar']).default('aplicar'),
  incluir_huerfanos: z.boolean().default(false),
  limite_tmp: z.coerce.number().int().min(1).max(1000).default(200),
});
export type PurgaInput = z.infer<typeof purgaSchema>;

/** Consulta paginada de `GET /skus` (F5). */
export const skuListQuerySchema = z.object({
  q: z.string().max(120).optional(),
  categoria_id: uuidSchema.optional(),
  producto_id: uuidSchema.optional(),
  estado_catalogo: z.enum(ESTADO_CATALOGO).optional(),
  estado_ciclo_vida: z.enum(ESTADO_CICLO_VIDA).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).default(0),
});
export type SkuListQuery = z.infer<typeof skuListQuerySchema>;

export const movimientoCreateSchema = z.object({
  sku_id: uuidSchema,
  tipo: z.enum(['entrada', 'venta', 'merma', 'devolucion', 'ajuste']),
  cantidad: z.number().int().positive(),
  unidad_id: uuidSchema.optional(),
  ubicacion_id: uuidSchema.optional(),
  foto_id: uuidSchema.optional(),
  client_movimiento_id: z.string().min(1).max(120),
  nota: z.string().max(2000).optional(),
  /** Only for `ajuste`; entrada/devolucion imply +1 and venta/merma imply -1. */
  signo: z.union([z.literal(-1), z.literal(1)]).optional(),
});
export type MovimientoCreateInput = z.infer<typeof movimientoCreateSchema>;

export const loteItemSchema = z.object({
  client_item_id: z.string().min(1).max(120),
  payload: z.record(z.unknown()),
});
export type LoteItemInput = z.infer<typeof loteItemSchema>;

/**
 * Payload de un item de lote de capturas: la foto ya subida por `POST /fotos`.
 * El lote no recibe binarios (00 §9).
 */
export const loteCapturaPayloadSchema = z
  .object({
    foto_id: uuidSchema,
    categoria_id: uuidSchema.optional(),
  })
  .passthrough();
export type LoteCapturaPayload = z.infer<typeof loteCapturaPayloadSchema>;

/**
 * Payload de un item de lote de efectos. La operacion viaja en
 * `payload.operacion` y solo se admiten las cinco de D13.
 */
export const loteEfectoMovimientoSchema = movimientoCreateSchema.extend({
  operacion: z.literal('movimiento'),
});
export const loteEfectoAltaRapidaSchema = productoCreateSchema.extend({
  operacion: z.literal('alta_rapida'),
  /** Con `producto_id` el alta rapida añade una variante al padre. */
  producto_id: uuidSchema.optional(),
});
export const loteEfectoPromoverSchema = z.object({
  operacion: z.literal('promover'),
  sku_id: uuidSchema,
});
export const loteEfectoArchivarSchema = z.object({
  operacion: z.literal('archivar'),
  sku_id: uuidSchema,
});
export const loteEfectoFeedbackSchema = z.object({
  operacion: z.literal('feedback'),
  captura_id: uuidSchema,
  resultado: z.enum(FEEDBACK_RESULTADOS),
  sku_id: uuidSchema.optional(),
  nota: z.string().max(2000).optional(),
});

export const loteEfectoPayloadSchema = z.discriminatedUnion('operacion', [
  loteEfectoMovimientoSchema,
  loteEfectoAltaRapidaSchema,
  loteEfectoPromoverSchema,
  loteEfectoArchivarSchema,
  loteEfectoFeedbackSchema,
]);
export type LoteEfectoMovimientoPayload = z.infer<typeof loteEfectoMovimientoSchema>;
export type LoteEfectoAltaRapidaPayload = z.infer<typeof loteEfectoAltaRapidaSchema>;
export type LoteEfectoPromoverPayload = z.infer<typeof loteEfectoPromoverSchema>;
export type LoteEfectoArchivarPayload = z.infer<typeof loteEfectoArchivarSchema>;
export type LoteEfectoFeedbackPayload = z.infer<typeof loteEfectoFeedbackSchema>;
export type LoteEfectoPayload = z.infer<typeof loteEfectoPayloadSchema>;

export const loteCreateSchema = z
  .object({
    tipo: z.enum(LOTE_TIPOS),
    client_lote_id: z.string().min(1).max(120),
    confirmado_en: z.string().datetime().optional(),
    lote_origen_id: uuidSchema.optional(),
    items: z.array(loteItemSchema).min(1),
  })
  .superRefine((value, ctx) => {
    if (value.tipo === 'efectos' && !value.confirmado_en) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['confirmado_en'],
        message: 'LOTE_NO_CONFIRMADO',
      });
    }
    if (value.tipo === 'capturas' && value.lote_origen_id) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['lote_origen_id'],
        message: 'un lote de capturas no tiene lote_origen_id',
      });
    }
  });
export type LoteCreateInput = z.infer<typeof loteCreateSchema>;
