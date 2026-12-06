import { HttpClient, HttpErrorResponse } from "@angular/common/http";
import { inject, Injectable } from "@angular/core";
import { firstValueFrom } from "rxjs";
import type {
  ActividadResponse,
  ApiErrorCode,
  ArchivarSkuResponse,
  AutoguardadoApi,
  AutoguardadoListResponse,
  CapturaResponse,
  CapturasListResponse,
  CatalogWriteResult,
  CategoriaApi,
  CategoriasResponse,
  DispositivosResponse,
  EnrolarInput,
  ExperienciaApi,
  FeedbackResultado,
  FotoUploadResponse,
  InvitacionResponse,
  LoteApi,
  LoteCreateResponse,
  LoteItemsResponse,
  LoteProgresoEvento,
  LoteTipo,
  MergeProductosResponse,
  MetricasLatenciaResponse,
  MovimientoResponse,
  NivelExperiencia,
  NivelHistorialResponse,
  PendientesResponse,
  PresetResponse,
  ProductoDetalleResponse,
  PurgaReportApi,
  SkuFichaResponse,
  SkuListResponse,
} from "@stocky/shared";

/** Identificador efímero de pestaña para el preset de experiencia (no es credencial). */
const PRESET_SESSION_KEY = "stocky-preset-session";

function presetSessionId(): string {
  try {
    const existente = sessionStorage.getItem(PRESET_SESSION_KEY);
    if (existente) return existente;
    const nuevo = crypto.randomUUID();
    sessionStorage.setItem(PRESET_SESSION_KEY, nuevo);
    return nuevo;
  } catch {
    return "sesion-local";
  }
}

/** Contrato de `POST /capturas` (multipart) desde el cliente. */
export interface IdentificarInput {
  photo: Blob;
  clientCapturaId: string;
  categoriaId?: string | null;
}

/** Contrato de `POST /capturas/:id/feedback`. `sku_id` ausente, nunca `null`. */
export interface FeedbackEnvio {
  resultado: FeedbackResultado;
  sku_id?: string;
  nota?: string;
}

export interface SesionActual {
  id: string;
  etiqueta: string;
  elevada_hasta: string | null;
  expira_en: string;
}

/** Verbo del libro de stock (F5). `ajuste` lleva su propio signo. */
export interface MovimientoInput {
  sku_id: string;
  tipo: "entrada" | "venta" | "merma" | "devolucion" | "ajuste";
  cantidad: number;
  client_movimiento_id: string;
  nota?: string;
  signo?: -1 | 1;
}

/**
 * Edición ligera del SKU (F5/F8); los vectores y `codigo` no se editan.
 * `foto_ids` solo añade imágenes a un BORRADOR; el servidor rechaza un ACTIVO.
 */
export interface SkuEdicionInput {
  precio?: number;
  costo_referencia?: number;
  color_hex?: string;
  atributos?: Record<string, string | number | boolean>;
  foto_ids?: string[];
}

/** Un ítem de lote ya subido: el lote no recibe binarios (00 §9). */
export interface LoteItemEnvio {
  client_item_id: string;
  payload: Record<string, unknown>;
}

/** Contrato de `POST /lotes`: `202` con `lote_id` y `total`. */
export interface LoteCreateInput {
  tipo: LoteTipo;
  client_lote_id: string;
  confirmado_en?: string;
  lote_origen_id?: string;
  items: LoteItemEnvio[];
}

/** Datos del formulario de alta; `productoId` convierte el envío en variante. */
export interface AltaInput {
  productoId?: string | null;
  nombre?: string;
  descripcion?: string;
  categoriaNombre?: string | null;
  fotoIds: string[];
  ubicacionNombres: string[];
  sku: {
    codigo?: string;
    atributos: Record<string, string | number | boolean>;
    precio?: number;
    costo_referencia?: number;
    color_hex?: string;
  };
}

const MENSAJES: Partial<Record<ApiErrorCode, string>> = {
  NO_AUTENTICADO: "Este aparato no tiene sesión activa. Canjea una invitación para empezar.",
  INVITACION_INVALIDA: "La invitación no es válida, ya se usó o expiró.",
  CREDENCIAL_INVALIDA: "El PIN no es correcto.",
  IMAGEN_INVALIDA: "La foto no tiene calidad suficiente. Toma otra con mejor luz y sin movimiento.",
  VISION_NO_DISPONIBLE: "El servicio de visión no está disponible. Intenta de nuevo en un momento.",
  VALIDACION: "La petición no es válida.",
  NO_ENCONTRADO: "No se encontró el recurso pedido.",
  ELEVACION_REQUERIDA: "Esta acción exige elevar la sesión con el PIN de administración.",
  NIVEL_INSUFICIENTE: "Tu nivel de experiencia todavía no habilita esta acción.",
};

function leerCodigo(body: unknown): ApiErrorCode | null {
  if (body && typeof body === "object" && "code" in body) {
    const code = (body as { code?: unknown }).code;
    if (typeof code === "string") return code as ApiErrorCode;
  }
  return null;
}

/** Fallo de red o de servicio caido: el elemento se encola y se reintenta. */
export function esFalloDeRed(error: unknown): boolean {
  return error instanceof HttpErrorResponse && error.status === 0;
}

/** Status y `code` estable de un error, tal como los consume la cola offline. */
export function detalleDeError(error: unknown): { status: number; code: string | null } {
  if (error instanceof HttpErrorResponse) {
    return { status: error.status, code: leerCodigo(error.error) };
  }
  return { status: 0, code: null };
}

/** Traduce el sobre de error del API (`code` + `request_id`) a texto de UI. */
export function mensajeDeError(error: unknown): string {
  if (error instanceof HttpErrorResponse) {
    if (error.status === 0) return "Sin conexión con el API. Revisa la red e intenta de nuevo.";
    const code = leerCodigo(error.error);
    const conocido = code ? MENSAJES[code] : undefined;
    if (conocido) return conocido;
    if (error.status === 401) return MENSAJES.NO_AUTENTICADO ?? "Sesión no válida.";
    if (error.status === 403) return "La sesión no tiene permiso para esta acción.";
    if (error.status === 422) return "El servidor rechazó los datos de la petición.";
    return `El API respondió ${error.status}.`;
  }
  return "Ocurrió un error inesperado.";
}

@Injectable({ providedIn: "root" })
export class StockyApi {
  private readonly http = inject(HttpClient);

  /** El servidor calcula `flags` con el preset de esta pestaña. */
  private presetHeaders(): { headers: Record<string, string> } {
    return { headers: { "x-session-id": presetSessionId() } };
  }

  async salud(): Promise<void> {
    await firstValueFrom(this.http.get("/health"));
  }

  /** `null` cuando el aparato no tiene sesión; cualquier otro fallo se propaga. */
  async sesion(): Promise<SesionActual | null> {
    try {
      const respuesta = await firstValueFrom(
        this.http.get<{ sesion: SesionActual }>("/api/v1/auth/sesion"),
      );
      return respuesta.sesion;
    } catch (error) {
      if (error instanceof HttpErrorResponse && error.status === 401) return null;
      throw error;
    }
  }

  /** Eleva la sesión 15 minutos para `/admin`, auditoría y purga (F7). */
  async elevar(pin: string): Promise<string | null> {
    const respuesta = await firstValueFrom(
      this.http.post<{ elevada_hasta: string | null }>("/api/v1/auth/elevar", { pin }),
    );
    return respuesta.elevada_hasta;
  }

  async enrolar(input: EnrolarInput): Promise<SesionActual> {
    const respuesta = await firstValueFrom(
      this.http.post<{ sesion: { id: string; etiqueta: string; expira_en: string } }>(
        "/api/v1/auth/enrolar",
        input,
      ),
    );
    // La elevación no existe al enrolar: solo la cookie de sesión.
    return { ...respuesta.sesion, elevada_hasta: null };
  }

  async identificar(input: IdentificarInput): Promise<CapturaResponse> {
    const form = new FormData();
    form.append("photo", input.photo, "captura.jpg");
    form.append("client_captura_id", input.clientCapturaId);
    if (input.categoriaId) form.append("categoria_id", input.categoriaId);
    return firstValueFrom(
      this.http.post<CapturaResponse>("/api/v1/capturas", form, this.presetHeaders()),
    );
  }

  /** Repite la búsqueda con el embedding persistido: no se reenvía la foto. */
  async drilldown(capturaId: string, categoriaId: string): Promise<CapturaResponse> {
    return firstValueFrom(
      this.http.post<CapturaResponse>(`/api/v1/capturas/${capturaId}/drilldown`, {
        categoria_id: categoriaId,
      }),
    );
  }

  async feedback(capturaId: string, body: FeedbackEnvio): Promise<void> {
    const envio: Record<string, string> = { resultado: body.resultado };
    if (body.sku_id) envio.sku_id = body.sku_id;
    if (body.nota) envio.nota = body.nota;
    await firstValueFrom(
      this.http.post(`/api/v1/capturas/${capturaId}/feedback`, envio),
    );
  }

  /** `POST /fotos`: la foto nace en `tmp/` y devuelve su `foto_id` (F4). */
  async subirFoto(photo: Blob): Promise<FotoUploadResponse> {
    const form = new FormData();
    form.append("photo", photo, "alta.jpg");
    return firstValueFrom(this.http.post<FotoUploadResponse>("/api/v1/fotos", form));
  }

  /** `POST /movimientos`: idempotente por `client_movimiento_id` (F5). */
  async registrarMovimiento(input: MovimientoInput): Promise<MovimientoResponse> {
    return firstValueFrom(
      this.http.post<MovimientoResponse>("/api/v1/movimientos", input),
    );
  }

  /** Ficha con stock derivado, movimientos e historial (F5). */
  async fichaSku(skuId: string): Promise<SkuFichaResponse> {
    return firstValueFrom(this.http.get<SkuFichaResponse>(`/api/v1/skus/${skuId}`));
  }

  async listarSkus(query: { q?: string; estado_catalogo?: string }): Promise<SkuListResponse> {
    const params = new URLSearchParams();
    if (query.q) params.set("q", query.q);
    if (query.estado_catalogo) params.set("estado_catalogo", query.estado_catalogo);
    const suffix = params.toString();
    return firstValueFrom(
      this.http.get<SkuListResponse>(`/api/v1/skus${suffix ? `?${suffix}` : ""}`),
    );
  }

  async producto(productoId: string): Promise<ProductoDetalleResponse> {
    return firstValueFrom(
      this.http.get<ProductoDetalleResponse>(`/api/v1/productos/${productoId}`),
    );
  }

  /** Edición ligera elevada; el servidor responde `IDENTITY_IMMUTABLE` si no aplica. */
  async editarSku(
    skuId: string,
    input: SkuEdicionInput,
  ): Promise<{ sku_id: string; estado_catalogo: string; faltantes: string[] }> {
    return firstValueFrom(
      this.http.patch<{ sku_id: string; estado_catalogo: string; faltantes: string[] }>(
        `/api/v1/skus/${skuId}`,
        input,
      ),
    );
  }

  async archivarSku(skuId: string): Promise<ArchivarSkuResponse> {
    return firstValueFrom(
      this.http.post<ArchivarSkuResponse>(`/api/v1/skus/${skuId}/archivar`, {}),
    );
  }

  // -------------------------------------------------------------------------
  // Lotes (F6.5)
  // -------------------------------------------------------------------------

  /** Encola un lote entero en una sola peticion; responde `202`. */
  async crearLote(input: LoteCreateInput): Promise<LoteCreateResponse> {
    return firstValueFrom(
      this.http.post<LoteCreateResponse>("/api/v1/lotes", input, this.presetHeaders()),
    );
  }

  /** Respaldo de polling cuando el stream SSE se corta (D12). */
  async lote(loteId: string): Promise<LoteApi> {
    const respuesta = await firstValueFrom(
      this.http.get<{ lote: LoteApi }>(`/api/v1/lotes/${loteId}`),
    );
    return respuesta.lote;
  }

  async loteItems(loteId: string): Promise<LoteItemsResponse> {
    return firstValueFrom(
      this.http.get<LoteItemsResponse>(`/api/v1/lotes/${loteId}/items`),
    );
  }

  /**
   * `GET /lotes/:id/eventos` con la misma cookie: `EventSource` la envia sola
   * y ningun secreto viaja en la URL (D25).
   */
  eventosLote(loteId: string, alEvento: (evento: LoteProgresoEvento) => void): EventSource {
    const fuente = new EventSource(`/api/v1/lotes/${loteId}/eventos`, {
      withCredentials: true,
    });
    fuente.addEventListener("lote", (evento) => {
      try {
        alEvento(JSON.parse((evento as MessageEvent<string>).data) as LoteProgresoEvento);
      } catch {
        // Un evento ilegible no rompe el seguimiento: el polling lo respalda.
      }
    });
    return fuente;
  }

  // -------------------------------------------------------------------------
  // Auditoría, pendientes y operación (F7)
  // -------------------------------------------------------------------------

  /** `GET /capturas` elevado: auditoría con Top-12 por nivel y latencias. */
  async listarCapturas(query: {
    limit?: number;
    decision?: string;
    salida?: string;
    motivo?: string;
  }): Promise<CapturasListResponse> {
    const params = new URLSearchParams();
    if (query.limit) params.set("limit", String(query.limit));
    if (query.decision) params.set("decision", query.decision);
    if (query.salida) params.set("salida", query.salida);
    if (query.motivo) params.set("motivo", query.motivo);
    const suffix = params.toString();
    return firstValueFrom(
      this.http.get<CapturasListResponse>(`/api/v1/capturas${suffix ? `?${suffix}` : ""}`),
    );
  }

  /** Cola de triage: capturas derivadas con antigüedad y medios retirados. */
  async pendientes(): Promise<PendientesResponse> {
    return firstValueFrom(
      this.http.get<PendientesResponse>("/api/v1/capturas?pendientes=1"),
    );
  }

  async metricasLatencia(): Promise<MetricasLatenciaResponse> {
    return firstValueFrom(
      this.http.get<MetricasLatenciaResponse>("/api/v1/metrics/latencies"),
    );
  }

  /** Barrido elevado; `informe` no escribe nada. */
  async purgar(modo: "informe" | "aplicar"): Promise<PurgaReportApi> {
    return firstValueFrom(
      this.http.post<PurgaReportApi>("/api/v1/maintenance/purge", { modo }),
    );
  }

  // -------------------------------------------------------------------------
  // Niveles de experiencia y administración (F8)
  // -------------------------------------------------------------------------

  async experiencia(): Promise<ExperienciaApi> {
    return firstValueFrom(
      this.http.get<ExperienciaApi>("/api/v1/experience", this.presetHeaders()),
    );
  }

  /** Cambia el nivel persistente; exige sesión elevada. */
  async cambiarNivel(nivel: NivelExperiencia, nota?: string): Promise<ExperienciaApi> {
    return firstValueFrom(
      this.http.put<ExperienciaApi>(
        "/api/v1/experience",
        nota ? { nivel, nota } : { nivel },
        this.presetHeaders(),
      ),
    );
  }

  /** El preset de pestaña no cambia el nivel persistente ni el historial. */
  async fijarPreset(nivel: NivelExperiencia): Promise<PresetResponse> {
    return firstValueFrom(
      this.http.put<PresetResponse>(
        "/api/v1/experience/preset",
        { nivel },
        this.presetHeaders(),
      ),
    );
  }

  async historialNivel(): Promise<NivelHistorialResponse> {
    return firstValueFrom(
      this.http.get<NivelHistorialResponse>("/api/v1/experience/history"),
    );
  }

  async registrarActividad(input: {
    altas?: number;
    capturas?: number;
    consultas?: number;
    correcciones?: number;
  }): Promise<ActividadResponse> {
    return firstValueFrom(
      this.http.post<ActividadResponse>(
        "/api/v1/experience/activity",
        input,
        this.presetHeaders(),
      ),
    );
  }

  async autoguardados(): Promise<AutoguardadoListResponse> {
    return firstValueFrom(this.http.get<AutoguardadoListResponse>("/api/v1/autoguardados"));
  }

  async crearAutoguardado(
    payload: Record<string, unknown>,
    fotoIds: string[],
  ): Promise<{ autoguardado: AutoguardadoApi }> {
    return firstValueFrom(
      this.http.post<{ autoguardado: AutoguardadoApi }>("/api/v1/autoguardados", {
        payload,
        foto_ids: fotoIds,
      }),
    );
  }

  async actualizarAutoguardado(
    id: string,
    patch: Partial<Pick<AutoguardadoApi, "payload" | "foto_ids" | "estado">>,
  ): Promise<{ autoguardado: AutoguardadoApi }> {
    return firstValueFrom(
      this.http.patch<{ autoguardado: AutoguardadoApi }>(
        `/api/v1/autoguardados/${id}`,
        patch,
      ),
    );
  }

  async borrarAutoguardado(id: string): Promise<void> {
    await firstValueFrom(this.http.delete(`/api/v1/autoguardados/${id}`));
  }

  /** Fusionar exige elevación y deja un solo padre con las variantes. */
  async mergeProductos(
    productoId: string,
    fusionarIds: string[],
  ): Promise<MergeProductosResponse> {
    return firstValueFrom(
      this.http.post<MergeProductosResponse>(`/api/v1/productos/${productoId}/merge`, {
        fusionar_ids: fusionarIds,
      }),
    );
  }

  /** Promover es la única vía a `ACTIVO` y va con sesión de dispositivo. */
  async promoverSku(skuId: string): Promise<CatalogWriteResult> {
    return firstValueFrom(
      this.http.post<CatalogWriteResult>(`/api/v1/skus/${skuId}/promover`, {}),
    );
  }

  async dispositivos(): Promise<DispositivosResponse> {
    return firstValueFrom(this.http.get<DispositivosResponse>("/api/v1/auth/dispositivos"));
  }

  async crearInvitacion(etiqueta: string): Promise<InvitacionResponse> {
    return firstValueFrom(
      this.http.post<InvitacionResponse>("/api/v1/auth/invitaciones", { etiqueta }),
    );
  }

  async revocarDispositivo(id: string): Promise<void> {
    await firstValueFrom(this.http.delete(`/api/v1/auth/dispositivos/${id}`));
  }

  /** Categorías operativas existentes; la default `por-definir` siempre está. */
  async categorias(): Promise<CategoriasResponse> {
    return firstValueFrom(this.http.get<CategoriasResponse>("/api/v1/categorias"));
  }

  /**
   * Alta con la promoción automática del servidor: si no falta nada la pieza
   * queda `ACTIVO`; si falta algo, `BORRADOR` con `faltantes`. Con `productoId`
   * el envío crea una variante del modelo identificado.
   */
  async crearAlta(input: AltaInput): Promise<CatalogWriteResult> {
    if (input.productoId) {
      return firstValueFrom(
        this.http.post<CatalogWriteResult>(
          `/api/v1/productos/${input.productoId}/skus`,
          skuDeAlta(input),
        ),
      );
    }
    return firstValueFrom(
      this.http.post<CatalogWriteResult>("/api/v1/productos", cuerpoDeAlta(input)),
    );
  }

  /**
   * Alta en borradores: mismo contrato, promoción desactivada en el servidor.
   * Una pieza completa también queda `BORRADOR`, lista para promover después.
   */
  async crearAltaBorrador(input: AltaInput): Promise<CatalogWriteResult> {
    if (input.productoId) {
      // Una variante no tiene puerta de borrador: nace BORRADOR si falta algo.
      return this.crearAlta(input);
    }
    return firstValueFrom(
      this.http.post<CatalogWriteResult>("/api/v1/productos/borrador", cuerpoDeAlta(input)),
    );
  }
}

/** Payload de una variante: `POST /productos/:id/skus` recibe el SKU en la raíz. */
function skuDeAlta(input: AltaInput): Record<string, unknown> {
  return {
    ...input.sku,
    foto_ids: input.fotoIds,
    ubicacion_nombres: input.ubicacionNombres,
  };
}

/** Payload de un alta nueva; el destino lo decide la URL, no el cuerpo. */
function cuerpoDeAlta(input: AltaInput): Record<string, unknown> {
  return {
    nombre: input.nombre,
    ...(input.descripcion ? { descripcion: input.descripcion } : {}),
    ...(input.categoriaNombre ? { categoria_nombre: input.categoriaNombre } : {}),
    foto_ids: input.fotoIds,
    ubicacion_nombres: input.ubicacionNombres,
    sku: { ...input.sku, foto_ids: input.fotoIds, ubicacion_nombres: input.ubicacionNombres },
  };
}
