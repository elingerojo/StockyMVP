import type { Pool, PoolClient } from 'pg';
import {
  computeFaltantes,
  type ArchivarProductoResponse,
  type ArchivarSkuResponse,
  type CatalogWriteResult,
  type EstadoCatalogo,
  type EstadoCicloVida,
  type FaltanteKey,
  type MergeProductosResponse,
  type ProductoDetalleResponse,
  type SkuEdicionItem,
  type SkuEstadoCambio,
  type SkuFichaResponse,
} from '@stocky/shared';
import { apiError } from '../errors';
import { labToVectorText, medoidColor } from '../catalog/medoid';
import type {
  AddSkuRepoInput,
  CatalogRepository,
  CategoriaRecord,
  CreateFotoInput,
  CreateProductoRepoInput,
  FotoRecord,
  NewSkuInput,
  PatchProductoRepoInput,
  PatchSkuRepoInput,
  ProductoDetailList,
  ProductoRecord,
  ReferenceAnalysis,
  SkuDetailRecord,
  SkuListFilters,
  SkuListResult,
  SkuListRow,
  SkuWriteResult,
  UbicacionRecord,
  UnidadRecord,
} from './types';

export function slugify(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60) || 'sin-nombre';
}

function parseVectorText(text: string | null | undefined): number[] | null {
  if (!text) return null;
  try {
    const parsed: unknown = JSON.parse(text);
    if (!Array.isArray(parsed)) return null;
    return parsed.map((value) => Number(value));
  } catch {
    return null;
  }
}

function toVectorText(values: readonly number[] | null): string | null {
  if (!values || values.length === 0) return null;
  return `[${values.join(',')}]`;
}

function toNumberOrNull(value: string | number | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

interface FotoDbRow {
  id: string;
  bucket_key: string;
  miniatura_key: string | null;
  recorte_key: string | null;
  permanente: boolean;
  mime: string;
  ancho: number | null;
  alto: number | null;
  bytes: number | null;
  hash_sha256: string | null;
  creado_en: Date;
}

const FOTO_COLUMNS =
  'id, bucket_key, miniatura_key, recorte_key, permanente, mime, ancho, alto, bytes, hash_sha256, creado_en';

function mapFoto(row: FotoDbRow): FotoRecord {
  return { ...row };
}

interface CategoriaDbRow {
  id: string;
  parent_id: string | null;
  nombre: string;
  slug: string;
  es_default: boolean;
  activo: boolean;
}

const CATEGORIA_COLUMNS = 'id, parent_id, nombre, slug, es_default, activo';

interface UnidadDbRow {
  id: string;
  codigo: string;
  nombre: string;
  activo: boolean;
}

const UNIDAD_COLUMNS = 'id, codigo, nombre, activo';

interface UbicacionDbRow {
  id: string;
  codigo: string;
  nombre: string;
  pasillo: string | null;
  estante: string | null;
  zona: 'fija' | 'temporal';
  activo: boolean;
}

const UBICACION_COLUMNS = 'id, codigo, nombre, pasillo, estante, zona, activo';

interface SkuListDbRow {
  id: string;
  producto_id: string;
  codigo: string | null;
  nombre_producto: string;
  categoria_id: string | null;
  atributos: Record<string, unknown>;
  estado_catalogo: EstadoCatalogo;
  estado_ciclo_vida: EstadoCicloVida;
  precio: string | number | null;
  color_hex: string | null;
  creado_en: Date;
}

function mapSkuListRow(row: SkuListDbRow): SkuListRow {
  return {
    id: row.id,
    producto_id: row.producto_id,
    codigo: row.codigo,
    nombre_producto: row.nombre_producto,
    categoria_id: row.categoria_id,
    atributos: row.atributos,
    estado_catalogo: row.estado_catalogo,
    estado_ciclo_vida: row.estado_ciclo_vida,
    precio: toNumberOrNull(row.precio),
    color_hex: row.color_hex,
    creado_en: row.creado_en.toISOString(),
  };
}

interface ProductoDbRow {
  id: string;
  nombre: string;
  descripcion: string | null;
  categoria_id: string | null;
  estado_catalogo: EstadoCatalogo;
  creado_en: Date;
}

function mapProducto(row: ProductoDbRow): ProductoDetalleResponse['producto'] {
  return {
    id: row.id,
    nombre: row.nombre,
    descripcion: row.descripcion,
    categoria_id: row.categoria_id,
    estado_catalogo: row.estado_catalogo,
    creado_en: row.creado_en.toISOString(),
  };
}

interface SkuDetailDbRow {
  id: string;
  producto_id: string;
  codigo: string | null;
  atributos: Record<string, unknown>;
  color_hex: string | null;
  color_lab: string | null;
  unidad_id: string;
  precio: string | number | null;
  costo_referencia: string | number | null;
  estado_catalogo: SkuDetailRecord['estado_catalogo'];
  nombre_producto: string;
  categoria_id: string | null;
}

function mapSkuDetail(row: SkuDetailDbRow): SkuDetailRecord {
  return {
    id: row.id,
    producto_id: row.producto_id,
    codigo: row.codigo,
    atributos: row.atributos,
    color_hex: row.color_hex,
    color_lab: parseVectorText(row.color_lab),
    unidad_id: row.unidad_id,
    precio: toNumberOrNull(row.precio),
    costo_referencia: toNumberOrNull(row.costo_referencia),
    estado_catalogo: row.estado_catalogo,
    nombre_producto: row.nombre_producto,
    categoria_id: row.categoria_id,
  };
}

/** Catálogo con SQL crudo parametrizado; mutaciones de alta en transacción. */
export class PgCatalogRepository implements CatalogRepository {
  constructor(private readonly pool: Pool) {}

  async activeModelId(): Promise<string | null> {
    const result = await this.pool.query<{ id: string }>(
      'SELECT id FROM modelos_vision WHERE activo LIMIT 1',
    );
    return result.rows[0]?.id ?? null;
  }

  private async activeModelIdWith(client: PoolClient): Promise<string> {
    const result = await client.query<{ id: string }>(
      'SELECT id FROM modelos_vision WHERE activo LIMIT 1',
    );
    const id = result.rows[0]?.id;
    if (!id) throw apiError('REFERENCIA_INEXISTENTE', 'sin modelo de vision activo');
    return id;
  }

  async createFoto(input: CreateFotoInput): Promise<FotoRecord> {
    const result = await this.pool.query<FotoDbRow>(
      `INSERT INTO fotos
         (bucket_key, miniatura_key, recorte_key, permanente, mime, ancho, alto, bytes, hash_sha256)
       VALUES ($1, $2, $3, false, $4, $5, $6, $7, $8)
       RETURNING ${FOTO_COLUMNS}`,
      [
        input.bucket_key,
        input.miniatura_key ?? null,
        input.recorte_key ?? null,
        input.mime,
        input.ancho ?? null,
        input.alto ?? null,
        input.bytes ?? null,
        input.hash_sha256 ?? null,
      ],
    );
    const row = result.rows[0];
    if (!row) throw new Error('createFoto: insert returned no row');
    return mapFoto(row);
  }

  async getFoto(id: string): Promise<FotoRecord | null> {
    const result = await this.pool.query<FotoDbRow>(
      `SELECT ${FOTO_COLUMNS} FROM fotos WHERE id = $1`,
      [id],
    );
    const row = result.rows[0];
    return row ? mapFoto(row) : null;
  }

  /** D1: una sola consulta para toda la lista de autoguardados. */
  async fotosExistentes(ids: readonly string[]): Promise<Set<string>> {
    if (ids.length === 0) return new Set();
    const result = await this.pool.query<{ id: string }>(
      `SELECT id FROM fotos WHERE id = ANY($1::uuid[])`,
      [ids],
    );
    return new Set(result.rows.map((row) => row.id));
  }

  async getCategoria(id: string): Promise<CategoriaRecord | null> {
    const result = await this.pool.query<CategoriaDbRow>(
      `SELECT ${CATEGORIA_COLUMNS} FROM categorias WHERE id = $1`,
      [id],
    );
    return result.rows[0] ?? null;
  }

  async findOrCreateCategoria(nombre: string): Promise<CategoriaRecord> {
    const slug = slugify(nombre);
    const inserted = await this.pool.query<CategoriaDbRow>(
      `WITH ins AS (
         INSERT INTO categorias (nombre, slug) VALUES ($1, $2)
         ON CONFLICT (slug) DO NOTHING
         RETURNING ${CATEGORIA_COLUMNS}
       )
       SELECT * FROM ins
       UNION ALL
       SELECT ${CATEGORIA_COLUMNS} FROM categorias WHERE slug = $2
       LIMIT 1`,
      [nombre, slug],
    );
    const row = inserted.rows[0];
    if (!row) throw new Error('findOrCreateCategoria: no row');
    return row;
  }

  async defaultCategoria(): Promise<CategoriaRecord> {
    const result = await this.pool.query<CategoriaDbRow>(
      `SELECT ${CATEGORIA_COLUMNS} FROM categorias WHERE es_default ORDER BY creado_en LIMIT 1`,
    );
    const row = result.rows[0];
    if (!row) throw new Error('defaultCategoria: falta la categoria por-definir');
    return row;
  }

  async listCategorias(): Promise<CategoriaRecord[]> {
    const result = await this.pool.query<CategoriaDbRow>(
      `SELECT ${CATEGORIA_COLUMNS} FROM categorias WHERE activo ORDER BY nombre`,
    );
    return result.rows;
  }

  async getUnidad(id: string): Promise<UnidadRecord | null> {
    const result = await this.pool.query<UnidadDbRow>(
      `SELECT ${UNIDAD_COLUMNS} FROM unidades WHERE id = $1`,
      [id],
    );
    return result.rows[0] ?? null;
  }

  async defaultUnidad(): Promise<UnidadRecord> {
    const result = await this.pool.query<UnidadDbRow>(
      `SELECT ${UNIDAD_COLUMNS} FROM unidades WHERE codigo = 'pieza' LIMIT 1`,
    );
    const row = result.rows[0];
    if (!row) throw new Error('defaultUnidad: falta la unidad pieza');
    return row;
  }

  async listUnidades(): Promise<UnidadRecord[]> {
    const result = await this.pool.query<UnidadDbRow>(
      `SELECT ${UNIDAD_COLUMNS} FROM unidades WHERE activo ORDER BY nombre`,
    );
    return result.rows;
  }

  async createUnidad(input: { codigo: string; nombre: string }): Promise<UnidadRecord> {
    try {
      const result = await this.pool.query<UnidadDbRow>(
        `INSERT INTO unidades (codigo, nombre) VALUES ($1, $2)
         RETURNING ${UNIDAD_COLUMNS}`,
        [input.codigo, input.nombre],
      );
      const row = result.rows[0];
      if (!row) throw new Error('createUnidad: insert returned no row');
      return row;
    } catch (error) {
      if ((error as { code?: string }).code === '23505') throw apiError('CONFLICTO');
      throw error;
    }
  }

  async getUbicacion(id: string): Promise<UbicacionRecord | null> {
    const result = await this.pool.query<UbicacionDbRow>(
      `SELECT ${UBICACION_COLUMNS} FROM ubicaciones WHERE id = $1`,
      [id],
    );
    return result.rows[0] ?? null;
  }

  async findOrCreateUbicacion(nombre: string): Promise<UbicacionRecord> {
    const codigo = `OP-${slugify(nombre)}`.slice(0, 60);
    const inserted = await this.pool.query<UbicacionDbRow>(
      `WITH ins AS (
         INSERT INTO ubicaciones (codigo, nombre) VALUES ($1, $2)
         ON CONFLICT (codigo) DO NOTHING
         RETURNING ${UBICACION_COLUMNS}
       )
       SELECT * FROM ins
       UNION ALL
       SELECT ${UBICACION_COLUMNS} FROM ubicaciones WHERE codigo = $1
       LIMIT 1`,
      [codigo, nombre],
    );
    const row = inserted.rows[0];
    if (!row) throw new Error('findOrCreateUbicacion: no row');
    return row;
  }

  async listUbicaciones(): Promise<UbicacionRecord[]> {
    const result = await this.pool.query<UbicacionDbRow>(
      `SELECT ${UBICACION_COLUMNS} FROM ubicaciones WHERE activo ORDER BY nombre`,
    );
    return result.rows;
  }

  async createUbicacion(input: {
    codigo: string;
    nombre: string;
    pasillo?: string | null;
    estante?: string | null;
    zona?: 'fija' | 'temporal';
  }): Promise<UbicacionRecord> {
    try {
      const result = await this.pool.query<UbicacionDbRow>(
        `INSERT INTO ubicaciones (codigo, nombre, pasillo, estante, zona)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING ${UBICACION_COLUMNS}`,
        [
          input.codigo,
          input.nombre,
          input.pasillo ?? null,
          input.estante ?? null,
          input.zona ?? 'fija',
        ],
      );
      const row = result.rows[0];
      if (!row) throw new Error('createUbicacion: insert returned no row');
      return row;
    } catch (error) {
      if ((error as { code?: string }).code === '23505') throw apiError('CONFLICTO');
      throw error;
    }
  }

  async getProducto(id: string): Promise<ProductoRecord | null> {
    const result = await this.pool.query<ProductoRecord>(
      `SELECT id, nombre, descripcion, categoria_id, estado_catalogo
         FROM productos WHERE id = $1`,
      [id],
    );
    return result.rows[0] ?? null;
  }

  async getSkuDetail(id: string): Promise<SkuDetailRecord | null> {
    const result = await this.pool.query<SkuDetailDbRow>(
      `SELECT s.id, s.producto_id, s.codigo, s.atributos, s.color_hex,
              s.color_lab::text AS color_lab, s.unidad_id, s.precio, s.costo_referencia,
              s.estado_catalogo, p.nombre AS nombre_producto, p.categoria_id
         FROM skus s JOIN productos p ON p.id = s.producto_id
        WHERE s.id = $1`,
      [id],
    );
    const row = result.rows[0];
    return row ? mapSkuDetail(row) : null;
  }

  // -------------------------------------------------------------------------
  // Escrituras transaccionales
  // -------------------------------------------------------------------------

  private async withTransaction<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await work(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      if ((error as { code?: string }).code === '23505') throw apiError('CONFLICTO');
      throw error;
    } finally {
      client.release();
    }
  }

  private async insertSku(
    client: PoolClient,
    productoId: string,
    sku: NewSkuInput,
  ): Promise<string> {
    const result = await client.query<{ id: string }>(
      `INSERT INTO skus
         (producto_id, codigo, atributos, color_hex, unidad_id, precio, costo_referencia,
          estado_catalogo)
       VALUES ($1, $2, $3::jsonb, $4, $5, $6, $7, 'BORRADOR')
       RETURNING id`,
      [
        productoId,
        sku.codigo,
        JSON.stringify(sku.atributos ?? {}),
        sku.colorHex,
        sku.unidadId,
        sku.precio,
        sku.costo_referencia,
      ],
    );
    const id = result.rows[0]?.id;
    if (!id) throw new Error('insertSku: no row');
    return id;
  }

  private async insertUbicaciones(
    client: PoolClient,
    skuId: string,
    ubicacionIds: readonly string[],
  ): Promise<void> {
    const unique = [...new Set(ubicacionIds)];
    for (let index = 0; index < unique.length; index += 1) {
      await client.query(
        `INSERT INTO sku_ubicaciones (sku_id, ubicacion_id, es_principal)
         VALUES ($1, $2, $3)
         ON CONFLICT (sku_id, ubicacion_id) DO NOTHING`,
        [skuId, unique[index], index === 0],
      );
    }
  }

  private async writeReferences(
    client: PoolClient,
    modeloId: string,
    skuId: string,
    analyses: readonly ReferenceAnalysis[],
  ): Promise<void> {
    for (let order = 0; order < analyses.length; order += 1) {
      const analysis = analyses[order];
      if (!analysis) continue;
      await client.query(
        `INSERT INTO referencias_visuales
           (foto_id, modelo_vision_id, embedding, color_lab, vista, recorte_key, calidad,
            orden, sku_id)
         VALUES ($1, $2, $3::halfvec, $4::vector, $5, $6, $7::jsonb, $8, $9)`,
        [
          analysis.fotoId,
          modeloId,
          toVectorText(analysis.embedding),
          toVectorText(analysis.colorLab),
          analysis.vista ?? 'frontal',
          analysis.recorteKey ?? null,
          analysis.calidad === undefined ? null : JSON.stringify(analysis.calidad),
          order,
          skuId,
        ],
      );

      if (analysis.catalogoKey) {
        // Graduación: la misma fila cambia de estantería y de marca (D33).
        const updated = await client.query(
          `UPDATE fotos
              SET bucket_key = $2, permanente = true,
                  recorte_key = COALESCE($3, recorte_key)
            WHERE id = $1`,
          [analysis.fotoId, analysis.catalogoKey, analysis.recorteKey ?? null],
        );
        if (updated.rowCount === 0) {
          throw apiError('REFERENCIA_INEXISTENTE', 'foto inexistente');
        }
      } else {
        const updated = await client.query(
          `UPDATE fotos SET recorte_key = COALESCE($2, recorte_key) WHERE id = $1`,
          [analysis.fotoId, analysis.recorteKey ?? null],
        );
        if (updated.rowCount === 0) {
          throw apiError('REFERENCIA_INEXISTENTE', 'foto inexistente');
        }
      }
    }
  }

  /** I31: el medoid se recalcula dentro de la misma transacción que crea refs. */
  private async recomputeMedoid(client: PoolClient, skuId: string): Promise<number[] | null> {
    const refs = await client.query<{ color_lab: string | null }>(
      `SELECT color_lab::text AS color_lab
         FROM referencias_visuales
        WHERE sku_id = $1 AND activo AND color_lab IS NOT NULL`,
      [skuId],
    );
    const labs = refs.rows
      .map((row) => parseVectorText(row.color_lab))
      .filter((lab): lab is number[] => lab !== null);
    const medoid = medoidColor(labs);
    await client.query(
      `UPDATE skus SET color_lab = $2::vector, actualizado_en = now() WHERE id = $1`,
      [skuId, labToVectorText(medoid)],
    );
    return medoid;
  }

  private async faltantesWith(client: PoolClient, skuId: string): Promise<FaltanteKey[]> {
    const result = await client.query<{
      codigo: string | null;
      precio: string | number | null;
      color_hex: string | null;
      color_lab: string | null;
      unidad_id: string;
      categoria_id: string | null;
      fotos: number;
    }>(
      `SELECT s.codigo, s.precio, s.color_hex, s.color_lab::text AS color_lab,
              s.unidad_id, p.categoria_id,
              (SELECT count(*)::int FROM referencias_visuales r
                WHERE r.sku_id = s.id AND r.activo) AS fotos
         FROM skus s JOIN productos p ON p.id = s.producto_id
        WHERE s.id = $1`,
      [skuId],
    );
    const row = result.rows[0];
    if (!row) throw apiError('REFERENCIA_INEXISTENTE');
    return computeFaltantes({
      fotoCount: Number(row.fotos),
      codigo: row.codigo,
      precio: toNumberOrNull(row.precio),
      colorHex: row.color_hex,
      colorLab: parseVectorText(row.color_lab),
      unidadId: row.unidad_id,
      categoriaId: row.categoria_id,
    }).faltantes;
  }

  async faltantesOf(skuId: string): Promise<FaltanteKey[]> {
    const client = await this.pool.connect();
    try {
      return await this.faltantesWith(client, skuId);
    } finally {
      client.release();
    }
  }

  private async promoteInTx(client: PoolClient, skuId: string): Promise<CatalogWriteResult> {
    const row = await client.query<{
      producto_id: string;
      estado_catalogo: SkuDetailRecord['estado_catalogo'];
      producto_estado: ProductoRecord['estado_catalogo'];
    }>(
      `SELECT s.producto_id, s.estado_catalogo, p.estado_catalogo AS producto_estado
         FROM skus s JOIN productos p ON p.id = s.producto_id
        WHERE s.id = $1 FOR UPDATE OF s, p`,
      [skuId],
    );
    const skuRow = row.rows[0];
    if (!skuRow) throw apiError('REFERENCIA_INEXISTENTE');
    if (skuRow.producto_estado === 'ARCHIVADO') throw apiError('PRODUCTO_ARCHIVADO');

    if (skuRow.producto_estado === 'BORRADOR') {
      await client.query(
        `UPDATE productos SET estado_catalogo = 'ACTIVO', actualizado_en = now() WHERE id = $1`,
        [skuRow.producto_id],
      );
      await client.query(
        `INSERT INTO producto_ediciones (producto_id, campos, antes, despues, origen)
         VALUES ($1, ARRAY['estado_catalogo'],
                 '{"estado_catalogo":"BORRADOR"}'::jsonb,
                 '{"estado_catalogo":"ACTIVO"}'::jsonb, 'promocion')`,
        [skuRow.producto_id],
      );
    }

    if (skuRow.estado_catalogo !== 'ACTIVO') {
      await client.query(
        `UPDATE skus SET estado_catalogo = 'ACTIVO', actualizado_en = now() WHERE id = $1`,
        [skuId],
      );
      await client.query(
        `INSERT INTO sku_estado_historial
           (sku_id, estado_anterior, estado_nuevo, origen)
         VALUES ($1, $2, 'ACTIVO', 'promocion')`,
        [skuId, skuRow.estado_catalogo],
      );
    }

    return {
      producto_id: skuRow.producto_id,
      sku_id: skuId,
      estado_catalogo: 'ACTIVO',
      producto_estado: 'ACTIVO',
      faltantes: [],
    };
  }

  async createProducto(input: CreateProductoRepoInput): Promise<CatalogWriteResult> {
    return this.withTransaction(async (client) => {
      const modeloId = await this.activeModelIdWith(client);
      const product = await client.query<{ id: string }>(
        `INSERT INTO productos (nombre, descripcion, categoria_id, estado_catalogo)
         VALUES ($1, $2, $3, 'BORRADOR') RETURNING id`,
        [input.nombre, input.descripcion, input.categoriaId],
      );
      const productoId = product.rows[0]?.id;
      if (!productoId) throw new Error('createProducto: no producto id');

      const skuId = await this.insertSku(client, productoId, input.sku);
      await this.insertUbicaciones(client, skuId, input.sku.ubicacionIds);
      await this.writeReferences(client, modeloId, skuId, input.analyses);
      await this.recomputeMedoid(client, skuId);

      const faltantes = await this.faltantesWith(client, skuId);
      if (input.promoverSiCompleto && faltantes.length === 0) {
        await this.promoteInTx(client, skuId);
        return {
          producto_id: productoId,
          sku_id: skuId,
          estado_catalogo: 'ACTIVO',
          producto_estado: 'ACTIVO',
          faltantes: [],
        };
      }
      return {
        producto_id: productoId,
        sku_id: skuId,
        estado_catalogo: 'BORRADOR',
        producto_estado: 'BORRADOR',
        faltantes,
      };
    });
  }

  async addSku(input: AddSkuRepoInput): Promise<CatalogWriteResult> {
    return this.withTransaction(async (client) => {
      const product = await client.query<{ estado_catalogo: ProductoRecord['estado_catalogo'] }>(
        'SELECT estado_catalogo FROM productos WHERE id = $1 FOR UPDATE',
        [input.productoId],
      );
      const productRow = product.rows[0];
      if (!productRow) throw apiError('REFERENCIA_INEXISTENTE', 'producto inexistente');
      if (productRow.estado_catalogo === 'ARCHIVADO') throw apiError('PRODUCTO_ARCHIVADO');

      const modeloId = await this.activeModelIdWith(client);
      const skuId = await this.insertSku(client, input.productoId, input.sku);
      await this.insertUbicaciones(client, skuId, input.sku.ubicacionIds);
      await this.writeReferences(client, modeloId, skuId, input.analyses);
      await this.recomputeMedoid(client, skuId);
      const faltantes = await this.faltantesWith(client, skuId);

      return {
        producto_id: input.productoId,
        sku_id: skuId,
        estado_catalogo: 'BORRADOR',
        producto_estado: productRow.estado_catalogo,
        faltantes,
      };
    });
  }

  async patchSku(skuId: string, input: PatchSkuRepoInput): Promise<SkuWriteResult> {
    return this.withTransaction(async (client) => {
      const current = await client.query<{
        estado_catalogo: SkuDetailRecord['estado_catalogo'];
        producto_estado: ProductoRecord['estado_catalogo'];
        precio: string | number | null;
        costo_referencia: string | number | null;
        atributos: Record<string, unknown>;
        unidad_id: string;
        color_hex: string | null;
        fotos: number;
      }>(
        `SELECT s.estado_catalogo, p.estado_catalogo AS producto_estado, s.precio,
                s.costo_referencia, s.atributos, s.unidad_id, s.color_hex,
                (SELECT count(*)::int FROM referencias_visuales r
                  WHERE r.sku_id = s.id AND r.activo) AS fotos
           FROM skus s JOIN productos p ON p.id = s.producto_id
          WHERE s.id = $1 FOR UPDATE OF s`,
        [skuId],
      );
      const row = current.rows[0];
      if (!row) throw apiError('REFERENCIA_INEXISTENTE');
      if (row.producto_estado === 'ARCHIVADO') throw apiError('PRODUCTO_ARCHIVADO');

      const antes: Record<string, unknown> = {};
      const despues: Record<string, unknown> = {};
      const campos: string[] = [];

      if (input.analyses && input.analyses.length > 0) {
        if (row.estado_catalogo !== 'BORRADOR') {
          throw apiError('IDENTITY_IMMUTABLE', 'un SKU ACTIVO no cambia su identidad');
        }
        const modeloId = await this.activeModelIdWith(client);
        await this.writeReferences(client, modeloId, skuId, input.analyses);
        await this.recomputeMedoid(client, skuId);
        campos.push('fotos');
        antes.fotos = Number(row.fotos);
        despues.fotos = Number(row.fotos) + input.analyses.length;
      }

      const sets: string[] = [];
      const values: unknown[] = [skuId];
      const push = (column: string, value: unknown, field: string, previous: unknown): void => {
        values.push(value);
        sets.push(`${column} = $${values.length}`);
        campos.push(field);
        antes[field] = previous;
        despues[field] = value;
      };
      if (input.precio !== undefined) {
        push('precio', input.precio, 'precio', toNumberOrNull(row.precio));
      }
      if (input.costoReferencia !== undefined) {
        push(
          'costo_referencia',
          input.costoReferencia,
          'costo_referencia',
          toNumberOrNull(row.costo_referencia),
        );
      }
      if (input.atributos !== undefined) {
        push('atributos', JSON.stringify(input.atributos), 'atributos', row.atributos);
      }
      if (input.unidadId !== undefined) {
        push('unidad_id', input.unidadId, 'unidad_id', row.unidad_id);
      }
      if (input.colorHex !== undefined) {
        push('color_hex', input.colorHex, 'color_hex', row.color_hex);
      }
      if (sets.length > 0) {
        await client.query(
          `UPDATE skus SET ${sets.join(', ')}, actualizado_en = now() WHERE id = $1`,
          values,
        );
      }
      if (campos.length > 0) {
        await client.query(
          `INSERT INTO sku_ediciones (sku_id, campos, antes, despues, origen)
           VALUES ($1, $2, $3::jsonb, $4::jsonb, 'manual')`,
          [skuId, campos, JSON.stringify(antes), JSON.stringify(despues)],
        );
      }

      const faltantes = await this.faltantesWith(client, skuId);
      return { sku_id: skuId, estado_catalogo: row.estado_catalogo, faltantes };
    });
  }

  async promoteSku(skuId: string): Promise<CatalogWriteResult> {
    return this.withTransaction(async (client) => {
      const faltantes = await this.faltantesWith(client, skuId);
      if (faltantes.length > 0) {
        throw apiError('FALTANTES_PENDIENTES', undefined, { faltantes });
      }
      return this.promoteInTx(client, skuId);
    });
  }

  // -------------------------------------------------------------------------
  // F5 — consulta, edición ligera y ciclo de catálogo
  // -------------------------------------------------------------------------

  async listSkus(filters: SkuListFilters): Promise<SkuListResult> {
    const values: unknown[] = [];
    const where: string[] = [];
    if (filters.q) {
      values.push(`%${filters.q}%`);
      where.push(
        `(s.codigo ILIKE $${values.length} OR p.nombre ILIKE $${values.length}
          OR s.atributos::text ILIKE $${values.length})`,
      );
    }
    if (filters.categoriaId) {
      values.push(filters.categoriaId);
      where.push(`p.categoria_id = $${values.length}::uuid`);
    }
    if (filters.productoId) {
      values.push(filters.productoId);
      where.push(`s.producto_id = $${values.length}::uuid`);
    }
    if (filters.estadoCatalogo) {
      values.push(filters.estadoCatalogo);
      where.push(`s.estado_catalogo = $${values.length}`);
    }
    if (filters.estadoCicloVida) {
      values.push(filters.estadoCicloVida);
      where.push(`s.estado_ciclo_vida = $${values.length}`);
    }
    const clause = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';

    const totalResult = await this.pool.query<{ total: string | number }>(
      `SELECT count(*)::int AS total
         FROM skus s JOIN productos p ON p.id = s.producto_id
         ${clause}`,
      values,
    );

    const limitIndex = values.length + 1;
    const offsetIndex = values.length + 2;
    const result = await this.pool.query<SkuListDbRow>(
      `SELECT s.id, s.producto_id, s.codigo, s.atributos, s.estado_catalogo,
              s.estado_ciclo_vida, s.precio, s.color_hex, s.creado_en,
              p.nombre AS nombre_producto, p.categoria_id
         FROM skus s JOIN productos p ON p.id = s.producto_id
         ${clause}
        ORDER BY s.creado_en DESC, s.id
        LIMIT $${limitIndex} OFFSET $${offsetIndex}`,
      [...values, filters.limit, filters.offset],
    );

    return {
      items: result.rows.map(mapSkuListRow),
      total: Number(totalResult.rows[0]?.total ?? 0),
    };
  }

  async getSkuFicha(
    skuId: string,
  ): Promise<Omit<SkuFichaResponse, 'stock' | 'capturas'> | null> {
    const skuResult = await this.pool.query<
      SkuListDbRow & { unidad_id: string; costo_referencia: string | number | null }
    >(
      `SELECT s.id, s.producto_id, s.codigo, s.atributos, s.estado_catalogo,
              s.estado_ciclo_vida, s.precio, s.color_hex, s.creado_en,
              s.unidad_id, s.costo_referencia,
              p.nombre AS nombre_producto, p.categoria_id
         FROM skus s JOIN productos p ON p.id = s.producto_id
        WHERE s.id = $1`,
      [skuId],
    );
    const row = skuResult.rows[0];
    if (!row) return null;

    const [ubicaciones, fotos, historial, ediciones] = await Promise.all([
      this.pool.query<{ id: string; codigo: string; nombre: string; es_principal: boolean }>(
        `SELECT u.id, u.codigo, u.nombre, su.es_principal
           FROM sku_ubicaciones su JOIN ubicaciones u ON u.id = su.ubicacion_id
          WHERE su.sku_id = $1
          ORDER BY su.es_principal DESC, u.nombre`,
        [skuId],
      ),
      this.pool.query<{ foto_id: string; vista: string; orden: number }>(
        `SELECT r.foto_id, r.vista, r.orden
           FROM referencias_visuales r
          WHERE r.sku_id = $1 AND r.activo
          ORDER BY r.orden`,
        [skuId],
      ),
      this.pool.query<{
        estado_anterior: string;
        estado_nuevo: string;
        motivo: string | null;
        origen: string;
        creado_en: Date;
      }>(
        `SELECT estado_anterior, estado_nuevo, motivo, origen, creado_en
           FROM sku_estado_historial
          WHERE sku_id = $1
          ORDER BY creado_en DESC`,
        [skuId],
      ),
      this.pool.query<{
        campos: string[];
        antes: unknown;
        despues: unknown;
        origen: string;
        creado_en: Date;
      }>(
        `SELECT campos, antes, despues, origen, creado_en
           FROM sku_ediciones
          WHERE sku_id = $1
          ORDER BY creado_en DESC`,
        [skuId],
      ),
    ]);

    const historialItems: SkuEstadoCambio[] = historial.rows.map((item) => ({
      ...item,
      creado_en: item.creado_en.toISOString(),
    }));
    const edicionItems: SkuEdicionItem[] = ediciones.rows.map((item) => ({
      ...item,
      creado_en: item.creado_en.toISOString(),
    }));

    return {
      sku: {
        ...mapSkuListRow(row),
        unidad_id: row.unidad_id,
        costo_referencia: toNumberOrNull(row.costo_referencia),
        creado_en: row.creado_en.toISOString(),
      },
      ubicaciones: ubicaciones.rows,
      fotos: fotos.rows,
      // `movimientos` y `stock` los completa la ruta con el libro de stock.
      movimientos: [],
      historial: historialItems,
      ediciones: edicionItems,
    };
  }

  async listProductos(): Promise<ProductoDetailList> {
    const result = await this.pool.query<ProductoDbRow>(
      `SELECT id, nombre, descripcion, categoria_id, estado_catalogo, creado_en
         FROM productos
        ORDER BY creado_en DESC`,
    );
    return { items: result.rows.map(mapProducto), total: result.rows.length };
  }

  async getProductoDetalle(productoId: string): Promise<ProductoDetalleResponse | null> {
    const product = await this.pool.query<ProductoDbRow>(
      `SELECT id, nombre, descripcion, categoria_id, estado_catalogo, creado_en
         FROM productos WHERE id = $1`,
      [productoId],
    );
    const row = product.rows[0];
    if (!row) return null;
    const skus = await this.listSkus({
      productoId,
      limit: 100,
      offset: 0,
    });
    return {
      producto: mapProducto(row),
      skus: skus.items.map((item) => ({ ...item, stock: 0 })),
    };
  }

  async patchProducto(
    productoId: string,
    input: PatchProductoRepoInput,
  ): Promise<ProductoDetalleResponse['producto']> {
    return this.withTransaction(async (client) => {
      const current = await client.query<ProductoDbRow>(
        `SELECT id, nombre, descripcion, categoria_id, estado_catalogo, creado_en
           FROM productos WHERE id = $1 FOR UPDATE`,
        [productoId],
      );
      const row = current.rows[0];
      if (!row) throw apiError('REFERENCIA_INEXISTENTE', 'producto inexistente');

      const sets: string[] = [];
      const values: unknown[] = [productoId];
      const antes: Record<string, unknown> = {};
      const despues: Record<string, unknown> = {};
      const campos: string[] = [];
      const push = (column: string, value: unknown, field: string, previous: unknown): void => {
        values.push(value);
        sets.push(`${column} = $${values.length}`);
        campos.push(field);
        antes[field] = previous;
        despues[field] = value;
      };
      if (input.nombre !== undefined) push('nombre', input.nombre, 'nombre', row.nombre);
      if (input.descripcion !== undefined) {
        push('descripcion', input.descripcion, 'descripcion', row.descripcion);
      }
      if (input.categoriaId !== undefined) {
        push('categoria_id', input.categoriaId, 'categoria_id', row.categoria_id);
      }
      if (sets.length === 0) return mapProducto(row);

      await client.query(
        `UPDATE productos SET ${sets.join(', ')}, actualizado_en = now() WHERE id = $1`,
        values,
      );
      await client.query(
        `INSERT INTO producto_ediciones (producto_id, campos, antes, despues, origen)
         VALUES ($1, $2, $3::jsonb, $4::jsonb, 'manual')`,
        [productoId, campos, JSON.stringify(antes), JSON.stringify(despues)],
      );
      const updated = await client.query<ProductoDbRow>(
        `SELECT id, nombre, descripcion, categoria_id, estado_catalogo, creado_en
           FROM productos WHERE id = $1`,
        [productoId],
      );
      const fresh = updated.rows[0];
      if (!fresh) throw new Error('patchProducto: no row');
      return mapProducto(fresh);
    });
  }

  async archiveSku(skuId: string): Promise<ArchivarSkuResponse> {
    return this.withTransaction(async (client) => {
      const current = await client.query<{ estado_catalogo: EstadoCatalogo }>(
        `SELECT estado_catalogo FROM skus WHERE id = $1 FOR UPDATE`,
        [skuId],
      );
      const row = current.rows[0];
      if (!row) throw apiError('REFERENCIA_INEXISTENTE');
      const stock = await this.stockInTx(client, skuId);
      if (row.estado_catalogo === 'ARCHIVADO') {
        return { sku_id: skuId, estado_catalogo: 'ARCHIVADO', stock };
      }
      await client.query(
        `UPDATE skus SET estado_catalogo = 'ARCHIVADO', actualizado_en = now() WHERE id = $1`,
        [skuId],
      );
      await client.query(
        `INSERT INTO sku_estado_historial
           (sku_id, estado_anterior, estado_nuevo, origen)
         VALUES ($1, $2, 'ARCHIVADO', 'archivo')`,
        [skuId, row.estado_catalogo],
      );
      return { sku_id: skuId, estado_catalogo: 'ARCHIVADO', stock };
    });
  }

  async archiveProducto(productoId: string): Promise<ArchivarProductoResponse> {
    return this.withTransaction(async (client) => {
      const current = await client.query<{ estado_catalogo: EstadoCatalogo }>(
        `SELECT estado_catalogo FROM productos WHERE id = $1 FOR UPDATE`,
        [productoId],
      );
      const row = current.rows[0];
      if (!row) throw apiError('REFERENCIA_INEXISTENTE', 'producto inexistente');
      if (row.estado_catalogo === 'ARCHIVADO') {
        return { producto_id: productoId, estado_catalogo: 'ARCHIVADO', skus_archivados: 0 };
      }
      const activos = await client.query<{ id: string }>(
        `SELECT id FROM skus WHERE producto_id = $1 AND estado_catalogo = 'ACTIVO' FOR UPDATE`,
        [productoId],
      );
      await client.query(
        `UPDATE skus SET estado_catalogo = 'ARCHIVADO', actualizado_en = now()
          WHERE producto_id = $1 AND estado_catalogo = 'ACTIVO'`,
        [productoId],
      );
      for (const sku of activos.rows) {
        await client.query(
          `INSERT INTO sku_estado_historial
             (sku_id, estado_anterior, estado_nuevo, origen)
           VALUES ($1, 'ACTIVO', 'ARCHIVADO', 'archivo')`,
          [sku.id],
        );
      }
      await client.query(
        `UPDATE productos SET estado_catalogo = 'ARCHIVADO', actualizado_en = now() WHERE id = $1`,
        [productoId],
      );
      await client.query(
        `INSERT INTO producto_ediciones (producto_id, campos, antes, despues, origen)
         VALUES ($1, ARRAY['estado_catalogo'],
                 '{"estado_catalogo":"ACTIVO"}'::jsonb,
                 '{"estado_catalogo":"ARCHIVADO"}'::jsonb, 'archivo')`,
        [productoId],
      );
      return {
        producto_id: productoId,
        estado_catalogo: 'ARCHIVADO',
        skus_archivados: activos.rowCount ?? activos.rows.length,
      };
    });
  }

  async reactivarProducto(productoId: string): Promise<ProductoDetalleResponse['producto']> {
    return this.withTransaction(async (client) => {
      const current = await client.query<ProductoDbRow>(
        `SELECT id, nombre, descripcion, categoria_id, estado_catalogo, creado_en
           FROM productos WHERE id = $1 FOR UPDATE`,
        [productoId],
      );
      const row = current.rows[0];
      if (!row) throw apiError('REFERENCIA_INEXISTENTE', 'producto inexistente');
      if (row.categoria_id === null) {
        throw apiError('CONFLICTO', 'un producto ACTIVO exige categoria');
      }
      if (row.estado_catalogo === 'BORRADOR') {
        throw apiError('CONFLICTO', 'un BORRADOR se promueve, no se reactiva');
      }
      if (row.estado_catalogo !== 'ACTIVO') {
        await client.query(
          `UPDATE productos SET estado_catalogo = 'ACTIVO', actualizado_en = now() WHERE id = $1`,
          [productoId],
        );
        await client.query(
          `INSERT INTO producto_ediciones (producto_id, campos, antes, despues, origen)
           VALUES ($1, ARRAY['estado_catalogo'], $2::jsonb, $3::jsonb, 'reactivacion')`,
          [
            productoId,
            JSON.stringify({ estado_catalogo: row.estado_catalogo }),
            JSON.stringify({ estado_catalogo: 'ACTIVO' }),
          ],
        );
      }
      return {
        ...mapProducto(row),
        estado_catalogo: 'ACTIVO',
      };
    });
  }

  async mergeProductos(
    productoId: string,
    fusionarIds: readonly string[],
  ): Promise<MergeProductosResponse> {
    return this.withTransaction(async (client) => {
      const target = await client.query<{ estado_catalogo: EstadoCatalogo }>(
        `SELECT estado_catalogo FROM productos WHERE id = $1 FOR UPDATE`,
        [productoId],
      );
      const targetRow = target.rows[0];
      if (!targetRow) throw apiError('REFERENCIA_INEXISTENTE', 'producto destino inexistente');
      if (targetRow.estado_catalogo === 'ARCHIVADO') throw apiError('PRODUCTO_ARCHIVADO');

      const sources = [...new Set(fusionarIds)].filter((id) => id !== productoId);
      let movidos = 0;
      const eliminados: string[] = [];

      for (const sourceId of sources) {
        const source = await client.query<{ estado_catalogo: EstadoCatalogo }>(
          `SELECT estado_catalogo FROM productos WHERE id = $1 FOR UPDATE`,
          [sourceId],
        );
        if (!source.rows[0]) throw apiError('REFERENCIA_INEXISTENTE', 'producto a fusionar inexistente');

        const skus = await client.query<{ id: string }>(
          `SELECT id FROM skus WHERE producto_id = $1 FOR UPDATE`,
          [sourceId],
        );
        await client.query(
          `UPDATE skus SET producto_id = $1, actualizado_en = now() WHERE producto_id = $2`,
          [productoId, sourceId],
        );
        for (const sku of skus.rows) {
          await client.query(
            `INSERT INTO sku_ediciones (sku_id, campos, antes, despues, origen)
             VALUES ($1, ARRAY['producto_id'], $2::jsonb, $3::jsonb, 'merge')`,
            [
              sku.id,
              JSON.stringify({ producto_id: sourceId }),
              JSON.stringify({ producto_id: productoId }),
            ],
          );
        }
        movidos += skus.rows.length;

        // Las referencias de nivel SKU viajan con el SKU; las de nivel modelo
        // se reasignan al padre que sobrevive.
        await client.query(
          `UPDATE referencias_visuales SET producto_id = $1 WHERE producto_id = $2`,
          [productoId, sourceId],
        );

        const remaining = await client.query<{ skus: string | number; refs: string | number }>(
          `SELECT (SELECT count(*)::int FROM skus WHERE producto_id = $1) AS skus,
                  (SELECT count(*)::int FROM referencias_visuales WHERE producto_id = $1) AS refs`,
          [sourceId],
        );
        const counts = remaining.rows[0];
        if (counts && Number(counts.skus) === 0 && Number(counts.refs) === 0) {
          await client.query('DELETE FROM productos WHERE id = $1', [sourceId]);
          eliminados.push(sourceId);
        }
      }

      await client.query(
        `INSERT INTO producto_ediciones (producto_id, campos, antes, despues, origen)
         VALUES ($1, ARRAY['skus'], $2::jsonb, $3::jsonb, 'merge')`,
        [
          productoId,
          JSON.stringify({ fusionados: sources }),
          JSON.stringify({ producto_id: productoId }),
        ],
      );

      return { producto_id: productoId, skus_movidos: movidos, productos_eliminados: eliminados };
    });
  }

  private async stockInTx(client: PoolClient, skuId: string): Promise<number> {
    const result = await client.query<{ stock: string | number }>(
      `SELECT COALESCE(SUM(cantidad * signo), 0)::int AS stock FROM movimientos WHERE sku_id = $1`,
      [skuId],
    );
    return Number(result.rows[0]?.stock ?? 0);
  }
}
