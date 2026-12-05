import { z } from 'zod';
import {
  FEEDBACK_RESULTADOS,
  LOTE_TIPOS,
  NIVELES_EXPERIENCIA,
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

export const productoCreateSchema = z.object({
  nombre: z.string().min(1).max(200),
  descripcion: z.string().max(2000).optional(),
  categoria_id: uuidSchema.optional(),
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
});
export type SkuCreateInput = z.infer<typeof skuCreateSchema>;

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
