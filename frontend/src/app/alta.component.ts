import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  type OnInit,
  output,
  signal,
} from "@angular/core";
import {
  MIN_FOTOS_SKU,
  type CapturaResponse,
  type CatalogWriteResult,
  type CategoriaApi,
} from "@stocky/shared";
import { StockyApi, mensajeDeError, type AltaInput } from "./api";
import { comprimirFoto } from "./foto";
import { NivelActual } from "./nivel";

/** Modo de la pantalla: alta desde una captura identificada o alta directa. */
export type ModoAlta = "captura" | "directa";

/** Destino del guardado; la URL del API es la que decide la promoción. */
type DestinoAlta = "activo" | "borrador";

/** Lo que la app necesita para el toast: el estado guardado y el nombre. */
export interface AltaGuardadaEvento {
  resultado: CatalogWriteResult;
  nombre: string;
}

/** Un requisito de la alta activa, con su estado de cumplimiento. */
interface Requisito {
  clave: "fotos" | "codigo" | "precio" | "color";
  etiqueta: string;
  listo: boolean;
}

/**
 * Alta de la pieza (F4) con dos puertas de entrada.
 *
 * `modo = "captura"` es el recorrido original: dos pasos, fotos primero y, con
 * `productoId`, una variante del modelo identificado.
 *
 * `modo = "directa"` es el alta sin identificación: una sola pantalla, todas
 * las claves opcionales y dos destinos. "Dar de alta" solo se habilita con la
 * forma completa; "Guardar en borradores" admite cualquier dato y llama a la
 * puerta que el servidor nunca promueve. En ambos casos la pantalla se limpia
 * en el lugar para encadenar la siguiente pieza.
 */
@Component({
  selector: "app-alta",
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="flex flex-col gap-4">
      <header class="flex items-start justify-between gap-3">
        <div class="flex flex-col gap-1">
          <p class="text-[11px] font-medium uppercase tracking-wider text-emerald-300/80">
            {{ titulo() }}
          </p>
          <h2 class="text-xl font-semibold leading-tight">{{ subtitulo() }}</h2>
          <p class="text-sm text-slate-400">{{ detalle() }}</p>
        </div>
        <div class="flex shrink-0 flex-col items-end gap-1">
          @if (esDirecta()) {
            <button
              type="button"
              (click)="salir()"
              class="rounded-lg border border-slate-700 px-2.5 py-1 text-xs text-slate-300 transition hover:border-slate-500 hover:text-slate-100"
            >
              Salir a inicio
            </button>
          } @else {
            <button
              type="button"
              (click)="salir()"
              class="text-xs text-slate-500 transition hover:text-slate-300"
            >
              Cerrar
            </button>
          }
        </div>
      </header>

      @if (error(); as texto) {
        <p
          class="rounded-lg border border-rose-800/60 bg-rose-950/40 p-3 text-sm text-rose-200"
          role="alert"
        >
          {{ texto }}
        </p>
      }

      @if (esDirecta()) {
        <!-- Alta directa: una sola pantalla, dos destinos independientes. -->
        <section class="rounded-2xl border border-slate-800 bg-slate-900/50 p-4">
          <div class="flex items-center justify-between gap-3">
            <div>
              <h3 class="text-sm font-medium text-slate-200">Fotos de la pieza</h3>
              <p class="text-[11px] text-slate-500">Dos fotos habilitan el alta activa.</p>
            </div>
            <span class="shrink-0 rounded-full bg-slate-800 px-2 py-0.5 text-[11px] text-slate-300">
              {{ fotoIds().length }} de {{ maxFotos() }}
            </span>
          </div>

          <div class="mt-3 grid grid-cols-2 gap-2">
            @for (slot of slots(); track slot.indice) {
              @if (slot.guardada) {
                <div
                  class="relative aspect-square overflow-hidden rounded-xl border border-emerald-700/50 bg-emerald-950/30"
                >
                  @if (slot.url) {
                    <img
                      [src]="slot.url"
                      alt="Foto de la pieza"
                      class="h-full w-full object-cover"
                    />
                  } @else {
                    <div class="flex h-full items-center justify-center text-xs text-emerald-200">
                      Foto guardada
                    </div>
                  }
                  <span
                    class="absolute left-1.5 top-1.5 rounded-full bg-slate-950/80 px-1.5 py-0.5 text-[10px] font-medium text-emerald-200"
                  >
                    Foto {{ slot.indice + 1 }}
                  </span>
                  <button
                    type="button"
                    (click)="quitarFoto(slot.indice)"
                    class="absolute bottom-1.5 right-1.5 rounded-lg bg-slate-950/85 px-2 py-1 text-[11px] font-medium text-slate-200 ring-1 ring-slate-700 transition hover:text-slate-50"
                  >
                    Quitar
                  </button>
                </div>
              } @else {
                <button
                  type="button"
                  (click)="inputCamara.click()"
                  [disabled]="subiendo()"
                  class="flex aspect-square flex-col items-center justify-center gap-1 rounded-xl border border-dashed border-slate-700 bg-slate-950/30 text-slate-500 transition hover:border-emerald-600/60 hover:text-emerald-300 disabled:opacity-40"
                >
                  <span class="text-2xl leading-none" aria-hidden="true">+</span>
                  <span class="text-[11px]">{{ subiendo() ? "Subiendo..." : "Foto " + (slot.indice + 1) }}</span>
                  <span class="text-[10px] text-slate-600">Toca para capturar</span>
                </button>
              }
            }
          </div>

          <input
            #inputCamara
            type="file"
            accept="image/*"
            capture="environment"
            class="hidden"
            data-testid="directa-foto-camara"
            (change)="agregarFoto($event)"
          />
          <input
            #inputGaleria
            type="file"
            accept="image/*"
            class="hidden"
            data-testid="directa-foto-galeria"
            (change)="agregarFoto($event)"
          />

          <div class="mt-2 grid grid-cols-2 gap-2">
            <button
              type="button"
              (click)="inputCamara.click()"
              [disabled]="subiendo() || fotoIds().length >= maxFotos()"
              class="rounded-lg border border-slate-700 bg-slate-900 px-4 py-2.5 text-sm font-medium transition hover:border-slate-500 disabled:opacity-40"
            >
              {{ subiendo() ? "Subiendo..." : "Tomar foto" }}
            </button>
            <button
              type="button"
              (click)="inputGaleria.click()"
              [disabled]="subiendo() || fotoIds().length >= maxFotos()"
              class="rounded-lg border border-slate-700 bg-slate-900 px-4 py-2.5 text-sm font-medium transition hover:border-slate-500 disabled:opacity-40"
            >
              {{ subiendo() ? "Subiendo..." : "Elegir de galería" }}
            </button>
          </div>
        </section>

        <!-- Checklist en vivo de lo que exige la alta activa. -->
        <section class="rounded-2xl border border-slate-800 bg-slate-900/50 p-3">
          <div class="flex items-center justify-between gap-3">
            <p class="text-[11px] font-medium uppercase tracking-wider text-slate-500">
              Alta activa
            </p>
            <span class="text-[11px] text-slate-400">
              {{ requisitosListos() }} de {{ requisitos().length }} listos
            </span>
          </div>
          <div class="mt-2 flex flex-wrap gap-1.5">
            @for (req of requisitos(); track req.clave) {
              <span
                class="inline-flex items-center gap-1 rounded-full px-2 py-1 text-[11px] transition"
                [class]="req.listo ? 'bg-emerald-900/50 text-emerald-200' : 'bg-slate-800 text-slate-400'"
              >
                <span aria-hidden="true">{{ req.listo ? "✓" : "○" }}</span>
                {{ req.etiqueta }}
              </span>
            }
          </div>
          <p class="mt-2 text-[11px] leading-relaxed text-slate-500">
            Todo lo demás es opcional: lo que falte deja la pieza en Borradores.
          </p>
        </section>

        <section class="flex flex-col gap-3 rounded-2xl border border-slate-800 bg-slate-900/50 p-4">
          <h3 class="text-sm font-medium text-slate-200">Datos de la pieza</h3>

          <label class="flex flex-col gap-1 text-xs text-slate-400">
            Nombre
            <input
              type="text"
              maxlength="200"
              [value]="nombre()"
              (input)="nombre.set(valor($event))"
              class="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 transition placeholder:text-slate-600 focus:border-emerald-500/70 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
            />
          </label>

          <div class="grid grid-cols-2 gap-2">
            <label class="flex flex-col gap-1 text-xs text-slate-400">
              Código
              <input
                type="text"
                maxlength="80"
                [value]="codigo()"
                (input)="codigo.set(valor($event))"
                class="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 transition placeholder:text-slate-600 focus:border-emerald-500/70 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
              />
            </label>
            <label class="flex flex-col gap-1 text-xs text-slate-400">
              Color (#RRGGBB)
              <input
                type="text"
                maxlength="7"
                placeholder="#AABBCC"
                [value]="colorHex()"
                (input)="colorHex.set(valor($event))"
                class="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-sm uppercase text-slate-100 transition placeholder:text-slate-600 focus:border-emerald-500/70 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
              />
            </label>
            <label class="flex flex-col gap-1 text-xs text-slate-400">
              Precio
              <input
                type="number"
                min="0"
                step="0.01"
                [value]="precio()"
                (input)="precio.set(valorNumerico($event))"
                class="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 transition placeholder:text-slate-600 focus:border-emerald-500/70 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
              />
            </label>
            <label class="flex flex-col gap-1 text-xs text-slate-400">
              Costo de referencia
              <input
                type="number"
                min="0"
                step="0.01"
                [value]="costo()"
                (input)="costo.set(valorNumerico($event))"
                class="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 transition placeholder:text-slate-600 focus:border-emerald-500/70 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
              />
            </label>
          </div>

          <label class="flex flex-col gap-1 text-xs text-slate-400">
            Ubicación
            <input
              type="text"
              maxlength="120"
              placeholder="Bodega A"
              [value]="ubicacion()"
              (input)="ubicacion.set(valor($event))"
              class="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 transition placeholder:text-slate-600 focus:border-emerald-500/70 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
            />
          </label>

          <label class="flex flex-col gap-1 text-xs text-slate-400">
            Categoría
            <input
              type="text"
              list="categorias-alta"
              maxlength="120"
              placeholder="por-definir"
              [value]="categoria()"
              (input)="categoria.set(valor($event))"
              class="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 transition placeholder:text-slate-600 focus:border-emerald-500/70 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
            />
            <datalist id="categorias-alta">
              @for (opcion of categorias(); track opcion.id) {
                <option [value]="opcion.nombre"></option>
              }
            </datalist>
          </label>
        </section>

        <!-- Barra de acciones: dos destinos independientes. -->
        <div
          class="sticky bottom-2 z-10 flex flex-col gap-2 rounded-2xl border border-slate-800 bg-slate-950/95 p-3 shadow-xl shadow-slate-950/50 backdrop-blur"
        >
          <button
            type="button"
            (click)="guardar('activo')"
            [disabled]="!puedeDarAlta()"
            class="w-full rounded-xl bg-emerald-500 px-4 py-3 text-sm font-semibold text-emerald-950 transition hover:bg-emerald-400 disabled:bg-slate-800 disabled:text-slate-500"
          >
            {{ guardando() === "activo" ? "Guardando..." : "Dar de alta (activa)" }}
          </button>
          <button
            type="button"
            (click)="guardar('borrador')"
            [disabled]="!puedeGuardarBorrador()"
            class="w-full rounded-xl border border-slate-600 px-4 py-3 text-sm font-medium text-slate-200 transition hover:border-slate-400 disabled:border-slate-800 disabled:text-slate-600"
          >
            {{ guardando() === "borrador" ? "Guardando..." : "Guardar en borradores" }}
          </button>
          <p class="text-center text-[11px] leading-relaxed text-slate-500">
            El alta activa exige dos fotos, código, precio y color.
          </p>
        </div>
      } @else if (resultado(); as guardado) {
        <section class="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
          <p class="text-[11px] uppercase tracking-wider text-slate-400">Resultado</p>
          <h3 class="mt-1 text-lg font-medium">
            {{ guardado.estado_catalogo === "ACTIVO" ? "Pieza activa" : "Guardada como borrador" }}
          </h3>
          <p class="mt-1 text-sm text-slate-400">
            Producto {{ guardado.producto_id.slice(0, 8) }} · variante
            {{ guardado.sku_id.slice(0, 8) }}.
          </p>
          @if (guardado.faltantes.length > 0) {
            <div class="mt-3 flex flex-wrap gap-1.5">
              @for (falta of guardado.faltantes; track falta) {
                <span class="rounded-full bg-amber-900/40 px-2 py-1 text-[11px] text-amber-200">
                  {{ etiquetaFaltante(falta) }}
                </span>
              }
            </div>
            <p class="mt-3 text-xs leading-relaxed text-slate-500">
              El borrador existe y se completa después; no participa en identificación
              ni admite movimientos hasta promoverlo.
            </p>
          } @else if (guardado.estado_catalogo === "ACTIVO") {
            <p class="mt-3 text-xs leading-relaxed text-slate-500">
              Quedó sin faltantes y con stock 0: el alta crea identidad, no existencias.
            </p>
          }
          <button
            type="button"
            (click)="cerrar.emit()"
            class="mt-4 w-full rounded-lg bg-slate-100 px-4 py-2.5 text-sm font-semibold text-slate-900"
          >
            Volver al resultado
          </button>
        </section>
      } @else if (paso() === 1) {
        <section class="flex flex-col gap-3">
          <div class="flex items-center justify-between">
            <p class="text-sm text-slate-300">Fotos de la pieza</p>
            <span class="text-xs text-slate-500">{{ fotoIds().length }} de {{ maxFotos() }}</span>
          </div>
          <div class="grid grid-cols-2 gap-2">
            @for (foto of fotoIds(); track foto) {
              <div class="rounded-lg border border-emerald-700/50 bg-emerald-950/30 p-3 text-xs text-emerald-200">
                Foto lista
              </div>
            }
            @if (fotoIds().length === 0) {
              <div class="col-span-2 rounded-lg border border-dashed border-slate-700 p-4 text-center text-sm text-slate-400">
                La primera foto es obligatoria; la segunda completa la identidad.
              </div>
            }
          </div>
          <!-- Cámara: capture abre la cámara directamente en móvil. -->
          <input
            #inputCamara
            type="file"
            accept="image/*"
            capture="environment"
            class="hidden"
            (change)="agregarFoto($event)"
          />
          <!-- Galería: sin capture el móvil ofrece el selector de fotos. -->
          <input
            #inputGaleria
            type="file"
            accept="image/*"
            class="hidden"
            (change)="agregarFoto($event)"
          />
          @if (fotoIds().length >= maxFotos()) {
            <p class="text-center text-xs text-slate-500">Dos fotos listas.</p>
          } @else {
            <div class="grid grid-cols-2 gap-2">
              <button
                type="button"
                (click)="inputCamara.click()"
                [disabled]="subiendo()"
                [class.col-span-2]="!nivelActual.puedeGaleria()"
                class="rounded-lg border border-slate-700 bg-slate-900 px-4 py-3 text-sm font-medium disabled:opacity-40"
              >
                {{ subiendo() ? "Subiendo..." : "Tomar foto" }}
              </button>
              @if (nivelActual.puedeGaleria()) {
                <button
                  type="button"
                  (click)="inputGaleria.click()"
                  [disabled]="subiendo()"
                  class="rounded-lg border border-slate-700 bg-slate-900 px-4 py-3 text-sm font-medium disabled:opacity-40"
                >
                  {{ subiendo() ? "Subiendo..." : "Elegir de galería" }}
                </button>
              }
            </div>
          }
          <button
            type="button"
            (click)="avanzarPaso()"
            [disabled]="fotoIds().length === 0 || subiendo()"
            class="w-full rounded-lg bg-slate-100 px-4 py-3 text-sm font-semibold text-slate-900 disabled:opacity-40"
          >
            Continuar
          </button>
        </section>
      } @else {
        <section class="flex flex-col gap-3">
          @if (!esVariante()) {
            <label class="flex flex-col gap-1 text-xs text-slate-400">
              Nombre
              <input
                type="text"
                maxlength="200"
                [value]="nombre()"
                (input)="nombre.set(valor($event))"
                class="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100"
              />
            </label>
          }
          <div class="grid grid-cols-2 gap-2">
            <label class="flex flex-col gap-1 text-xs text-slate-400">
              Código
              <input
                type="text"
                maxlength="80"
                [value]="codigo()"
                (input)="codigo.set(valor($event))"
                class="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100"
              />
            </label>
            <label class="flex flex-col gap-1 text-xs text-slate-400">
              Color (#RRGGBB)
              <input
                type="text"
                maxlength="7"
                placeholder="#AABBCC"
                [value]="colorHex()"
                (input)="colorHex.set(valor($event))"
                class="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100"
              />
            </label>
            <label class="flex flex-col gap-1 text-xs text-slate-400">
              Precio
              <input
                type="number"
                min="0"
                step="0.01"
                [value]="precio()"
                (input)="precio.set(valorNumerico($event))"
                class="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100"
              />
            </label>
            <label class="flex flex-col gap-1 text-xs text-slate-400">
              Costo de referencia
              <input
                type="number"
                min="0"
                step="0.01"
                [value]="costo()"
                (input)="costo.set(valorNumerico($event))"
                class="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100"
              />
            </label>
          </div>
          <label class="flex flex-col gap-1 text-xs text-slate-400">
            Ubicación
            <input
              type="text"
              maxlength="120"
              placeholder="Bodega A"
              [value]="ubicacion()"
              (input)="ubicacion.set(valor($event))"
              class="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100"
            />
          </label>

          @if (categoriaSugerida(); as sugerida) {
            <p class="text-xs text-slate-500">
              Categoría: <span class="text-slate-300">{{ sugerida }}</span>
            </p>
          } @else {
            <p class="text-xs text-slate-500">
              Sin categoría sugerida: se usará <span class="text-slate-300">por-definir</span>.
            </p>
          }

          <div class="flex gap-2">
            <button
              type="button"
              (click)="volverPaso()"
              [disabled]="guardando() !== null"
              class="flex-1 rounded-lg border border-slate-700 px-4 py-3 text-sm text-slate-300 disabled:opacity-40"
            >
              Atrás
            </button>
            <button
              type="button"
              (click)="guardar('activo')"
              [disabled]="guardando() !== null || (!esVariante() && nombre().trim() === '')"
              class="flex-1 rounded-lg bg-slate-100 px-4 py-3 text-sm font-semibold text-slate-900 disabled:opacity-40"
            >
              {{ guardando() === "activo" ? "Guardando..." : "Guardar alta" }}
            </button>
          </div>
          <p class="text-xs leading-relaxed text-slate-500">
            Puedes guardar incompleta: el servidor responde con las claves que faltan y
            la pieza queda en BORRADOR hasta promoverla.
          </p>
        </section>
      }
    </section>
  `,
})
export class AltaComponent implements OnInit {
  private readonly api = inject(StockyApi);
  protected readonly nivelActual = inject(NivelActual);

  readonly captura = input<CapturaResponse | null>(null);
  readonly productoId = input<string | null>(null);
  readonly categoriaSugerida = input<string | null>(null);
  readonly modo = input<ModoAlta>("captura");

  readonly cerrar = output<void>();
  readonly guardado = output<AltaGuardadaEvento>();

  protected readonly paso = signal<1 | 2>(1);
  protected readonly fotoIds = signal<string[]>([]);
  /** Previews locales; el `url` de `POST /fotos` solo existe con R2 en modo fake. */
  protected readonly previewUrls = signal<string[]>([]);
  protected readonly subiendo = signal(false);
  protected readonly guardando = signal<DestinoAlta | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly resultado = signal<CatalogWriteResult | null>(null);
  protected readonly categorias = signal<CategoriaApi[]>([]);

  protected readonly nombre = signal("");
  protected readonly codigo = signal("");
  protected readonly precio = signal<number | null>(null);
  protected readonly costo = signal<number | null>(null);
  protected readonly colorHex = signal("");
  protected readonly ubicacion = signal("");
  protected readonly categoria = signal("");

  protected readonly esVariante = computed(() => this.productoId() !== null);
  protected readonly esDirecta = computed(() => this.modo() === "directa");
  protected readonly maxFotos = computed(() => MIN_FOTOS_SKU);

  /**
   * Dos casilleros fijos, sin ocultar ninguno. `guardada` distingue una foto
   * del formulario restaurado (id sin preview local) de un casillero vacío.
   */
  protected readonly slots = computed(() =>
    Array.from({ length: MIN_FOTOS_SKU }, (_, indice) => ({
      indice,
      url: this.previewUrls()[indice] ?? null,
      guardada: (this.fotoIds()[indice] ?? null) !== null,
    })),
  );

  /** "Dar de alta" solo con la forma que el servidor sí promueve. */
  protected readonly puedeDarAlta = computed(
    () =>
      this.guardando() === null &&
      this.fotoIds().length >= MIN_FOTOS_SKU &&
      this.codigo().trim() !== "" &&
      this.precio() !== null &&
      this.colorHex().trim() !== "",
  );

  /** "Guardar en borradores" con cualquier dato o una foto. */
  protected readonly hayAlgo = computed(
    () =>
      this.fotoIds().length > 0 ||
      this.nombre().trim() !== "" ||
      this.codigo().trim() !== "" ||
      this.precio() !== null ||
      this.costo() !== null ||
      this.colorHex().trim() !== "" ||
      this.ubicacion().trim() !== "" ||
      this.categoria().trim() !== "",
  );

  protected readonly puedeGuardarBorrador = computed(
    () => this.guardando() === null && this.hayAlgo(),
  );

  /** Checklist de la alta activa: las cuatro claves que el servidor exige. */
  protected readonly requisitos = computed<Requisito[]>(() => [
    { clave: "fotos", etiqueta: "2 fotos", listo: this.fotoIds().length >= MIN_FOTOS_SKU },
    { clave: "codigo", etiqueta: "código", listo: this.codigo().trim() !== "" },
    { clave: "precio", etiqueta: "precio", listo: this.precio() !== null },
    { clave: "color", etiqueta: "color", listo: this.colorHex().trim() !== "" },
  ]);

  protected readonly requisitosListos = computed(
    () => this.requisitos().filter((requisito) => requisito.listo).length,
  );

  protected readonly titulo = computed(() => {
    if (this.esVariante()) return "Nueva variante";
    return this.esDirecta() ? "Alta directa" : "Alta de la pieza";
  });

  protected readonly subtitulo = computed(() => {
    if (this.esVariante()) return "Completa la variante";
    return this.esDirecta() ? "Datos de la pieza" : "Datos de la pieza";
  });

  protected readonly detalle = computed(() => {
    if (this.esVariante()) return "se añade al modelo identificado";
    if (this.esDirecta()) return "Todo es opcional: lo que falte queda en Borradores";
    return "categoría sugerida ya precargada";
  });

  /** Fila de `autoguardados` del formulario en curso; no es un borrador de catálogo. */
  private autoguardadoId: string | null = null;

  ngOnInit(): void {
    const sugerida = this.categoriaSugerida();
    if (sugerida) this.categoria.set(sugerida);
    if (this.esDirecta()) this.paso.set(2);
    void this.cargarCategorias();
    void this.restaurar();
  }

  protected valor(evento: Event): string {
    return (evento.target as HTMLInputElement).value;
  }

  protected valorNumerico(evento: Event): number | null {
    const valor = (evento.target as HTMLInputElement).value;
    if (valor.trim() === "") return null;
    const numero = Number(valor);
    return Number.isFinite(numero) && numero >= 0 ? numero : null;
  }

  protected readonly etiquetaFaltante = etiquetaDeFaltante;

  protected async agregarFoto(evento: Event): Promise<void> {
    const input = evento.target as HTMLInputElement;
    const archivo = input.files?.[0];
    input.value = "";
    if (!archivo || this.fotoIds().length >= MIN_FOTOS_SKU) return;
    this.error.set(null);
    this.subiendo.set(true);
    try {
      const comprimida = await comprimirFoto(archivo);
      const subida = await this.api.subirFoto(comprimida);
      this.fotoIds.update((fotos) => [...fotos, subida.foto_id]);
      this.previewUrls.update((urls) => [...urls, URL.createObjectURL(comprimida)]);
      void this.persistir();
    } catch (error) {
      this.error.set(mensajeDeError(error));
    } finally {
      this.subiendo.set(false);
    }
  }

  /** Quitar una foto también la saca del payload; la fila de `tmp/` la barre la purga. */
  protected quitarFoto(indice: number): void {
    const url = this.previewUrls()[indice];
    if (url) URL.revokeObjectURL(url);
    this.previewUrls.update((urls) => urls.filter((_, posicion) => posicion !== indice));
    this.fotoIds.update((fotos) => fotos.filter((_, posicion) => posicion !== indice));
    void this.persistir();
  }

  protected async guardar(destino: DestinoAlta): Promise<void> {
    if (!this.esDirecta() && this.fotoIds().length === 0) {
      this.error.set("Agrega al menos una foto antes de guardar.");
      return;
    }
    if (destino === "activo" && this.esDirecta() && !this.puedeDarAlta()) return;
    if (destino === "borrador" && !this.puedeGuardarBorrador()) return;

    this.error.set(null);
    this.guardando.set(destino);
    try {
      const entrada = this.construirInput();
      const resultado =
        destino === "borrador"
          ? await this.api.crearAltaBorrador(entrada)
          : await this.api.crearAlta(entrada);
      const nombre = this.nombre().trim() || "Pieza sin nombre";
      this.cerrarAutoguardado();
      this.guardado.emit({ resultado, nombre });
      if (this.esDirecta()) this.reiniciarCiclo();
      else this.resultado.set(resultado);
    } catch (error) {
      this.error.set(mensajeDeError(error));
    } finally {
      this.guardando.set(null);
    }
  }

  protected avanzarPaso(): void {
    this.paso.set(2);
    void this.persistir();
  }

  protected volverPaso(): void {
    this.paso.set(1);
  }

  /** Cerrar sin guardar conserva el formulario como autoguardado. */
  protected salir(): void {
    if (!this.resultado() && this.hayAlgo()) void this.persistir();
    this.cerrar.emit();
  }

  private construirInput(): AltaInput {
    const sku: AltaInput["sku"] = {
      atributos: {},
      ...(this.codigo().trim() ? { codigo: this.codigo().trim() } : {}),
      ...(this.colorHex().trim() ? { color_hex: this.colorHex().trim() } : {}),
      ...(this.precio() !== null ? { precio: this.precio() as number } : {}),
      ...(this.costo() !== null ? { costo_referencia: this.costo() as number } : {}),
    };
    return {
      productoId: this.productoId(),
      nombre: this.nombre().trim(),
      categoriaNombre: this.categoria().trim() || this.categoriaSugerida(),
      fotoIds: this.fotoIds(),
      ubicacionNombres: this.ubicacion().trim() ? [this.ubicacion().trim()] : [],
      sku,
    };
  }

  /** Cierra el autoguardado del formulario sin bloquear el alta. */
  private cerrarAutoguardado(): void {
    if (!this.autoguardadoId) return;
    void this.api
      .actualizarAutoguardado(this.autoguardadoId, { estado: "aplicado" })
      .catch(() => undefined);
    this.autoguardadoId = null;
  }

  /** Ciclo del alta directa: la pantalla queda lista para la siguiente pieza. */
  private reiniciarCiclo(): void {
    for (const url of this.previewUrls()) URL.revokeObjectURL(url);
    this.previewUrls.set([]);
    this.fotoIds.set([]);
    this.nombre.set("");
    this.codigo.set("");
    this.precio.set(null);
    this.costo.set(null);
    this.colorHex.set("");
    this.ubicacion.set("");
    this.categoria.set("");
    this.error.set(null);
    this.resultado.set(null);
    this.paso.set(2);
    this.autoguardadoId = null;
  }

  private async cargarCategorias(): Promise<void> {
    try {
      const respuesta = await this.api.categorias();
      this.categorias.set(respuesta.categorias);
    } catch {
      // Sin catálogo el campo sigue libre y el servidor crea la categoría.
    }
  }

  private payloadActual(): Record<string, unknown> {
    return {
      origen: this.modo(),
      nombre: this.nombre(),
      codigo: this.codigo(),
      precio: this.precio(),
      costo: this.costo(),
      color_hex: this.colorHex(),
      ubicacion: this.ubicacion(),
      categoria: this.categoria(),
      paso: this.paso(),
    };
  }

  private async persistir(): Promise<void> {
    try {
      if (this.autoguardadoId) {
        await this.api.actualizarAutoguardado(this.autoguardadoId, {
          payload: this.payloadActual(),
          foto_ids: this.fotoIds(),
        });
        return;
      }
      const creado = await this.api.crearAutoguardado(this.payloadActual(), this.fotoIds());
      this.autoguardadoId = creado.autoguardado.id;
    } catch {
      // El autoguardado no bloquea el alta: si falla, el formulario sigue vivo.
    }
  }

  private async restaurar(): Promise<void> {
    if (this.productoId() || this.fotoIds().length > 0) return;
    try {
      const lista = await this.api.autoguardados();
      const abierto = lista.autoguardados.find(
        (item) => item.estado === "abierto" && origenDe(item.payload) === this.modo(),
      );
      if (!abierto) return;
      this.autoguardadoId = abierto.id;
      const payload = abierto.payload;
      if (typeof payload.nombre === "string") this.nombre.set(payload.nombre);
      if (typeof payload.codigo === "string") this.codigo.set(payload.codigo);
      if (typeof payload.precio === "number") this.precio.set(payload.precio);
      if (typeof payload.costo === "number") this.costo.set(payload.costo);
      if (typeof payload.color_hex === "string") this.colorHex.set(payload.color_hex);
      if (typeof payload.ubicacion === "string") this.ubicacion.set(payload.ubicacion);
      if (typeof payload.categoria === "string" && !this.categoria()) {
        this.categoria.set(payload.categoria);
      }
      if (abierto.foto_ids.length > 0) this.fotoIds.set(abierto.foto_ids);
      if (this.esDirecta() || (payload.paso === 2 && abierto.foto_ids.length > 0)) {
        this.paso.set(2);
      }
    } catch {
      // Sin red o sin sesión el formulario arranca vacío.
    }
  }
}

/** Los autoguardados viejos no traían `origen`: se leen como captura. */
function origenDe(payload: Record<string, unknown>): ModoAlta {
  return payload.origen === "directa" ? "directa" : "captura";
}

/** Traducción de las claves de `faltantes` a texto de UI (una sola fuente). */
export function etiquetaDeFaltante(clave: string): string {
  const etiquetas: Record<string, string> = {
    fotos: "fotos",
    codigo: "código",
    precio: "precio",
    color_hex: "color",
    color_lab: "color medido",
    unidad: "unidad",
    categoria: "categoría",
  };
  return etiquetas[clave] ?? clave;
}
