import { computed, inject, Injectable, signal } from "@angular/core";
import {
  DEFAULT_LOTE_MAX_ITEMS,
  accionBandeja as accionBandejaPorTope,
  clasificarFalloCola,
  contarCola,
  debeSincronizarse,
  puedeAgregarABandeja,
  trasFallo,
  type CapturaResponse,
  type FeedbackResultado,
  type Flags,
  type LoteItemApi,
  type LoteProgresoEvento,
} from "@stocky/shared";
import {
  StockyApi,
  detalleDeError,
  mensajeDeError,
  type MovimientoInput,
} from "../api";
import { clientLoteIdPara } from "../foto";
import {
  actualizarEntrada,
  eliminarEntrada,
  eliminarResultado,
  escribirMeta,
  guardarEntrada,
  guardarResultado,
  leerMeta,
  listarCola,
  listarResultados,
  nuevaEntrada,
  type EntradaAlmacenada,
} from "./cola";

export type ResultadoBandeja = "agregado" | "tope" | "error";

/**
 * Cola offline de la app (F6).
 *
 * Tres tipos comparten el mismo almacen: captura pendiente, movimiento
 * pendiente y foto de Bandeja. La sincronizacion es estrictamente secuencial
 * (`sin paralelismo por elemento`) y reutiliza el `client_*_id` guardado, de
 * modo que repetir un envio no duplica filas en el servidor.
 */
@Injectable({ providedIn: "root" })
export class ColaOffline {
  private readonly api = inject(StockyApi);

  private inicio: Promise<void> | null = null;
  private ciclo: Promise<void> | null = null;
  private temporizador: ReturnType<typeof setTimeout> | null = null;

  readonly entradas = signal<EntradaAlmacenada[]>([]);
  readonly resultados = signal<CapturaResponse[]>([]);
  readonly sincronizando = signal(false);
  readonly puedeLote = signal(false);
  readonly aviso = signal<string | null>(null);
  /** Progreso del ultimo lote seguido por SSE o por polling de respaldo (D12). */
  readonly progreso = signal<LoteProgresoEvento | null>(null);
  /** Cola de revision: lo que produjo el lote de capturas, antes de confirmar. */
  readonly revision = signal<{ lote_id: string; items: LoteItemApi[] } | null>(null);

  private fuente: EventSource | null = null;

  /** Mismo numero que acepta el servidor, tomado de `shared` (00 §1.3). */
  readonly topeBandeja = DEFAULT_LOTE_MAX_ITEMS;

  readonly pendientes = computed(() =>
    this.entradas().filter((entrada) => entrada.tipo !== "bandeja" && entrada.estado === "pending"),
  );

  readonly fallidos = computed(() =>
    this.entradas().filter((entrada) => entrada.tipo !== "bandeja" && entrada.estado === "failed"),
  );

  readonly bandeja = computed(() => this.entradas().filter((entrada) => entrada.tipo === "bandeja"));

  readonly conteo = computed(() => contarCola(this.entradas()));

  readonly accionBandeja = computed(() =>
    accionBandejaPorTope(this.bandeja().length, this.topeBandeja),
  );

  async iniciar(): Promise<void> {
    if (this.inicio) return this.inicio;
    this.inicio = this.arrancar();
    return this.inicio;
  }

  private async arrancar(): Promise<void> {
    // Un cierre a mitad de envio deja fotos en `en_lote`; al reabrir vuelven a
    // `capturada` para poder reenviarse con el mismo `client_item_id`.
    await this.normalizarBandeja();
    await this.recargar();
    this.puedeLote.set(await leerMeta<boolean>("puede_lote", false));

    if (typeof window !== "undefined") {
      // Reintento al recuperar red o foco: nunca hay un temporizador propio.
      window.addEventListener("online", () => void this.sincronizar());
      window.addEventListener("focus", () => void this.sincronizar());
    }
    void this.sincronizar();
  }

  private async normalizarBandeja(): Promise<void> {
    try {
      const atascadas = (await listarCola()).filter(
        (entrada) => entrada.tipo === "bandeja" && entrada.estado_bandeja === "en_lote",
      );
      for (const entrada of atascadas) {
        await actualizarEntrada(entrada.id, { estado_bandeja: "capturada" });
      }
    } catch {
      // Sin IndexedDB no hay nada que normalizar.
    }
  }

  private async recargar(): Promise<void> {
    try {
      this.entradas.set(await listarCola());
      this.resultados.set(await listarResultados());
    } catch {
      // IndexedDB no disponible: la app sigue funcionando en linea.
    }
  }

  /** El nivel no recorta `metricas`; solo cambia `flags` (D29). */
  async registrarFlags(flags: Flags): Promise<void> {
    if (this.puedeLote() === flags.puede_lote) return;
    this.puedeLote.set(flags.puede_lote);
    try {
      await escribirMeta("puede_lote", flags.puede_lote);
    } catch {
      // La capacidad ya se aplico en memoria; el fallo no bloquea la app.
    }
  }

  // -------------------------------------------------------------------------
  // Alta en la cola
  // -------------------------------------------------------------------------

  async encolarCaptura(
    foto: Blob,
    clientCapturaId: string,
    categoriaId: string | null = null,
  ): Promise<boolean> {
    return this.guardar(
      nuevaEntrada({ id: clientCapturaId, tipo: "captura", foto, categoriaId }),
      "La foto quedo en la cola y se identificara al volver la red.",
    );
  }

  async encolarMovimiento(payload: MovimientoInput): Promise<boolean> {
    return this.guardar(
      nuevaEntrada({
        id: payload.client_movimiento_id,
        tipo: "movimiento",
        payload: payload as unknown as Record<string, unknown>,
      }),
      "El movimiento quedo en la cola y se registrara al volver la red.",
    );
  }

  private async guardar(entrada: EntradaAlmacenada, mensaje: string): Promise<boolean> {
    try {
      const guardado = await guardarEntrada(entrada);
      await this.recargar();
      this.aviso.set(
        guardado.cuotaLiberada
          ? `${mensaje} La cuota local estaba llena: se descarto el pendiente mas antiguo.`
          : mensaje,
      );
      void this.sincronizar();
      return true;
    } catch {
      this.aviso.set("No se pudo guardar en la cola local de este aparato.");
      return false;
    }
  }

  /** D31: la Bandeja solo se libera por accion explicita o por item resuelto. */
  async descartar(id: string): Promise<void> {
    try {
      await eliminarEntrada(id);
      await this.recargar();
      this.aviso.set("Elemento descartado de la cola local.");
    } catch {
      this.aviso.set("No se pudo descartar el elemento.");
    }
  }

  /** Descarte de una seleccion multiple de la Bandeja, con confirmacion en UI. */
  async descartarVarias(ids: readonly string[]): Promise<void> {
    if (ids.length === 0) return;
    try {
      for (const id of ids) await eliminarEntrada(id);
      await this.recargar();
      this.aviso.set(
        ids.length === 1 ? "Foto descartada de la Bandeja." : `${ids.length} fotos descartadas de la Bandeja.`,
      );
    } catch {
      this.aviso.set("No se pudieron descartar las fotos.");
    }
  }

  async olvidarResultado(capturaId: string): Promise<void> {
    try {
      await eliminarResultado(capturaId);
      await this.recargar();
    } catch {
      // El resultado es comodidad; no se bloquea la app por el.
    }
  }

  // -------------------------------------------------------------------------
  // Bandeja
  // -------------------------------------------------------------------------

  async agregarABandeja(
    foto: Blob,
    clientItemId: string,
    categoriaId: string | null = null,
  ): Promise<ResultadoBandeja> {
    if (!puedeAgregarABandeja(this.bandeja().length, this.topeBandeja)) {
      this.aviso.set(
        `La Bandeja llego a su tope de ${this.topeBandeja}: envia o descarta una foto.`,
      );
      return "tope";
    }
    try {
      const guardado = await guardarEntrada(
        nuevaEntrada({
          id: clientItemId,
          tipo: "bandeja",
          estadoBandeja: "capturada",
          foto,
          categoriaId,
        }),
      );
      await this.recargar();
      if (guardado.cuotaLiberada) {
        this.aviso.set(
          "La cuota local estaba llena: se descarto el pendiente mas antiguo; la foto de la Bandeja se conservo.",
        );
      }
      return "agregado";
    } catch {
      this.aviso.set("No se pudo guardar la foto en la Bandeja.");
      return "error";
    }
  }

  /**
   * F6.5: la Bandeja se resuelve con un solo `POST /lotes`. Primero sube cada
   * foto (`POST /fotos`, que nace en `tmp/`), luego encola el lote y sigue el
   * progreso por SSE con `GET /lotes/:id` como respaldo. La foto se libera
   * cuando su item queda `OK` u `OMITIDO`; un `ERROR` la conserva (D31).
   */
  async enviarBandeja(ids?: readonly string[]): Promise<void> {
    if (this.sincronizando()) return;
    const seleccion = ids && ids.length > 0 ? new Set(ids) : null;
    const fotos = this.bandeja().filter(
      (entrada) =>
        (seleccion === null || seleccion.has(entrada.id)) &&
        entrada.estado_bandeja !== "en_lote" &&
        entrada.estado !== "failed" &&
        entrada.foto,
    );
    if (fotos.length === 0) {
      this.aviso.set("La Bandeja no tiene fotos pendientes de enviar.");
      return;
    }

    this.sincronizando.set(true);
    const subidas: { entrada: EntradaAlmacenada; fotoId: string }[] = [];
    try {
      for (const entrada of fotos) {
        await actualizarEntrada(entrada.id, { estado_bandeja: "en_lote" });
        await this.recargar();
        try {
          const subida = await this.api.subirFoto(entrada.foto as Blob);
          subidas.push({ entrada, fotoId: subida.foto_id });
        } catch (error) {
          await this.devolverACapturada(entrada, error);
        }
        await this.recargar();
      }

      if (subidas.length === 0) {
        this.aviso.set("No se pudo subir ninguna foto; siguen en la Bandeja.");
        return;
      }

      const items = subidas.map(({ entrada, fotoId }) => ({
        client_item_id: entrada.id,
        payload: {
          foto_id: fotoId,
          ...(entrada.categoria_id ? { categoria_id: entrada.categoria_id } : {}),
        },
      }));
      // I19: el mismo contenido produce el mismo `client_lote_id`.
      const lote = await this.api.crearLote({
        tipo: "capturas",
        client_lote_id: clientLoteIdPara(subidas.map(({ entrada }) => entrada.id)),
        items,
      });
      this.progreso.set({
        lote_id: lote.lote_id,
        estado: lote.estado,
        total: lote.total,
        procesados: 0,
        exitosos: 0,
        fallidos: 0,
        actualizado_en: new Date().toISOString(),
      });
      this.aviso.set(`Lote encolado con ${lote.total} fotos. Procesando en segundo plano.`);
      this.seguirLote(lote.lote_id, true);
    } catch (error) {
      // Sin respuesta del lote: las fotos vuelven a `capturada` para reintentar.
      for (const { entrada } of subidas) await this.devolverACapturada(entrada, error);
      this.aviso.set(mensajeDeError(error));
    } finally {
      this.sincronizando.set(false);
      await this.recargar();
    }
  }

  private async devolverACapturada(entrada: EntradaAlmacenada, error: unknown): Promise<void> {
    const { status, code } = detalleDeError(error);
    const resultado = clasificarFalloCola(status, code);
    const transicion = trasFallo(entrada, resultado, new Date());
    await actualizarEntrada(entrada.id, {
      estado_bandeja: "capturada",
      estado: transicion.estado,
      intentos: transicion.intentos,
      proximo_intento_en: transicion.proximo_intento_en,
      ultimo_error: mensajeDeError(error),
    });
  }

  /** Escucha el progreso: SSE primero y `GET /lotes/:id` si el stream falla. */
  private seguirLote(loteId: string, revisarCapturas: boolean): void {
    this.cerrarFuente();
    let terminado = false;
    const cerrar = (): void => {
      terminado = true;
      this.cerrarFuente();
    };
    const fuente = this.api.eventosLote(loteId, (evento) => {
      this.progreso.set(evento);
      if (this.esTerminal(evento.estado)) {
        cerrar();
        void this.liquidarLote(evento, revisarCapturas);
      }
    });
    this.fuente = fuente;
    fuente.onerror = () => {
      // Stream cortado: el respaldo de polling entrega el mismo estado (D12).
      fuente.close();
      if (this.fuente === fuente) this.fuente = null;
      if (!terminado) void this.respaldoPoll(loteId, revisarCapturas);
    };
  }

  private cerrarFuente(): void {
    this.fuente?.close();
    this.fuente = null;
  }

  private esTerminal(estado: string): boolean {
    return ["COMPLETADO", "PARCIAL", "FALLIDO", "CANCELADO"].includes(estado);
  }

  private async respaldoPoll(loteId: string, revisarCapturas: boolean): Promise<void> {
    for (let intento = 0; intento < 40; intento += 1) {
      try {
        const lote = await this.api.lote(loteId);
        const evento: LoteProgresoEvento = {
          lote_id: lote.id,
          estado: lote.estado,
          total: lote.total,
          procesados: lote.procesados,
          exitosos: lote.exitosos,
          fallidos: lote.fallidos,
          actualizado_en: lote.actualizado_en,
        };
        this.progreso.set(evento);
        if (this.esTerminal(lote.estado)) {
          await this.liquidarLote(evento, revisarCapturas);
          return;
        }
      } catch {
        // El respaldo tambien puede fallar sin red; se reintenta con espera.
      }
      await new Promise((resolve) => setTimeout(resolve, 1_500));
    }
  }

  /** Libera las fotos resueltas y arma la cola de revision del lote. */
  private async liquidarLote(
    evento: LoteProgresoEvento,
    revisarCapturas: boolean,
  ): Promise<void> {
    try {
      const { items } = await this.api.loteItems(evento.lote_id);
      const revisables: LoteItemApi[] = [];
      for (const item of items) {
        const entrada = this.bandeja().find((candidata) => candidata.id === item.client_item_id);
        if (entrada) {
          if (item.estado === "OK" || item.estado === "OMITIDO") {
            const resultado = item.resultado as Partial<CapturaResponse> | null;
            if (resultado && typeof resultado.captura_id === "string") {
              await guardarResultado(resultado as CapturaResponse);
            }
            await eliminarEntrada(entrada.id);
          } else if (item.estado === "ERROR") {
            await actualizarEntrada(entrada.id, {
              estado_bandeja: "capturada",
              estado: "failed",
              ultimo_error: item.error_code ?? "ERROR",
            });
          }
        }
        // Un item de capturas no lleva `operacion`; los de efectos si.
        if (item.estado === "OK" && item.operacion === null) revisables.push(item);
      }
      await this.recargar();

      if (revisarCapturas && revisables.length > 0) {
        this.revision.set({ lote_id: evento.lote_id, items: revisables });
        this.aviso.set(
          `Lote ${evento.estado}: ${evento.exitosos} de ${evento.total}. Revisa y confirma los efectos.`,
        );
      } else {
        this.aviso.set(`Lote ${evento.estado}: ${evento.exitosos} de ${evento.total}.`);
      }
    } catch {
      this.aviso.set("El lote termino, pero no se pudo leer su detalle. Reintenta al volver la red.");
    }
  }

  /**
   * El lote de efectos solo se crea al confirmar la revision: capturas produce
   * propuestas, efectos es el segundo lote y el unico que escribe (I20).
   */
  async aplicarRevision(
    decisiones: readonly { captura_id: string; resultado: FeedbackResultado }[],
  ): Promise<void> {
    const revision = this.revision();
    if (!revision) return;
    const validas = decisiones.filter((decision) => decision.captura_id);
    if (validas.length === 0) {
      this.revision.set(null);
      return;
    }
    const items = validas.map((decision, indice) => ({
      client_item_id: `fb-${revision.lote_id.slice(0, 8)}-${indice}`,
      payload: {
        operacion: "feedback",
        captura_id: decision.captura_id,
        resultado: decision.resultado,
      },
    }));

    this.sincronizando.set(true);
    try {
      const lote = await this.api.crearLote({
        tipo: "efectos",
        client_lote_id: clientLoteIdPara([revision.lote_id, ...validas.map((d) => d.captura_id)]),
        confirmado_en: new Date().toISOString(),
        lote_origen_id: revision.lote_id,
        items,
      });
      this.revision.set(null);
      this.aviso.set(`Lote de efectos encolado (${lote.total} items).`);
      this.seguirLote(lote.lote_id, false);
    } catch (error) {
      this.aviso.set(mensajeDeError(error));
    } finally {
      this.sincronizando.set(false);
    }
  }

  limpiarRevision(): void {
    this.revision.set(null);
  }

  // -------------------------------------------------------------------------
  // Sincronizacion secuencial
  // -------------------------------------------------------------------------

  sincronizar(): Promise<void> {
    if (!this.ciclo) {
      this.ciclo = this.ejecutar().finally(() => {
        this.ciclo = null;
      });
    }
    return this.ciclo;
  }

  private async ejecutar(): Promise<void> {
    if (this.sincronizando()) return;
    this.sincronizando.set(true);
    try {
      const ahora = new Date();
      const pendientes = this.entradas().filter(
        (entrada) => entrada.tipo !== "bandeja" && debeSincronizarse(entrada, ahora),
      );
      for (const entrada of pendientes) {
        await this.procesar(entrada);
      }
    } finally {
      this.sincronizando.set(false);
      await this.recargar();
      this.programarReintento();
    }
  }

  /**
   * Un `online` solo avisa una vez; si el backoff dejo un pendiente para mas
   * tarde, se programa su unico reintento. Nunca corre en paralelo con otro.
   */
  private programarReintento(): void {
    if (this.temporizador) {
      clearTimeout(this.temporizador);
      this.temporizador = null;
    }
    const proximos = this.entradas()
      .filter(
        (entrada) =>
          entrada.tipo !== "bandeja" && entrada.estado === "pending" && entrada.proximo_intento_en,
      )
      .map((entrada) => Date.parse(entrada.proximo_intento_en as string))
      .filter((ms) => !Number.isNaN(ms));
    if (proximos.length === 0) return;

    const espera = Math.max(0, Math.min(...proximos) - Date.now());
    this.temporizador = setTimeout(() => {
      this.temporizador = null;
      void this.sincronizar();
    }, espera);
  }

  private async procesar(entrada: EntradaAlmacenada): Promise<void> {
    try {
      if (entrada.tipo === "captura") {
        if (!entrada.foto) throw new Error("captura sin foto");
        const respuesta = await this.api.identificar({
          photo: entrada.foto,
          clientCapturaId: entrada.id,
          categoriaId: entrada.categoria_id ?? null,
        });
        await guardarResultado(respuesta);
        await this.registrarFlags(respuesta.flags);
      } else {
        await this.api.registrarMovimiento(entrada.payload as unknown as MovimientoInput);
      }
      await eliminarEntrada(entrada.id);
    } catch (error) {
      const { status, code } = detalleDeError(error);
      const resultado = clasificarFalloCola(status, code);
      const transicion = trasFallo(entrada, resultado, new Date());
      await actualizarEntrada(entrada.id, {
        estado: transicion.estado,
        intentos: transicion.intentos,
        proximo_intento_en: transicion.proximo_intento_en,
        ultimo_error: mensajeDeError(error),
      });
    }
    await this.recargar();
  }
}
