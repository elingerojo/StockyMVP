import { ChangeDetectionStrategy, Component, computed, inject, signal } from "@angular/core";
import { categoriaSugerida, type CapturaResponse, type CatalogWriteResult } from "@stocky/shared";
import { StockyApi, mensajeDeError, type SesionActual } from "./api";
import { AltaComponent } from "./alta.component";
import { FichaComponent } from "./ficha.component";
import { comprimirFoto, nuevoClientCapturaId } from "./foto";
import { cuerpoDeEnrolar, leerTokenDeFragmento } from "./invitacion";
import { ResultadoComponent } from "./resultado.component";

type ApiEstado = "sin-probar" | "ok" | "error";

/**
 * PWA del operador (F2): captura una pieza, llama a `POST /capturas` y muestra
 * la pantalla de resultado conmutada por `salida`. La Bandeja y la cola offline
 * llegan en F6; aquí cada foto se resuelve al instante con red.
 */
@Component({
  selector: "app-root",
  standalone: true,
  imports: [ResultadoComponent, AltaComponent, FichaComponent],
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
      } @else if (altaAbierta()) {
        <app-alta
          [captura]="respuesta()"
          [productoId]="altaProductoId()"
          [categoriaSugerida]="categoriaDeAlta()"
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
          @if (preview(); as src) {
            <img
              [src]="src"
              alt="Foto de la pieza"
              class="h-64 w-full rounded-xl border border-slate-800 object-cover"
            />
          } @else {
            <div
              class="flex h-56 flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-slate-700 bg-slate-900/40 px-6 text-center"
            >
              <p class="text-sm text-slate-400">Fotografía una pieza sobre fondo despejado.</p>
              <p class="text-xs text-slate-600">Una captura, una imagen.</p>
            </div>
          }

          <input
            #inputFoto
            type="file"
            accept="image/*"
            capture="environment"
            class="hidden"
            (change)="seleccionarFoto($event)"
          />
          <button
            type="button"
            (click)="inputFoto.click()"
            [disabled]="ocupado()"
            class="w-full rounded-lg border border-slate-700 bg-slate-900 px-4 py-3 text-sm font-medium disabled:opacity-50"
          >
            {{ preview() ? "Cambiar foto" : "Tomar foto" }}
          </button>
          <button
            type="button"
            (click)="identificar()"
            [disabled]="!foto() || ocupado()"
            class="w-full rounded-lg bg-slate-100 px-4 py-3 text-sm font-semibold text-slate-900 disabled:opacity-40"
          >
            {{ ocupado() ? "Identificando..." : "Identificar pieza" }}
          </button>
          <p class="text-xs leading-relaxed text-slate-500">
            La Bandeja y el modo ráfaga llegan con la cola offline; aquí cada foto se resuelve al
            instante.
          </p>
        </section>
      }
    </main>
  `,
})
export class AppComponent {
  private readonly api = inject(StockyApi);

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
  protected readonly altaProductoId = signal<string | null>(null);
  protected readonly fichaSku = signal<string | null>(null);
  private altaGuardadaPendiente = false;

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
  }

  private async iniciar(): Promise<void> {
    try {
      await this.api.salud();
      this.apiEstado.set("ok");
    } catch {
      this.apiEstado.set("error");
    }

    try {
      this.sesion.set(await this.api.sesion());
    } catch (error) {
      this.mensaje.set(mensajeDeError(error));
    } finally {
      this.sesionLista.set(true);
    }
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
      this.respuesta.set(captura);
    } catch (error) {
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
    this.altaGuardadaPendiente = false;
    this.altaAbierta.set(true);
  }

  protected altaGuardada(_resultado: CatalogWriteResult): void {
    this.altaGuardadaPendiente = true;
  }

  protected cerrarAlta(): void {
    this.altaAbierta.set(false);
    this.altaProductoId.set(null);
    if (this.altaGuardadaPendiente) {
      this.altaGuardadaPendiente = false;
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
      this.respuesta.set(await this.api.drilldown(captura.captura_id, evento.categoriaId));
    } catch (error) {
      this.mensaje.set(mensajeDeError(error));
    } finally {
      this.ocupado.set(false);
    }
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
