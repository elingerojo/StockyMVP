import { randomUUID } from 'node:crypto';
import {
  computeFaltantes,
  type ArchivarProductoResponse,
  type ArchivarSkuResponse,
  type CatalogWriteResult,
  type EstadoCatalogo,
  type FaltanteKey,
  type MergeProductosResponse,
  type ProductoDetalleResponse,
  type SkuEdicionItem,
  type SkuEstadoCambio,
  type SkuFichaResponse,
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

const MODELO_ID = 'b6f1c1a4-6a5e-4d3b-9f2a-1c0d7e5a9b21';
const CATEGORIA_DEFAULT = '00000000-0000-4000-8000-000000000100';

interface FakeProducto {
  id: string;
  nombre: string;
  descripcion: string | null;
  categoria_id: string | null;
  estado_catalogo: ProductoRecord['estado_catalogo'];
  creado_en: Date;
}

interface FakeSku extends SkuDetailRecord {
  estado_catalogo: ProductoRecord['estado_catalogo'];
  estado_ciclo_vida: 'activo' | 'agotado' | 'purgado';
  creado_en: Date;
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
  private readonly skuUbicaciones = new Map<string, string[]>();
  private readonly edicionesSku: (SkuEdicionItem & { sku_id: string })[] = [];
  private readonly edicionesProducto: (SkuEdicionItem & { producto_id: string })[] = [];
  private readonly historialSku: (SkuEstadoCambio & { sku_id: string })[] = [];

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

  async fotosExistentes(ids: readonly string[]): Promise<Set<string>> {
    return new Set(ids.filter((id) => this.fotos.has(id)));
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
    // `codigo` es UNIQUE en la base, incluso para variantes archivadas.
    if (sku.codigo) {
      const repeated = [...this.skus.values()].some((other) => other.codigo === sku.codigo);
      if (repeated) throw apiError('CONFLICTO', 'codigo repetido');
    }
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
      estado_ciclo_vida: 'activo',
      nombre_producto: this.productos.get(productoId)?.nombre ?? '',
      categoria_id: this.productos.get(productoId)?.categoria_id ?? null,
      creado_en: new Date(),
    };
    this.skus.set(record.id, record);
    if (sku.ubicacionIds.length > 0) {
      this.skuUbicaciones.set(record.id, [...new Set(sku.ubicacionIds)]);
    }
    return record;
  }

  private promote(sku: FakeSku): CatalogWriteResult {
    const producto = this.productos.get(sku.producto_id);
    if (!producto) throw apiError('REFERENCIA_INEXISTENTE');
    if (producto.estado_catalogo === 'ARCHIVADO') throw apiError('PRODUCTO_ARCHIVADO');
    this.assertUniqueActive(sku.id, sku.producto_id, sku.atributos);
    if (producto.estado_catalogo !== 'ACTIVO') {
      this.edicionesProducto.push({
        producto_id: producto.id,
        campos: ['estado_catalogo'],
        antes: { estado_catalogo: producto.estado_catalogo },
        despues: { estado_catalogo: 'ACTIVO' },
        origen: 'promocion',
        creado_en: new Date().toISOString(),
      });
    }
    producto.estado_catalogo = 'ACTIVO';
    if (sku.estado_catalogo !== 'ACTIVO') {
      this.historialSku.push({
        sku_id: sku.id,
        estado_anterior: sku.estado_catalogo,
        estado_nuevo: 'ACTIVO',
        motivo: null,
        origen: 'promocion',
        creado_en: new Date().toISOString(),
      });
    }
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
      creado_en: new Date(),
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

    const antes: Record<string, unknown> = {};
    const despues: Record<string, unknown> = {};
    const campos: string[] = [];

    if (input.analyses && input.analyses.length > 0) {
      if (sku.estado_catalogo !== 'BORRADOR') {
        throw apiError('IDENTITY_IMMUTABLE', 'un SKU ACTIVO no cambia su identidad');
      }
      const before = this.referencias.filter((ref) => ref.sku_id === sku.id && ref.activo).length;
      this.assertPhotos(input.analyses);
      this.writeReferences(sku.id, input.analyses);
      this.recomputeMedoid(sku.id);
      campos.push('fotos');
      antes.fotos = before;
      despues.fotos = before + input.analyses.length;
    }
    if (input.precio !== undefined) {
      campos.push('precio');
      antes.precio = sku.precio;
      despues.precio = input.precio;
      sku.precio = input.precio;
    }
    if (input.costoReferencia !== undefined) {
      campos.push('costo_referencia');
      antes.costo_referencia = sku.costo_referencia;
      despues.costo_referencia = input.costoReferencia;
      sku.costo_referencia = input.costoReferencia;
    }
    if (input.atributos !== undefined) {
      campos.push('atributos');
      antes.atributos = { ...sku.atributos };
      despues.atributos = { ...input.atributos };
      sku.atributos = { ...input.atributos };
    }
    if (input.unidadId !== undefined) {
      campos.push('unidad_id');
      antes.unidad_id = sku.unidad_id;
      despues.unidad_id = input.unidadId;
      sku.unidad_id = input.unidadId;
    }
    if (input.colorHex !== undefined) {
      campos.push('color_hex');
      antes.color_hex = sku.color_hex;
      despues.color_hex = input.colorHex;
      sku.color_hex = input.colorHex;
    }
    if (campos.length > 0) {
      this.edicionesSku.push({
        sku_id: sku.id,
        campos,
        antes,
        despues,
        origen: 'manual',
        creado_en: new Date().toISOString(),
      });
    }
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

  // -------------------------------------------------------------------------
  // F5 — consulta, edición ligera y ciclo de catálogo
  // -------------------------------------------------------------------------

  private toListRow(sku: FakeSku): SkuListRow {
    return {
      id: sku.id,
      producto_id: sku.producto_id,
      codigo: sku.codigo,
      nombre_producto: sku.nombre_producto,
      categoria_id: sku.categoria_id,
      atributos: { ...sku.atributos },
      estado_catalogo: sku.estado_catalogo,
      estado_ciclo_vida: sku.estado_ciclo_vida,
      precio: sku.precio,
      color_hex: sku.color_hex,
      creado_en: sku.creado_en.toISOString(),
    };
  }

  private toProductoApi(producto: FakeProducto): ProductoDetalleResponse['producto'] {
    return {
      id: producto.id,
      nombre: producto.nombre,
      descripcion: producto.descripcion,
      categoria_id: producto.categoria_id,
      estado_catalogo: producto.estado_catalogo,
      creado_en: producto.creado_en.toISOString(),
    };
  }

  async listSkus(filters: SkuListFilters): Promise<SkuListResult> {
    const query = filters.q?.toLowerCase() ?? null;
    const matches = [...this.skus.values()]
      .filter((sku) => {
        if (filters.productoId && sku.producto_id !== filters.productoId) return false;
        if (filters.categoriaId && sku.categoria_id !== filters.categoriaId) return false;
        if (filters.estadoCatalogo && sku.estado_catalogo !== filters.estadoCatalogo) return false;
        if (filters.estadoCicloVida && sku.estado_ciclo_vida !== filters.estadoCicloVida) {
          return false;
        }
        if (query) {
          const haystack = `${sku.codigo ?? ''} ${sku.nombre_producto} ${JSON.stringify(
            sku.atributos,
          )}`.toLowerCase();
          if (!haystack.includes(query)) return false;
        }
        return true;
      })
      .sort((a, b) => b.creado_en.getTime() - a.creado_en.getTime());

    return {
      total: matches.length,
      items: matches
        .slice(filters.offset, filters.offset + filters.limit)
        .map((sku) => this.toListRow(sku)),
    };
  }

  async getSkuFicha(
    skuId: string,
  ): Promise<Omit<SkuFichaResponse, 'stock' | 'capturas'> | null> {
    const sku = this.skus.get(skuId);
    if (!sku) return null;
    const ubicacionIds = this.skuUbicaciones.get(skuId) ?? [];
    const ubicaciones = ubicacionIds
      .map((id) => this.ubicaciones.get(id))
      .filter((item): item is UbicacionRecord => item !== undefined)
      .map((item, index) => ({
        id: item.id,
        codigo: item.codigo,
        nombre: item.nombre,
        es_principal: index === 0,
      }));
    const fotos = this.referencias
      .filter((ref) => ref.sku_id === skuId && ref.activo)
      .map((ref, index) => ({ foto_id: ref.foto_id, vista: 'frontal', orden: index }));
    return {
      sku: {
        ...this.toListRow(sku),
        unidad_id: sku.unidad_id,
        costo_referencia: sku.costo_referencia,
      },
      ubicaciones,
      fotos,
      movimientos: [],
      historial: this.historialSku
        .filter((item) => item.sku_id === skuId)
        .map(({ sku_id: _ignored, ...item }) => item)
        .reverse(),
      ediciones: this.edicionesSku
        .filter((item) => item.sku_id === skuId)
        .map(({ sku_id: _ignored, ...item }) => item)
        .reverse(),
    };
  }

  async listProductos(): Promise<ProductoDetailList> {
    const items = [...this.productos.values()]
      .sort((a, b) => b.creado_en.getTime() - a.creado_en.getTime())
      .map((producto) => this.toProductoApi(producto));
    return { items, total: items.length };
  }

  async getProductoDetalle(productoId: string): Promise<ProductoDetalleResponse | null> {
    const producto = this.productos.get(productoId);
    if (!producto) return null;
    const skus = [...this.skus.values()]
      .filter((sku) => sku.producto_id === productoId)
      .sort((a, b) => b.creado_en.getTime() - a.creado_en.getTime())
      .map((sku) => ({ ...this.toListRow(sku), stock: 0 }));
    return { producto: this.toProductoApi(producto), skus };
  }

  async patchProducto(
    productoId: string,
    input: PatchProductoRepoInput,
  ): Promise<ProductoDetalleResponse['producto']> {
    const producto = this.productos.get(productoId);
    if (!producto) throw apiError('REFERENCIA_INEXISTENTE', 'producto inexistente');
    const antes: Record<string, unknown> = {};
    const despues: Record<string, unknown> = {};
    const campos: string[] = [];
    if (input.nombre !== undefined) {
      campos.push('nombre');
      antes.nombre = producto.nombre;
      despues.nombre = input.nombre;
      producto.nombre = input.nombre;
    }
    if (input.descripcion !== undefined) {
      campos.push('descripcion');
      antes.descripcion = producto.descripcion;
      despues.descripcion = input.descripcion;
      producto.descripcion = input.descripcion;
    }
    if (input.categoriaId !== undefined) {
      campos.push('categoria_id');
      antes.categoria_id = producto.categoria_id;
      despues.categoria_id = input.categoriaId;
      producto.categoria_id = input.categoriaId;
    }
    if (campos.length > 0) {
      this.edicionesProducto.push({
        producto_id: productoId,
        campos,
        antes,
        despues,
        origen: 'manual',
        creado_en: new Date().toISOString(),
      });
      for (const sku of this.skus.values()) {
        if (sku.producto_id !== productoId) continue;
        sku.nombre_producto = producto.nombre;
        sku.categoria_id = producto.categoria_id;
      }
    }
    return this.toProductoApi(producto);
  }

  async archiveSku(skuId: string): Promise<ArchivarSkuResponse> {
    const sku = this.skus.get(skuId);
    if (!sku) throw apiError('REFERENCIA_INEXISTENTE');
    if (sku.estado_catalogo !== 'ARCHIVADO') {
      this.historialSku.push({
        sku_id: skuId,
        estado_anterior: sku.estado_catalogo,
        estado_nuevo: 'ARCHIVADO',
        motivo: null,
        origen: 'archivo',
        creado_en: new Date().toISOString(),
      });
      sku.estado_catalogo = 'ARCHIVADO';
    }
    return { sku_id: skuId, estado_catalogo: 'ARCHIVADO', stock: 0 };
  }

  async archiveProducto(productoId: string): Promise<ArchivarProductoResponse> {
    const producto = this.productos.get(productoId);
    if (!producto) throw apiError('REFERENCIA_INEXISTENTE', 'producto inexistente');
    let archivados = 0;
    if (producto.estado_catalogo !== 'ARCHIVADO') {
      for (const sku of this.skus.values()) {
        if (sku.producto_id !== productoId || sku.estado_catalogo !== 'ACTIVO') continue;
        this.historialSku.push({
          sku_id: sku.id,
          estado_anterior: 'ACTIVO',
          estado_nuevo: 'ARCHIVADO',
          motivo: null,
          origen: 'archivo',
          creado_en: new Date().toISOString(),
        });
        sku.estado_catalogo = 'ARCHIVADO';
        archivados += 1;
      }
      this.edicionesProducto.push({
        producto_id: productoId,
        campos: ['estado_catalogo'],
        antes: { estado_catalogo: producto.estado_catalogo },
        despues: { estado_catalogo: 'ARCHIVADO' },
        origen: 'archivo',
        creado_en: new Date().toISOString(),
      });
      producto.estado_catalogo = 'ARCHIVADO';
    }
    return {
      producto_id: productoId,
      estado_catalogo: 'ARCHIVADO',
      skus_archivados: archivados,
    };
  }

  async reactivarProducto(productoId: string): Promise<ProductoDetalleResponse['producto']> {
    const producto = this.productos.get(productoId);
    if (!producto) throw apiError('REFERENCIA_INEXISTENTE', 'producto inexistente');
    if (producto.categoria_id === null) {
      throw apiError('CONFLICTO', 'un producto ACTIVO exige categoria');
    }
    if (producto.estado_catalogo === 'BORRADOR') {
      throw apiError('CONFLICTO', 'un BORRADOR se promueve, no se reactiva');
    }
    if (producto.estado_catalogo !== 'ACTIVO') {
      this.edicionesProducto.push({
        producto_id: productoId,
        campos: ['estado_catalogo'],
        antes: { estado_catalogo: producto.estado_catalogo },
        despues: { estado_catalogo: 'ACTIVO' },
        origen: 'reactivacion',
        creado_en: new Date().toISOString(),
      });
      producto.estado_catalogo = 'ACTIVO';
    }
    return this.toProductoApi(producto);
  }

  async mergeProductos(
    productoId: string,
    fusionarIds: readonly string[],
  ): Promise<MergeProductosResponse> {
    const target = this.productos.get(productoId);
    if (!target) throw apiError('REFERENCIA_INEXISTENTE', 'producto destino inexistente');
    if (target.estado_catalogo === 'ARCHIVADO') throw apiError('PRODUCTO_ARCHIVADO');
    const sources = [...new Set(fusionarIds)].filter((id) => id !== productoId);
    let movidos = 0;
    const eliminados: string[] = [];

    for (const sourceId of sources) {
      const source = this.productos.get(sourceId);
      if (!source) throw apiError('REFERENCIA_INEXISTENTE', 'producto a fusionar inexistente');

      for (const sku of this.skus.values()) {
        if (sku.producto_id !== sourceId) continue;
        const previous = sku.producto_id;
        sku.producto_id = productoId;
        sku.nombre_producto = target.nombre;
        sku.categoria_id = target.categoria_id;
        if (sku.estado_catalogo === 'ACTIVO') {
          this.assertUniqueActive(sku.id, productoId, sku.atributos);
        }
        this.edicionesSku.push({
          sku_id: sku.id,
          campos: ['producto_id'],
          antes: { producto_id: previous },
          despues: { producto_id: productoId },
          origen: 'merge',
          creado_en: new Date().toISOString(),
        });
        movidos += 1;
      }

      const tieneSkus = [...this.skus.values()].some((sku) => sku.producto_id === sourceId);
      const tieneRefs = this.referencias.some((ref) => ref.sku_id && this.skus.get(ref.sku_id)?.producto_id === sourceId);
      if (!tieneSkus && !tieneRefs) {
        this.productos.delete(sourceId);
        eliminados.push(sourceId);
      }
    }

    this.edicionesProducto.push({
      producto_id: productoId,
      campos: ['skus'],
      antes: { fusionados: sources },
      despues: { producto_id: productoId },
      origen: 'merge',
      creado_en: new Date().toISOString(),
    });

    return { producto_id: productoId, skus_movidos: movidos, productos_eliminados: eliminados };
  }

  edicionesDe(skuId: string): SkuEdicionItem[] {
    return this.edicionesSku.filter((item) => item.sku_id === skuId);
  }

  historialDe(skuId: string): SkuEstadoCambio[] {
    return this.historialSku.filter((item) => item.sku_id === skuId);
  }

  edicionesDeProducto(productoId: string): SkuEdicionItem[] {
    return this.edicionesProducto.filter((item) => item.producto_id === productoId);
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
