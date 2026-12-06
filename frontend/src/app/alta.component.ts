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
import type { CapturaResponse, CatalogWriteResult } from "@stocky/shared";
import { StockyApi, mensajeDeError, type AltaInput } from "./api";
import { comprimirFoto } from "./foto";
import { NivelActual } from "./nivel";

/**
 * Alta que crece en pasos (F4). Paso 1: dos fotos, la segunda opcional. Paso 2:
 * ubicaciones, precio y costo de referencia. Si falta algo, el servidor
 * responde 201 con `faltantes` y la pieza queda como BORRADOR: guardar
 * incompleta es un resultado válido, no un error.
 *
 * Con `productoId` el envío crea una variante del modelo identificado (E0_M).
 */
@Component({
  selector: "app-alta",
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="flex flex-col gap-4">
      <header class="flex items-start justify-between gap-3">
        <div class="flex flex-col gap-1">
          <p class="text-[11px] font-medium uppercase tracking-wider text-slate-500">
            {{ esVariante() ? "Nueva variante" : "Alta de la pieza" }}
          </p>
          <h2 class="text-xl font-semibold leading-tight">
            {{ esVariante() ? "Completa la variante" : "Datos de la pieza" }}
          </h2>
          <p class="text-sm text-slate-400">
            Paso {{ paso() }} de 2 ·
            {{ esVariante() ? "se añade al modelo identificado" : "categoría sugerida ya precargada" }}
          </p>
        </div>
        <button
          type="button"
          (click)="cerrarFormulario()"
          class="text-xs text-slate-500 hover:text-slate-300"
        >
          Cerrar
        </button>
      </header>

      @if (error(); as texto) {
        <p class="rounded-lg border border-rose-800/60 bg-rose-950/40 p-3 text-sm text-rose-200" role="alert">
          {{ texto }}
        </p>
      }

      @if (resultado(); as guardado) {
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
                  {{ falta }}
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
            <span class="text-xs text-slate-500">{{ fotoIds().length }} de 2</span>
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
          @if (fotoIds().length >= 2) {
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
          @if (categoriaSugerida(); as categoria) {
            <p class="text-xs text-slate-500">
              Categoría: <span class="text-slate-300">{{ categoria }}</span>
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
              [disabled]="guardando()"
              class="flex-1 rounded-lg border border-slate-700 px-4 py-3 text-sm text-slate-300 disabled:opacity-40"
            >
              Atrás
            </button>
            <button
              type="button"
              (click)="guardar()"
              [disabled]="guardando() || (!esVariante() && nombre().trim() === '')"
              class="flex-1 rounded-lg bg-slate-100 px-4 py-3 text-sm font-semibold text-slate-900 disabled:opacity-40"
            >
              {{ guardando() ? "Guardando..." : "Guardar alta" }}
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

  readonly cerrar = output<void>();
  readonly guardado = output<CatalogWriteResult>();

  protected readonly paso = signal<1 | 2>(1);
  protected readonly fotoIds = signal<string[]>([]);
  protected readonly subiendo = signal(false);
  protected readonly guardando = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly resultado = signal<CatalogWriteResult | null>(null);

  protected readonly nombre = signal("");
  protected readonly codigo = signal("");
  protected readonly precio = signal<number | null>(null);
  protected readonly costo = signal<number | null>(null);
  protected readonly colorHex = signal("");
  protected readonly ubicacion = signal("");

  protected readonly esVariante = computed(() => this.productoId() !== null);

  /** Fila de `autoguardados` del formulario en curso; no es un borrador de catálogo. */
  private autoguardadoId: string | null = null;

  ngOnInit(): void {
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

  protected async agregarFoto(evento: Event): Promise<void> {
    const input = evento.target as HTMLInputElement;
    const archivo = input.files?.[0];
    input.value = "";
    if (!archivo || this.fotoIds().length >= 2) return;
    this.error.set(null);
    this.subiendo.set(true);
    try {
      const comprimida = await comprimirFoto(archivo);
      const subida = await this.api.subirFoto(comprimida);
      this.fotoIds.update((fotos) => [...fotos, subida.foto_id]);
      void this.persistir();
    } catch (error) {
      this.error.set(mensajeDeError(error));
    } finally {
      this.subiendo.set(false);
    }
  }

  protected async guardar(): Promise<void> {
    if (this.fotoIds().length === 0) {
      this.error.set("Agrega al menos una foto antes de guardar.");
      return;
    }
    this.error.set(null);
    this.guardando.set(true);
    try {
      const sku: AltaInput["sku"] = {
        atributos: {},
        ...(this.codigo().trim() ? { codigo: this.codigo().trim() } : {}),
        ...(this.colorHex().trim() ? { color_hex: this.colorHex().trim() } : {}),
        ...(this.precio() !== null ? { precio: this.precio() as number } : {}),
        ...(this.costo() !== null ? { costo_referencia: this.costo() as number } : {}),
      };
      const resultado = await this.api.crearAlta({
        productoId: this.productoId(),
        nombre: this.nombre().trim(),
        categoriaNombre: this.categoriaSugerida(),
        fotoIds: this.fotoIds(),
        ubicacionNombres: this.ubicacion().trim() ? [this.ubicacion().trim()] : [],
        sku,
      });
      this.resultado.set(resultado);
      if (this.autoguardadoId) {
        void this.api
          .actualizarAutoguardado(this.autoguardadoId, { estado: "aplicado" })
          .catch(() => undefined);
        this.autoguardadoId = null;
      }
      this.guardado.emit(resultado);
    } catch (error) {
      this.error.set(mensajeDeError(error));
    } finally {
      this.guardando.set(false);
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
  protected cerrarFormulario(): void {
    if (!this.resultado()) void this.persistir();
    this.cerrar.emit();
  }

  private payloadActual(): Record<string, unknown> {
    return {
      nombre: this.nombre(),
      codigo: this.codigo(),
      precio: this.precio(),
      costo: this.costo(),
      color_hex: this.colorHex(),
      ubicacion: this.ubicacion(),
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
      const abierto = lista.autoguardados.find((item) => item.estado === "abierto");
      if (!abierto) return;
      this.autoguardadoId = abierto.id;
      const payload = abierto.payload;
      if (typeof payload.nombre === "string") this.nombre.set(payload.nombre);
      if (typeof payload.codigo === "string") this.codigo.set(payload.codigo);
      if (typeof payload.precio === "number") this.precio.set(payload.precio);
      if (typeof payload.costo === "number") this.costo.set(payload.costo);
      if (typeof payload.color_hex === "string") this.colorHex.set(payload.color_hex);
      if (typeof payload.ubicacion === "string") this.ubicacion.set(payload.ubicacion);
      if (abierto.foto_ids.length > 0) this.fotoIds.set(abierto.foto_ids);
      if (payload.paso === 2 && abierto.foto_ids.length > 0) this.paso.set(2);
    } catch {
      // Sin red o sin sesión el formulario arranca vacío.
    }
  }
}
