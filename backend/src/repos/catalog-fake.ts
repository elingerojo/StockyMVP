import { randomUUID } from 'node:crypto';
import {
  computeFaltantes,
  type CatalogWriteResult,
  type FaltanteKey,
} from '@stocky/shared';
import { apiError } from '../errors';
import { medoidColor } from '../catalog/medoid';
import { slugify } from './catalog-pg';
import type {
  AddSkuRepoInput,
  CatalogRepository,
  CategoriaRecord,
  CreateFotoInput,
  CreateProductoRepoInput,
  FotoRecord,
  NewSkuInput,
  PatchSkuRepoInput,
  ProductoRecord,
  ReferenceAnalysis,
  SkuDetailRecord,
  SkuWriteResult,
  UbicacionRecord,
  UnidadRecord,
} from './types';

const MODELO_ID = 'b6f1c1a4-6a5e-4d3b-9f2a-1c0d7e5a9b21';
const CATEGORIA_DEFAULT = '00000000-0000-4000-8000-000000000100';

interface FakeProducto {
  id: string;
  nombre: string;
  descripcion: string | null;
  categoria_id: string | null;
  estado_catalogo: ProductoRecord['estado_catalogo'];
}

interface FakeSku extends SkuDetailRecord {
  estado_catalogo: ProductoRecord['estado_catalogo'];
}

interface FakeReferencia {
  id: string;
  foto_id: string;
  sku_id: string;
  modelo_vision_id: string;
  embedding: number[];
  color_lab: number[];
  activo: boolean;
}

function canonicalAttributes(attributes: Record<string, unknown>): string {
  const keys = Object.keys(attributes).sort();
  return JSON.stringify(Object.fromEntries(keys.map((key) => [key, attributes[key]])));
}

function isTmpKey(key: string): boolean {
  return /(^|\/)tmp\//.test(key);
}

function isCatalogoKey(key: string): boolean {
  return /(^|\/)catalogo\//.test(key);
}

/**
 * Catálogo en memoria para el ambiente delgado y las pruebas. Reproduce las
 * reglas que la base impone por CHECK: estantería coherente, medoid, faltantes
 * y unicidad de variantes activas.
 */
export class FakeCatalogRepository implements CatalogRepository {
  private readonly productos = new Map<string, FakeProducto>();
  private readonly skus = new Map<string, FakeSku>();
  private readonly fotos = new Map<string, FotoRecord>();
  private readonly referencias: FakeReferencia[] = [];
  private readonly categorias = new Map<string, CategoriaRecord>();
  private readonly unidades = new Map<string, UnidadRecord>();
  private readonly ubicaciones = new Map<string, UbicacionRecord>();

  constructor() {
    this.categorias.set(CATEGORIA_DEFAULT, {
      id: CATEGORIA_DEFAULT,
      parent_id: null,
      nombre: 'Categoria por definir',
      slug: 'por-definir',
      es_default: true,
      activo: true,
    });
    for (const [codigo, nombre] of [
      ['pieza', 'Pieza'],
      ['caja', 'Caja'],
      ['set', 'Set'],
      ['par', 'Par'],
      ['metro', 'Metro'],
    ] as const) {
      this.unidades.set(codigo, { id: randomUUID(), codigo, nombre, activo: true });
    }
    this.ubicaciones.set('ZONA-TEMPORAL', {
      id: '00000000-0000-4000-8000-000000000200',
      codigo: 'ZONA-TEMPORAL',
      nombre: 'Zona temporal',
      pasillo: null,
      estante: null,
      zona: 'temporal',
      activo: true,
    });
  }

  async activeModelId(): Promise<string | null> {
    return MODELO_ID;
  }

  async createFoto(input: CreateFotoInput): Promise<FotoRecord> {
    if (!isTmpKey(input.bucket_key)) {
      throw apiError('CONFLICTO', 'una foto nueva nace en tmp/');
    }
    const record: FotoRecord = {
      id: randomUUID(),
      bucket_key: input.bucket_key,
      miniatura_key: input.miniatura_key ?? null,
      recorte_key: input.recorte_key ?? null,
      permanente: false,
      mime: input.mime,
      ancho: input.ancho ?? null,
      alto: input.alto ?? null,
      bytes: input.bytes ?? null,
      hash_sha256: input.hash_sha256 ?? null,
      creado_en: new Date(),
    };
    this.fotos.set(record.id, record);
    return record;
  }

  async getFoto(id: string): Promise<FotoRecord | null> {
    return this.fotos.get(id) ?? null;
  }

  async getCategoria(id: string): Promise<CategoriaRecord | null> {
    return [...this.categorias.values()].find((categoria) => categoria.id === id) ?? null;
  }

  async findOrCreateCategoria(nombre: string): Promise<CategoriaRecord> {
    const slug = slugify(nombre);
    const existing = [...this.categorias.values()].find((categoria) => categoria.slug === slug);
    if (existing) return existing;
    const record: CategoriaRecord = {
      id: randomUUID(),
      parent_id: null,
      nombre,
      slug,
      es_default: false,
      activo: true,
    };
    this.categorias.set(record.id, record);
    return record;
  }

  async defaultCategoria(): Promise<CategoriaRecord> {
    const found = [...this.categorias.values()].find((categoria) => categoria.es_default);
    if (!found) throw new Error('defaultCategoria: falta por-definir');
    return found;
  }

  async listCategorias(): Promise<CategoriaRecord[]> {
    return [...this.categorias.values()].sort((a, b) => a.nombre.localeCompare(b.nombre));
  }

  async getUnidad(id: string): Promise<UnidadRecord | null> {
    return [...this.unidades.values()].find((unidad) => unidad.id === id) ?? null;
  }

  async defaultUnidad(): Promise<UnidadRecord> {
    const found = [...this.unidades.values()].find((unidad) => unidad.codigo === 'pieza');
    if (!found) throw new Error('defaultUnidad: falta pieza');
    return found;
  }

  async listUnidades(): Promise<UnidadRecord[]> {
    return [...this.unidades.values()].sort((a, b) => a.nombre.localeCompare(b.nombre));
  }

  async createUnidad(input: { codigo: string; nombre: string }): Promise<UnidadRecord> {
    const exists = [...this.unidades.values()].some((unidad) => unidad.codigo === input.codigo);
    if (exists) throw apiError('CONFLICTO');
    const record: UnidadRecord = {
      id: randomUUID(),
      codigo: input.codigo,
      nombre: input.nombre,
      activo: true,
    };
    this.unidades.set(record.id, record);
    return record;
  }

  async getUbicacion(id: string): Promise<UbicacionRecord | null> {
    return [...this.ubicaciones.values()].find((ubicacion) => ubicacion.id === id) ?? null;
  }

  async findOrCreateUbicacion(nombre: string): Promise<UbicacionRecord> {
    const codigo = `OP-${slugify(nombre)}`.slice(0, 60);
    const existing = [...this.ubicaciones.values()].find(
      (ubicacion) => ubicacion.codigo === codigo,
    );
    if (existing) return existing;
    const record: UbicacionRecord = {
      id: randomUUID(),
      codigo,
      nombre,
      pasillo: null,
      estante: null,
      zona: 'fija',
      activo: true,
    };
    this.ubicaciones.set(record.id, record);
    return record;
  }

  async listUbicaciones(): Promise<UbicacionRecord[]> {
    return [...this.ubicaciones.values()].sort((a, b) => a.nombre.localeCompare(b.nombre));
  }

  async createUbicacion(input: {
    codigo: string;
    nombre: string;
    pasillo?: string | null;
    estante?: string | null;
    zona?: 'fija' | 'temporal';
  }): Promise<UbicacionRecord> {
    const exists = [...this.ubicaciones.values()].some(
      (ubicacion) => ubicacion.codigo === input.codigo,
    );
    if (exists) throw apiError('CONFLICTO');
    const record: UbicacionRecord = {
      id: randomUUID(),
      codigo: input.codigo,
      nombre: input.nombre,
      pasillo: input.pasillo ?? null,
      estante: input.estante ?? null,
      zona: input.zona ?? 'fija',
      activo: true,
    };
    this.ubicaciones.set(record.id, record);
    return record;
  }

  async getProducto(id: string): Promise<ProductoRecord | null> {
    const producto = this.productos.get(id);
    return producto ? { ...producto } : null;
  }

  async getSkuDetail(id: string): Promise<SkuDetailRecord | null> {
    const sku = this.skus.get(id);
    if (!sku) return null;
    return {
      ...sku,
      atributos: { ...sku.atributos },
      color_lab: sku.color_lab ? [...sku.color_lab] : null,
    };
  }

  private faltantesOfSku(sku: FakeSku): FaltanteKey[] {
    const producto = this.productos.get(sku.producto_id);
    return computeFaltantes({
      fotoCount: this.referencias.filter((ref) => ref.sku_id === sku.id && ref.activo).length,
      codigo: sku.codigo,
      precio: sku.precio,
      colorHex: sku.color_hex,
      colorLab: sku.color_lab,
      unidadId: sku.unidad_id,
      categoriaId: producto?.categoria_id ?? null,
    }).faltantes;
  }

  async faltantesOf(skuId: string): Promise<FaltanteKey[]> {
    const sku = this.skus.get(skuId);
    if (!sku) throw apiError('REFERENCIA_INEXISTENTE');
    return this.faltantesOfSku(sku);
  }

  private assertPhotos(analyses: readonly ReferenceAnalysis[]): void {
    for (const analysis of analyses) {
      if (!this.fotos.has(analysis.fotoId)) {
        throw apiError('REFERENCIA_INEXISTENTE', 'foto inexistente');
      }
    }
  }

  private writeReferences(skuId: string, analyses: readonly ReferenceAnalysis[]): void {
    for (const analysis of analyses) {
      this.referencias.push({
        id: randomUUID(),
        foto_id: analysis.fotoId,
        sku_id: skuId,
        modelo_vision_id: MODELO_ID,
        embedding: [...analysis.embedding],
        color_lab: [...analysis.colorLab],
        activo: true,
      });
      const foto = this.fotos.get(analysis.fotoId);
      if (foto) {
        if (analysis.catalogoKey) {
          if (!isCatalogoKey(analysis.catalogoKey)) {
            throw apiError('CONFLICTO', 'la graduacion vive en catalogo/');
          }
          foto.bucket_key = analysis.catalogoKey;
          foto.permanente = true;
        }
        if (analysis.recorteKey) foto.recorte_key = analysis.recorteKey;
      }
    }
  }

  private recomputeMedoid(skuId: string): number[] | null {
    const labs = this.referencias
      .filter((ref) => ref.sku_id === skuId && ref.activo)
      .map((ref) => ref.color_lab);
    const medoid = medoidColor(labs);
    const sku = this.skus.get(skuId);
    if (sku) sku.color_lab = medoid;
    return medoid;
  }

  private assertUniqueActive(skuId: string, productoId: string, atributos: Record<string, unknown>): void {
    const key = canonicalAttributes(atributos);
    const conflict = [...this.skus.values()].some(
      (other) =>
        other.id !== skuId &&
        other.producto_id === productoId &&
        other.estado_catalogo === 'ACTIVO' &&
        canonicalAttributes(other.atributos) === key,
    );
    if (conflict) throw apiError('CONFLICTO');
  }

  private insertSku(productoId: string, sku: NewSkuInput): FakeSku {
    const record: FakeSku = {
      id: randomUUID(),
      producto_id: productoId,
      codigo: sku.codigo,
      atributos: { ...sku.atributos },
      color_hex: sku.colorHex,
      color_lab: null,
      unidad_id: sku.unidadId,
      precio: sku.precio,
      costo_referencia: sku.costo_referencia,
      estado_catalogo: 'BORRADOR',
      nombre_producto: this.productos.get(productoId)?.nombre ?? '',
      categoria_id: this.productos.get(productoId)?.categoria_id ?? null,
    };
    this.skus.set(record.id, record);
    return record;
  }

  private promote(sku: FakeSku): CatalogWriteResult {
    const producto = this.productos.get(sku.producto_id);
    if (!producto) throw apiError('REFERENCIA_INEXISTENTE');
    if (producto.estado_catalogo === 'ARCHIVADO') throw apiError('PRODUCTO_ARCHIVADO');
    this.assertUniqueActive(sku.id, sku.producto_id, sku.atributos);
    producto.estado_catalogo = 'ACTIVO';
    sku.estado_catalogo = 'ACTIVO';
    return {
      producto_id: producto.id,
      sku_id: sku.id,
      estado_catalogo: 'ACTIVO',
      producto_estado: 'ACTIVO',
      faltantes: [],
    };
  }

  async createProducto(input: CreateProductoRepoInput): Promise<CatalogWriteResult> {
    this.assertPhotos(input.analyses);
    const producto: FakeProducto = {
      id: randomUUID(),
      nombre: input.nombre,
      descripcion: input.descripcion,
      categoria_id: input.categoriaId,
      estado_catalogo: 'BORRADOR',
    };
    this.productos.set(producto.id, producto);
    const sku = this.insertSku(producto.id, input.sku);
    this.writeReferences(sku.id, input.analyses);
    this.recomputeMedoid(sku.id);

    const faltantes = this.faltantesOfSku(sku);
    if (input.promoverSiCompleto && faltantes.length === 0) {
      return this.promote(sku);
    }
    return {
      producto_id: producto.id,
      sku_id: sku.id,
      estado_catalogo: 'BORRADOR',
      producto_estado: 'BORRADOR',
      faltantes,
    };
  }

  async addSku(input: AddSkuRepoInput): Promise<CatalogWriteResult> {
    const producto = this.productos.get(input.productoId);
    if (!producto) throw apiError('REFERENCIA_INEXISTENTE', 'producto inexistente');
    if (producto.estado_catalogo === 'ARCHIVADO') throw apiError('PRODUCTO_ARCHIVADO');
    this.assertPhotos(input.analyses);

    const sku = this.insertSku(producto.id, input.sku);
    this.writeReferences(sku.id, input.analyses);
    this.recomputeMedoid(sku.id);
    const faltantes = this.faltantesOfSku(sku);
    return {
      producto_id: producto.id,
      sku_id: sku.id,
      estado_catalogo: 'BORRADOR',
      producto_estado: producto.estado_catalogo,
      faltantes,
    };
  }

  async patchSku(skuId: string, input: PatchSkuRepoInput): Promise<SkuWriteResult> {
    const sku = this.skus.get(skuId);
    if (!sku) throw apiError('REFERENCIA_INEXISTENTE');
    const producto = this.productos.get(sku.producto_id);
    if (producto?.estado_catalogo === 'ARCHIVADO') throw apiError('PRODUCTO_ARCHIVADO');
    if (input.analyses && input.analyses.length > 0) {
      if (sku.estado_catalogo !== 'BORRADOR') {
        throw apiError('IDENTITY_IMMUTABLE', 'un SKU ACTIVO no cambia su identidad');
      }
      this.assertPhotos(input.analyses);
      this.writeReferences(sku.id, input.analyses);
      this.recomputeMedoid(sku.id);
    }
    if (input.precio !== undefined) sku.precio = input.precio;
    if (input.costoReferencia !== undefined) sku.costo_referencia = input.costoReferencia;
    if (input.atributos !== undefined) sku.atributos = { ...input.atributos };
    if (input.unidadId !== undefined) sku.unidad_id = input.unidadId;
    if (input.colorHex !== undefined) sku.color_hex = input.colorHex;
    return {
      sku_id: sku.id,
      estado_catalogo: sku.estado_catalogo,
      faltantes: this.faltantesOfSku(sku),
    };
  }

  async promoteSku(skuId: string): Promise<CatalogWriteResult> {
    const sku = this.skus.get(skuId);
    if (!sku) throw apiError('REFERENCIA_INEXISTENTE');
    const faltantes = this.faltantesOfSku(sku);
    if (faltantes.length > 0) {
      throw apiError('FALTANTES_PENDIENTES', undefined, { faltantes });
    }
    return this.promote(sku);
  }

  /** Solo para pruebas: fotos creadas y referencias escritas. */
  foto(id: string): FotoRecord | null {
    return this.fotos.get(id) ?? null;
  }

  referenceCount(skuId: string): number {
    return this.referencias.filter((ref) => ref.sku_id === skuId).length;
  }

  modelIdsOf(skuId: string): string[] {
    return this.referencias
      .filter((ref) => ref.sku_id === skuId)
      .map((ref) => ref.modelo_vision_id);
  }
}
