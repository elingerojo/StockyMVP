import { ChangeDetectionStrategy, Component, computed, inject, signal } from "@angular/core";
import { categoriaSugerida, type CapturaResponse } from "@stocky/shared";
import { StockyApi, esFalloDeRed, mensajeDeError, type SesionActual } from "./api";
import { AdminComponent } from "./admin.component";
import {
  AltaComponent,
  etiquetaDeFaltante,
  type AltaGuardadaEvento,
  type ModoAlta,
} from "./alta.component";
import { AuditoriaComponent } from "./auditoria.component";
import { AvisoPrivacidadComponent } from "./aviso-privacidad.component";
import { BorradoresComponent } from "./borradores.component";
import { BandejaComponent } from "./bandeja.component";
import { ColaComponent } from "./cola.component";
import { FichaComponent } from "./ficha.component";
import { comprimirFoto, nuevoClientCapturaId } from "./foto";
import { cuerpoDeEnrolar, leerTokenDeFragmento } from "./invitacion";
import { NivelActual } from "./nivel";
import { ColaOffline } from "./offline/cola-offline.service";
import { ResultadoComponent } from "./resultado.component";
import { RevisionComponent, type DecisionRevision } from "./revision.component";

type ApiEstado = "sin-probar" | "ok" | "error";

/**
 * PWA del operador. Identifica una pieza con `POST /capturas` y muestra la
 * pantalla de resultado conmutada por `salida`. Desde F6 una captura o un
 * movimiento sin red se encolan en IndexedDB, y con `puede_lote` la captura
 * puede ir a la Bandeja sin esperar la decision.
 */
@Component({
  selector: "app-root",
  standalone: true,
  imports: [
    ResultadoComponent,
    AltaComponent,
    FichaComponent,
    ColaComponent,
    BandejaComponent,
    RevisionComponent,
    AuditoriaComponent,
    BorradoresComponent,
    AdminComponent,
    AvisoPrivacidadComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <main class="mx-auto flex min-h-dvh w-full max-w-md flex-col gap-6 px-5 py-8">
      <header class="flex items-end justify-between gap-3">
        <div class="flex flex-col gap-1">
          <h1 class="text-2xl font-semibold tracking-tight">StockyApp</h1>
          <p class="text-sm text-slate-400">Identificar, no buscar. La app propone, tú confirmas.</p>
        </div>
        <span
          class="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-slate-900 px-2 py-1 text-[11px] text-slate-400"
        >
          <span class="size-1.5 rounded-full" [class]="colorApi()" aria-hidden="true"></span>
          {{ textoApi() }}
        </span>
      </header>

      @if (invitacion(); as token) {
        <section class="rounded-xl border border-emerald-700/60 bg-emerald-950/40 p-4">
          <h2 class="text-xs font-medium uppercase tracking-wider text-emerald-300">
            Invitación detectada
          </h2>
          <p class="mt-2 text-sm text-emerald-100">
            Enrola este aparato para trabajar con el catálogo. El token ya salió de la barra de
            direcciones y no se guarda.
          </p>
          <label class="mt-3 flex flex-col gap-1 text-xs text-emerald-200">
            Etiqueta del aparato
            <input
              type="text"
              maxlength="80"
              [value]="etiqueta()"
              (input)="cambiarEtiqueta($event)"
              class="rounded-lg border border-emerald-800 bg-slate-950/60 px-3 py-2 text-sm text-slate-100"
            />
          </label>
          <button
            type="button"
            (click)="enrolar()"
            [disabled]="enrolando()"
            class="mt-3 w-full rounded-lg bg-emerald-500 px-4 py-2 text-sm font-medium text-emerald-950 disabled:opacity-50"
          >
            {{ enrolando() ? "Enrolando..." : "Enrolar este aparato" }}
          </button>
          <p class="mt-2 text-[11px] text-emerald-300/70">
            La invitación es de un solo uso y vive 72 horas.
          </p>
        </section>
      }

      @if (mensaje(); as texto) {
        <p
          class="rounded-lg border border-rose-800/60 bg-rose-950/40 p-3 text-sm text-rose-200"
          role="alert"
        >
          {{ texto }}
        </p>
      }

      @if (cola.aviso(); as texto) {
        <p
          class="flex items-start justify-between gap-3 rounded-lg border border-sky-800/60 bg-sky-950/40 p-3 text-sm text-sky-200"
          role="status"
        >
          <span>{{ texto }}</span>
          <button
            type="button"
            (click)="cola.aviso.set(null)"
            class="shrink-0 text-xs text-sky-400 hover:text-sky-200"
            aria-label="Cerrar aviso"
          >
            Cerrar
          </button>
        </p>
      }

      @if (cola.conteo().totalPendiente > 0 || cola.conteo().fallidos > 0) {
        <app-cola
          [entradas]="pendientesDeCola()"
          [sincronizando]="cola.sincronizando()"
          (descartar)="descartarDeCola($event)"
          (sincronizar)="sincronizarCola()"
        />
      }

      @if (!sesionLista()) {
        <p class="text-sm text-slate-500">Comprobando la sesión del aparato...</p>
      } @else if (!sesion()) {
        <section class="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
          <h2 class="text-xs font-medium uppercase tracking-wider text-slate-400">Sin sesión</h2>
          <p class="mt-2 text-sm leading-relaxed text-slate-300">
            Este aparato todavía no está enrolado. Abre un enlace de invitación —lleva
            <span class="font-mono text-xs">#i=…</span>— para activarlo.
          </p>
        </section>
      } @else if (adminAbierto()) {
        <app-admin (cerrar)="cerrarAdmin()" />
      } @else if (borradoresAbiertos()) {
        <app-borradores (cerrar)="borradoresAbiertos.set(false)" />
      } @else if (auditoriaAbierta()) {
        <app-auditoria (cerrar)="auditoriaAbierta.set(false)" />
      } @else if (altaAbierta()) {
        <app-alta
          [captura]="respuesta()"
          [productoId]="altaProductoId()"
          [categoriaSugerida]="categoriaDeAlta()"
          [modo]="altaModo()"
          (cerrar)="cerrarAlta()"
          (guardado)="altaGuardada($event)"
        />
      } @else if (fichaSku(); as sku) {
        <app-ficha [skuId]="sku" (cerrar)="cerrarFicha()" />
      } @else if (respuesta(); as captura) {
        <app-resultado
          [respuesta]="captura"
          [ocupado]="ocupado()"
          [aviso]="aviso()"
          (confirmar)="confirmar($event)"
          (elegirCategoria)="elegirCategoria($event)"
          (derivar)="derivar()"
          (nueva)="nueva()"
          (alta)="abrirAlta($event)"
          (ficha)="abrirFicha($event)"
        />
      } @else {
        <section class="flex flex-col gap-4">
          @if (cola.progreso(); as progreso) {
            <p
              data-testid="lote-progreso"
              class="rounded-lg border border-sky-800/60 bg-sky-950/30 p-2 text-xs text-sky-200"
            >
              Lote {{ progreso.lote_id.slice(0, 8) }} · {{ progreso.estado }} ·
              {{ progreso.procesados }}/{{ progreso.total }}
            </p>
          }

          @if (cola.revision(); as revision) {
            <app-revision
              [loteId]="revision.lote_id"
              [items]="revision.items"
              (confirmar)="confirmarRevision($event)"
              (descartar)="cola.limpiarRevision()"
            />
          }

          @if (cola.puedeLote() || cola.bandeja().length > 0) {
            <app-bandeja
              [entradas]="cola.bandeja()"
              [tope]="cola.topeBandeja"
              [sincronizando]="cola.sincronizando()"
              [puedeLote]="cola.puedeLote()"
              (enviar)="enviarBandeja($event)"
              (descartar)="descartarDeCola($event)"
              (descartarSeleccion)="descartarVariasDeCola($event)"
            />
            @if (cola.puedeLote()) {
              <input
                #inputRafaga
                type="file"
                accept="image/*"
                capture="environment"
                class="hidden"
                data-testid="input-rafaga"
                (change)="agregarARafaga($event)"
              />
              <input
                #inputRafagaGaleria
                type="file"
                accept="image/*"
                class="hidden"
                data-testid="input-rafaga-galeria"
                (change)="agregarARafaga($event)"
              />
              @if (cola.accionBandeja() === "enviar_o_descartar") {
                <button
                  type="button"
                  disabled
                  class="w-full rounded-lg border border-emerald-700/60 bg-emerald-950/30 px-4 py-2.5 text-sm font-medium text-emerald-200 disabled:opacity-40"
                >
                  Bandeja llena: envía o descarta una foto
                </button>
              } @else {
                <div class="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    (click)="inputRafaga.click()"
                    [disabled]="cola.sincronizando()"
                    [class.col-span-2]="!nivelActual.puedeGaleria()"
                    class="rounded-lg border border-emerald-700/60 bg-emerald-950/30 px-4 py-2.5 text-sm font-medium text-emerald-200 disabled:opacity-40"
                  >
                    Tomar foto
                  </button>
                  @if (nivelActual.puedeGaleria()) {
                    <button
                      type="button"
                      (click)="inputRafagaGaleria.click()"
                      [disabled]="cola.sincronizando()"
                      class="rounded-lg border border-emerald-700/60 bg-emerald-950/30 px-4 py-2.5 text-sm font-medium text-emerald-200 disabled:opacity-40"
                    >
                      Elegir de galería
                    </button>
                  }
                </div>
              }
            }
          }

          @if (cola.resultados().length > 0) {
            <section class="flex flex-col gap-2 rounded-xl border border-slate-800 bg-slate-900/60 p-4">
              <p class="text-[11px] font-medium uppercase tracking-wider text-slate-500">
                Resultados recientes
              </p>
              @for (resultado of cola.resultados(); track resultado.captura_id) {
                <button
                  type="button"
                  (click)="abrirResultado(resultado)"
                  class="flex items-center justify-between gap-3 rounded-lg border border-slate-800 bg-slate-950/50 px-3 py-2 text-left text-sm hover:border-slate-600"
                >
                  <span class="truncate">{{ resultado.salida }} · {{ resultado.motivo }}</span>
                  <span class="shrink-0 text-[11px] text-slate-500">ver</span>
                </button>
              }
            </section>
          }

          @if (preview(); as src) {
            <img
              [src]="src"
              alt="Foto de la pieza"
              class="h-64 w-full rounded-xl border border-slate-800 object-cover"
            />
          } @else {
            <div
              class="flex h-56 flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-slate-700 bg-gradient-to-b from-slate-900/60 to-slate-900/20 px-6 text-center"
            >
              <span
                class="flex size-12 items-center justify-center rounded-full bg-slate-800/80 text-2xl text-slate-500"
                aria-hidden="true"
                >◉</span
              >
              <p class="text-sm text-slate-300">Fotografía una pieza sobre fondo despejado.</p>
              <p class="text-xs text-slate-600">Una captura, una imagen.</p>
            </div>
          }

          <input
            #inputFoto
            type="file"
            accept="image/*"
            capture="environment"
            class="hidden"
            data-testid="input-captura"
            (change)="seleccionarFoto($event)"
          />
          <input
            #inputGaleria
            type="file"
            accept="image/*"
            class="hidden"
            data-testid="input-galeria"
            (change)="seleccionarFoto($event)"
          />
          <div class="grid grid-cols-2 gap-2">
            <button
              type="button"
              (click)="inputFoto.click()"
              [disabled]="ocupado()"
              [class.col-span-2]="!nivelActual.puedeGaleria()"
              class="rounded-lg border border-slate-700 bg-slate-900 px-4 py-3 text-sm font-medium disabled:opacity-50"
            >
              {{ preview() ? "Cambiar foto" : "Tomar foto" }}
            </button>
            @if (nivelActual.puedeGaleria()) {
              <button
                type="button"
                (click)="inputGaleria.click()"
                [disabled]="ocupado()"
                class="rounded-lg border border-slate-700 bg-slate-900 px-4 py-3 text-sm font-medium disabled:opacity-50"
              >
                Elegir de galería
              </button>
            }
          </div>
          <button
            type="button"
            data-testid="identificar"
            (click)="identificar()"
            [disabled]="!foto() || ocupado()"
            class="w-full rounded-lg bg-slate-100 px-4 py-3 text-sm font-semibold text-slate-900 disabled:opacity-40"
          >
            {{ ocupado() ? "Identificando..." : "Identificar pieza" }}
          </button>
          <button
            type="button"
            data-testid="alta-directa"
            (click)="abrirAltaDirecta()"
            class="flex w-full items-center justify-between gap-3 rounded-xl border border-emerald-700/60 bg-emerald-950/30 px-4 py-3 text-left transition hover:border-emerald-500/70 hover:bg-emerald-950/50"
          >
            <span class="flex flex-col gap-0.5">
              <span class="text-sm font-medium text-emerald-100">Dar de alta sin identificar</span>
              <span class="text-[11px] text-emerald-300/70">
                Captura datos y fotos de una pieza nueva sin usar la identificación.
              </span>
            </span>
            <span class="shrink-0 text-lg text-emerald-300/80" aria-hidden="true">→</span>
          </button>
          <p class="text-xs leading-relaxed text-slate-500">
            Sin red, la captura y el movimiento quedan en la cola local y se reintentan solos al
            volver la conexión. Con la Bandeja puedes fotografiar varias piezas sin esperar la
            decisión.
          </p>
          <div class="grid grid-cols-2 gap-2">
            <button
              type="button"
              (click)="borradoresAbiertos.set(true)"
              class="rounded-lg border border-slate-700 px-3 py-2 text-xs font-medium text-slate-300"
            >
              Borradores de catálogo
            </button>
            <button
              type="button"
              (click)="adminAbierto.set(true)"
              class="rounded-lg border border-slate-700 px-3 py-2 text-xs font-medium text-slate-300"
            >
              Administración
            </button>
          </div>
          <button
            type="button"
            data-testid="abrir-auditoria"
            (click)="auditoriaAbierta.set(true)"
            class="w-full rounded-lg border border-slate-700 px-4 py-2 text-xs font-medium text-slate-300"
          >
            Auditoría y pendientes
          </button>
        </section>
      }

      @if (toast(); as aviso) {
        <div class="pointer-events-none fixed inset-x-0 bottom-4 z-50 flex justify-center px-5">
          <div
            role="status"
            class="pointer-events-auto flex w-full max-w-md items-start gap-3 rounded-2xl border border-emerald-700/60 bg-emerald-950/95 p-3 text-sm text-emerald-100 shadow-2xl ring-1 ring-emerald-500/10"
          >
            <span
              class="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full bg-emerald-500/20 text-xs font-semibold text-emerald-300"
              aria-hidden="true"
              >✓</span
            >
            <div class="flex min-w-0 flex-col gap-0.5">
              <span class="text-[11px] font-medium uppercase tracking-wider text-emerald-300">
                {{ aviso.titulo }}
              </span>
              <span class="leading-relaxed">{{ aviso.detalle }}</span>
            </div>
            <button
              type="button"
              (click)="toast.set(null)"
              class="ml-auto shrink-0 text-xs text-emerald-400 transition hover:text-emerald-200"
              aria-label="Cerrar aviso"
            >
              Cerrar
            </button>
          </div>
        </div>
      }
      @if (avisoPrivacidadAbierto()) {
        <app-aviso-privacidad (cerrar)="avisoPrivacidadAbierto.set(false)" />
      }
      <button
        type="button"
        (click)="avisoPrivacidadAbierto.set(true)"
        class="mt-auto text-center text-[11px] text-slate-500 underline-offset-2 hover:text-slate-300 hover:underline"
      >
        Aviso de privacidad
      </button>
    </main>
  `,
})
export class AppComponent {
  private readonly api = inject(StockyApi);
  protected readonly cola = inject(ColaOffline);
  protected readonly nivelActual = inject(NivelActual);

  /** Capturas y movimientos visibles en la cola: pendientes y fallidos. */
  protected readonly pendientesDeCola = computed(() => [
    ...this.cola.pendientes(),
    ...this.cola.fallidos(),
  ]);

  protected readonly apiEstado = signal<ApiEstado>("sin-probar");
  protected readonly sesion = signal<SesionActual | null>(null);
  protected readonly sesionLista = signal(false);
  protected readonly invitacion = signal<string | null>(null);
  protected readonly etiqueta = signal("Aparato nuevo");
  protected readonly enrolando = signal(false);

  protected readonly foto = signal<Blob | null>(null);
  protected readonly preview = signal<string | null>(null);
  protected readonly ocupado = signal(false);
  protected readonly mensaje = signal<string | null>(null);
  protected readonly aviso = signal<string | null>(null);
  protected readonly respuesta = signal<CapturaResponse | null>(null);
  protected readonly altaAbierta = signal(false);
  protected readonly auditoriaAbierta = signal(false);
  protected readonly borradoresAbiertos = signal(false);
  protected readonly avisoPrivacidadAbierto = signal(false);
  /** `/admin` abre el shell de administración también por URL. */
  protected readonly adminAbierto = signal(
    typeof window !== "undefined" && window.location.pathname.startsWith("/admin"),
  );
  protected readonly altaProductoId = signal<string | null>(null);
  protected readonly altaModo = signal<ModoAlta>("captura");
  protected readonly toast = signal<{ titulo: string; detalle: string } | null>(null);
  protected readonly fichaSku = signal<string | null>(null);
  private altaGuardadaPendiente = false;
  private toastTimer: ReturnType<typeof setTimeout> | null = null;

  /** Idempotencia del `POST /capturas`: se fija al elegir la foto. */
  private clientCapturaId: string | null = null;

  protected readonly textoApi = computed(() => {
    switch (this.apiEstado()) {
      case "ok":
        return "API";
      case "error":
        return "Sin API";
      default:
        return "API";
    }
  });

  protected readonly colorApi = computed(() => {
    switch (this.apiEstado()) {
      case "ok":
        return "bg-emerald-400";
      case "error":
        return "bg-rose-400";
      default:
        return "bg-slate-600";
    }
  });

  constructor() {
    const token = leerTokenDeFragmento(window.location.hash);
    if (token) {
      this.invitacion.set(token);
      // El fragmento no viaja al servidor, pero tampoco debe quedarse visible.
      window.history.replaceState(null, "", window.location.pathname);
    }
    void this.iniciar();
    void this.cola.iniciar();
  }

  private async iniciar(): Promise<void> {
    try {
      await this.api.salud();
      this.apiEstado.set("ok");
    } catch {
      this.apiEstado.set("error");
    }

    try {
      const sesion = await this.api.sesion();
      // Si el aparato se enroló mientras la sonda iba en camino, su 401 no
      // debe pisar la sesión recién creada.
      if (!this.sesion()) {
        this.sesion.set(sesion);
        // La galería depende del nivel: se refresca también al volver de /admin.
        if (sesion) void this.nivelActual.refrescar();
      }
    } catch (error) {
      this.mensaje.set(mensajeDeError(error));
    } finally {
      this.sesionLista.set(true);
    }
  }

  /** `/admin` puede cambiar el nivel o el preset; la UI se recalcula al cerrar. */
  protected cerrarAdmin(): void {
    this.adminAbierto.set(false);
    void this.nivelActual.refrescar();
  }

  protected cambiarEtiqueta(event: Event): void {
    this.etiqueta.set((event.target as HTMLInputElement).value);
  }

  protected async enrolar(): Promise<void> {
    const token = this.invitacion();
    if (!token) return;
    this.enrolando.set(true);
    this.mensaje.set(null);
    try {
      const sesion = await this.api.enrolar(cuerpoDeEnrolar(token, this.etiqueta().trim()));
      this.sesion.set(sesion);
      this.invitacion.set(null);
      void this.nivelActual.refrescar();
      this.aviso.set("Aparato enrolado. Ya puedes identificar piezas.");
    } catch (error) {
      this.mensaje.set(mensajeDeError(error));
    } finally {
      this.enrolando.set(false);
    }
  }

  protected async seleccionarFoto(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const archivo = input.files?.[0];
    input.value = "";
    if (!archivo) return;

    this.mensaje.set(null);
    this.aviso.set(null);
    this.respuesta.set(null);

    const comprimida = await comprimirFoto(archivo);
    this.reemplazarPreview(comprimida);
    this.foto.set(comprimida);
    this.clientCapturaId = nuevoClientCapturaId();
  }

  private reemplazarPreview(blob: Blob): void {
    const anterior = this.preview();
    if (anterior) URL.revokeObjectURL(anterior);
    this.preview.set(URL.createObjectURL(blob));
  }

  protected async identificar(): Promise<void> {
    const foto = this.foto();
    const clientCapturaId = this.clientCapturaId;
    if (!foto || !clientCapturaId) return;

    this.ocupado.set(true);
    this.mensaje.set(null);
    this.aviso.set(null);
    try {
      const captura = await this.api.identificar({ photo: foto, clientCapturaId });
      void this.cola.registrarFlags(captura.flags);
      this.respuesta.set(captura);
    } catch (error) {
      // Sin red, la foto no se pierde: espera en la cola con su client_captura_id.
      if (esFalloDeRed(error) && (await this.cola.encolarCaptura(foto, clientCapturaId))) {
        this.nueva();
        this.aviso.set(
          "Sin red: la foto quedó en la cola local y se identificará al volver la conexión.",
        );
        return;
      }
      this.mensaje.set(mensajeDeError(error));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected async confirmar(evento: { skuId: string; cantidad: number }): Promise<void> {
    const captura = this.respuesta();
    if (!captura) return;

    this.ocupado.set(true);
    this.mensaje.set(null);
    try {
      await this.api.feedback(captura.captura_id, {
        resultado: "correcto",
        sku_id: evento.skuId,
        nota: `cantidad ${evento.cantidad}`,
      });
      this.aviso.set(
        `Confirmado · ${evento.cantidad} ${evento.cantidad === 1 ? "pieza" : "piezas"}. El movimiento de stock se habilita en la fase de inventario.`,
      );
    } catch (error) {
      this.mensaje.set(mensajeDeError(error));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected readonly categoriaDeAlta = computed(() => {
    const captura = this.respuesta();
    if (!captura) return null;
    const sugerida = categoriaSugerida(captura.candidatos);
    return sugerida?.nombre ?? null;
  });

  protected abrirAlta(evento: { productoId: string | null }): void {
    this.altaProductoId.set(evento.productoId);
    this.altaModo.set("captura");
    this.altaGuardadaPendiente = false;
    this.altaAbierta.set(true);
  }

  /** Alta sin identificación: no hay captura ni candidatos de por medio. */
  protected abrirAltaDirecta(): void {
    this.altaProductoId.set(null);
    this.altaModo.set("directa");
    this.altaGuardadaPendiente = false;
    this.mensaje.set(null);
    this.aviso.set(null);
    this.altaAbierta.set(true);
  }

  protected altaGuardada(evento: AltaGuardadaEvento): void {
    // El alta directa se queda en su pantalla y cicla; solo confirmamos con toast.
    if (this.altaModo() === "directa") {
      this.mostrarToastDeAlta(evento);
      return;
    }
    this.altaGuardadaPendiente = true;
  }

  private mostrarToastDeAlta(evento: AltaGuardadaEvento): void {
    const { resultado, nombre } = evento;
    const activa = resultado.estado_catalogo === "ACTIVO";
    const titulo = activa ? "Guardado en Neon · alta activa" : "Guardado en Neon · borrador";
    const detalle = activa
      ? `«${nombre}» quedó activa con stock 0.`
      : resultado.faltantes.length > 0
        ? `«${nombre}» quedó en Borradores · faltan: ${resultado.faltantes
            .map(etiquetaDeFaltante)
            .join(", ")}.`
        : `«${nombre}» quedó en Borradores, completa y lista para promover.`;
    this.toast.set({ titulo, detalle });
    if (this.toastTimer) clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => this.toast.set(null), 5000);
  }

  protected cerrarAlta(): void {
    const eraDirecta = this.altaModo() === "directa";
    this.altaAbierta.set(false);
    this.altaProductoId.set(null);
    this.altaModo.set("captura");
    const guardada = this.altaGuardadaPendiente;
    this.altaGuardadaPendiente = false;
    if (guardada && !eraDirecta) {
      this.nueva();
      this.aviso.set("Alta guardada. Puedes capturar la siguiente pieza.");
    }
  }

  /** Abre la ficha de la variante desde el resultado (F5). */
  protected abrirFicha(evento: { skuId: string }): void {
    this.fichaSku.set(evento.skuId);
  }

  protected cerrarFicha(): void {
    this.fichaSku.set(null);
  }

  /** Repite la búsqueda con la captura persistida: no se sube la foto otra vez. */
  protected async elegirCategoria(evento: { categoriaId: string }): Promise<void> {
    const captura = this.respuesta();
    if (!captura) return;

    this.ocupado.set(true);
    this.mensaje.set(null);
    this.aviso.set(null);
    try {
      const resultado = await this.api.drilldown(captura.captura_id, evento.categoriaId);
      void this.cola.registrarFlags(resultado.flags);
      this.respuesta.set(resultado);
    } catch (error) {
      this.mensaje.set(mensajeDeError(error));
    } finally {
      this.ocupado.set(false);
    }
  }

  // -------------------------------------------------------------------------
  // Cola offline y Bandeja (F6)
  // -------------------------------------------------------------------------

  protected async agregarARafaga(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const archivo = input.files?.[0];
    input.value = "";
    if (!archivo) return;

    const comprimida = await comprimirFoto(archivo);
    const resultado = await this.cola.agregarABandeja(comprimida, nuevoClientCapturaId());
    if (resultado === "agregado") {
      this.aviso.set("Foto guardada en la Bandeja. Sigue capturando o envía cuando quieras.");
    }
  }

  /** `ids` vacio significa enviar todas las fotos capturadas de la Bandeja. */
  protected async enviarBandeja(ids: string[]): Promise<void> {
    this.mensaje.set(null);
    this.aviso.set(null);
    await this.cola.enviarBandeja(ids);
  }

  /** Confirmacion explicita de la revision: crea el lote de efectos (I20). */
  protected confirmarRevision(decisiones: DecisionRevision[]): void {
    void this.cola.aplicarRevision(decisiones);
  }

  protected descartarDeCola(id: string): void {
    void this.cola.descartar(id);
  }

  protected descartarVariasDeCola(ids: string[]): void {
    void this.cola.descartarVarias(ids);
  }

  protected sincronizarCola(): void {
    void this.cola.sincronizar();
  }

  protected abrirResultado(resultado: CapturaResponse): void {
    this.mensaje.set(null);
    this.aviso.set(null);
    this.respuesta.set(resultado);
  }

  /** Escape no bloqueante: la captura queda pendiente de triage, sin identidad. */
  protected async derivar(): Promise<void> {
    const captura = this.respuesta();
    if (!captura) return;

    this.ocupado.set(true);
    this.mensaje.set(null);
    try {
      await this.api.feedback(captura.captura_id, { resultado: "derivado" });
      this.aviso.set("La pieza quedó pendiente de triage. La administración la revisará después.");
    } catch (error) {
      this.mensaje.set(mensajeDeError(error));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected nueva(): void {
    const anterior = this.preview();
    if (anterior) URL.revokeObjectURL(anterior);
    this.preview.set(null);
    this.foto.set(null);
    this.respuesta.set(null);
    this.mensaje.set(null);
    this.aviso.set(null);
    this.clientCapturaId = null;
  }
}
