import { HttpClient, HttpErrorResponse } from "@angular/common/http";
import { inject, Injectable } from "@angular/core";
import { firstValueFrom } from "rxjs";
import type {
  ApiErrorCode,
  ArchivarSkuResponse,
  CapturaResponse,
  CapturasListResponse,
  CatalogWriteResult,
  EnrolarInput,
  FeedbackResultado,
  FotoUploadResponse,
  LoteApi,
  LoteCreateResponse,
  LoteItemsResponse,
  LoteProgresoEvento,
  LoteTipo,
  MetricasLatenciaResponse,
  MovimientoResponse,
  PendientesResponse,
  ProductoDetalleResponse,
  PurgaReportApi,
  SkuFichaResponse,
  SkuListResponse,
} from "@stocky/shared";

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

/** Edición ligera del SKU (F5); los vectores y `codigo` no se editan. */
export interface SkuEdicionInput {
  precio?: number;
  costo_referencia?: number;
  color_hex?: string;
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
    return firstValueFrom(this.http.post<CapturaResponse>("/api/v1/capturas", form));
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
      this.http.post<LoteCreateResponse>("/api/v1/lotes", input),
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

  /** `POST /productos` y `POST /productos/:id/skus` devuelven `faltantes`. */
  async crearAlta(input: AltaInput): Promise<CatalogWriteResult> {
    const sku = {
      ...input.sku,
      foto_ids: input.fotoIds,
      ubicacion_nombres: input.ubicacionNombres,
    };
    if (input.productoId) {
      return firstValueFrom(
        this.http.post<CatalogWriteResult>(
          `/api/v1/productos/${input.productoId}/skus`,
          sku,
        ),
      );
    }
    const body = {
      nombre: input.nombre,
      ...(input.descripcion ? { descripcion: input.descripcion } : {}),
      ...(input.categoriaNombre ? { categoria_nombre: input.categoriaNombre } : {}),
      foto_ids: input.fotoIds,
      ubicacion_nombres: input.ubicacionNombres,
      sku,
    };
    return firstValueFrom(this.http.post<CatalogWriteResult>("/api/v1/productos", body));
  }
}
