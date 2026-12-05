import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
} from "@angular/core";
import type { SkuFichaResponse } from "@stocky/shared";
import { StockyApi, mensajeDeError } from "./api";
import { MovimientoComponent } from "./movimiento.component";

/**
 * Ficha de la variante (F5): stock derivado, edición ligera del SKU y acceso a
 * la pantalla de movimiento. El stock no se guarda: se lee del libro.
 *
 * `PATCH /skus/:id` exige sesión elevada; sin elevación el API responde
 * `ELEVACION_REQUERIDA` y aquí se muestra ese aviso, no un error genérico.
 */
@Component({
  selector: "app-ficha",
  standalone: true,
  imports: [MovimientoComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="flex flex-col gap-4">
      <header class="flex items-start justify-between gap-3">
        <div class="flex flex-col gap-1">
          <p class="text-[11px] font-medium uppercase tracking-wider text-slate-500">Ficha</p>
          <h2 class="text-xl font-semibold leading-tight">
            {{ ficha()?.sku?.codigo || "Variante" }}
          </h2>
          <p class="text-sm text-slate-400">{{ ficha()?.sku?.nombre_producto || "Cargando..." }}</p>
        </div>
        <button
          type="button"
          (click)="cerrar.emit()"
          class="text-xs text-slate-500 hover:text-slate-300"
        >
          Volver
        </button>
      </header>

      @if (error(); as texto) {
        <p class="rounded-lg border border-rose-800/60 bg-rose-950/40 p-3 text-sm text-rose-200" role="alert">
          {{ texto }}
        </p>
      }
      @if (aviso(); as texto) {
        <p class="rounded-lg border border-emerald-800/60 bg-emerald-950/40 p-3 text-sm text-emerald-200" role="status">
          {{ texto }}
        </p>
      }

      @if (ficha(); as actual) {
        <section class="grid grid-cols-2 gap-2">
          <article class="rounded-xl border border-slate-800 bg-slate-900/70 p-3">
            <p class="text-[11px] uppercase tracking-wider text-slate-500">Stock</p>
            <p class="text-2xl font-semibold">{{ actual.stock }}</p>
            <p class="text-[11px] text-slate-500">derivado del libro</p>
          </article>
          <article class="rounded-xl border border-slate-800 bg-slate-900/70 p-3">
            <p class="text-[11px] uppercase tracking-wider text-slate-500">Estado</p>
            <p class="mt-1 text-sm font-medium">{{ actual.sku.estado_catalogo }}</p>
            <p class="text-[11px] text-slate-500">{{ actual.sku.estado_ciclo_vida }}</p>
          </article>
        </section>

        <section class="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
          <p class="text-[11px] uppercase tracking-wider text-slate-500">Datos</p>
          <dl class="mt-2 grid grid-cols-2 gap-2 text-sm">
            <div>
              <dt class="text-xs text-slate-500">Precio</dt>
              <dd>{{ actual.sku.precio ?? "—" }}</dd>
            </div>
            <div>
              <dt class="text-xs text-slate-500">Costo de referencia</dt>
              <dd>{{ actual.sku.costo_referencia ?? "—" }}</dd>
            </div>
            <div class="col-span-2">
              <dt class="text-xs text-slate-500">Atributos</dt>
              <dd class="break-words font-mono text-xs">{{ atributos(actual) }}</dd>
            </div>
            <div class="col-span-2">
              <dt class="text-xs text-slate-500">Ubicaciones</dt>
              <dd>{{ ubicaciones(actual) }}</dd>
            </div>
          </dl>
        </section>

        <section class="flex flex-col gap-2">
          <button
            type="button"
            (click)="movimientoAbierto.set(!movimientoAbierto())"
            class="w-full rounded-lg border border-emerald-700/60 bg-emerald-950/30 px-4 py-2.5 text-sm font-medium text-emerald-200"
          >
            {{ movimientoAbierto() ? "Ocultar movimiento" : "Registrar movimiento" }}
          </button>
          @if (movimientoAbierto()) {
            <app-movimiento
              [skuId]="actual.sku.id"
              [codigo]="actual.sku.codigo"
              [stockActual]="actual.stock"
              (aplicado)="trasMovimiento()"
              (cerrar)="movimientoAbierto.set(false)"
            />
          }
        </section>

        <section class="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
          <div class="flex items-center justify-between">
            <p class="text-[11px] uppercase tracking-wider text-slate-500">Edición ligera</p>
            <button
              type="button"
              (click)="edicionAbierta.set(!edicionAbierta())"
              class="text-xs text-slate-400 hover:text-slate-200"
            >
              {{ edicionAbierta() ? "Cancelar" : "Editar" }}
            </button>
          </div>
          @if (edicionAbierta()) {
            <div class="mt-3 flex flex-col gap-2">
              <div class="grid grid-cols-2 gap-2">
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
                Color (#RRGGBB)
                <input
                  type="text"
                  maxlength="7"
                  [value]="colorHex()"
                  (input)="colorHex.set(valor($event))"
                  class="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100"
                />
              </label>
              <button
                type="button"
                (click)="guardarEdicion()"
                [disabled]="guardando()"
                class="w-full rounded-lg bg-slate-100 px-4 py-2.5 text-sm font-semibold text-slate-900 disabled:opacity-40"
              >
                {{ guardando() ? "Guardando..." : "Guardar cambios" }}
              </button>
              <p class="text-[11px] leading-relaxed text-slate-500">
                Código, producto y vectores son identidad y no se editan. La unidad solo cambia
                con stock 0.
              </p>
            </div>
          }
        </section>

        <section class="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
          <p class="text-[11px] uppercase tracking-wider text-slate-500">Movimientos recientes</p>
          @for (movimiento of actual.movimientos; track movimiento.id) {
            <div class="mt-2 flex items-center justify-between gap-2 text-sm">
              <span class="capitalize text-slate-300">{{ movimiento.tipo }}</span>
              <span class="text-slate-400">
                {{ movimiento.signo > 0 ? "+" : "−" }}{{ movimiento.cantidad }}
              </span>
              <span class="text-[11px] text-slate-500">{{ fecha(movimiento.creado_en) }}</span>
            </div>
          } @empty {
            <p class="mt-2 text-sm text-slate-500">Todavía no hay movimientos para esta variante.</p>
          }
        </section>

        <section class="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
          <p class="text-[11px] uppercase tracking-wider text-slate-500">Historial de estado</p>
          @for (cambio of actual.historial; track cambio.creado_en + cambio.estado_nuevo) {
            <div class="mt-2 flex items-center justify-between gap-2 text-sm">
              <span class="text-slate-300">
                {{ cambio.estado_anterior }} → {{ cambio.estado_nuevo }}
              </span>
              <span class="text-[11px] text-slate-500">{{ cambio.origen }}</span>
            </div>
          } @empty {
            <p class="mt-2 text-sm text-slate-500">Sin cambios de estado registrados.</p>
          }
        </section>

        @if (actual.sku.estado_catalogo !== "ARCHIVADO") {
          <button
            type="button"
            (click)="archivar()"
            [disabled]="guardando()"
            class="self-start text-xs text-rose-400 underline-offset-2 hover:text-rose-300 hover:underline disabled:opacity-40"
          >
            Archivar variante{{ actual.stock !== 0 ? " (tiene stock)" : "" }}
          </button>
        }
      } @else if (!error()) {
        <p class="text-sm text-slate-500">Cargando la ficha...</p>
      }
    </section>
  `,
})
export class FichaComponent {
  private readonly api = inject(StockyApi);

  readonly skuId = input.required<string>();
  readonly cerrar = output<void>();

  protected readonly ficha = signal<SkuFichaResponse | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly aviso = signal<string | null>(null);
  protected readonly guardando = signal(false);
  protected readonly movimientoAbierto = signal(false);
  protected readonly edicionAbierta = signal(false);

  protected readonly precio = signal<number | null>(null);
  protected readonly costo = signal<number | null>(null);
  protected readonly colorHex = signal("");

  protected readonly tieneStock = computed(() => (this.ficha()?.stock ?? 0) !== 0);

  constructor() {
    effect(() => {
      const id = this.skuId();
      void this.cargar(id);
    });
  }

  private async cargar(skuId: string): Promise<void> {
    this.error.set(null);
    try {
      const ficha = await this.api.fichaSku(skuId);
      this.ficha.set(ficha);
      this.precio.set(ficha.sku.precio);
      this.costo.set(ficha.sku.costo_referencia);
      this.colorHex.set(ficha.sku.color_hex ?? "");
    } catch (error) {
      this.error.set(mensajeDeError(error));
    }
  }

  protected valor(evento: Event): string {
    return (evento.target as HTMLInputElement).value;
  }

  protected valorNumerico(evento: Event): number | null {
    const crudo = (evento.target as HTMLInputElement).value;
    if (crudo.trim() === "") return null;
    const numero = Number(crudo);
    return Number.isFinite(numero) && numero >= 0 ? numero : null;
  }

  protected atributos(ficha: SkuFichaResponse): string {
    const entries = Object.entries(ficha.sku.atributos);
    if (entries.length === 0) return "—";
    return entries.map(([clave, valor]) => `${clave}: ${String(valor)}`).join(" · ");
  }

  protected ubicaciones(ficha: SkuFichaResponse): string {
    if (ficha.ubicaciones.length === 0) return "—";
    return ficha.ubicaciones
      .map((ubicacion) => `${ubicacion.nombre}${ubicacion.es_principal ? " (principal)" : ""}`)
      .join(" · ");
  }

  protected fecha(iso: string): string {
    const fecha = new Date(iso);
    return Number.isNaN(fecha.getTime()) ? iso : fecha.toLocaleString();
  }

  protected async trasMovimiento(): Promise<void> {
    this.aviso.set("Stock actualizado.");
    await this.cargar(this.skuId());
  }

  protected async guardarEdicion(): Promise<void> {
    this.guardando.set(true);
    this.error.set(null);
    this.aviso.set(null);
    try {
      await this.api.editarSku(this.skuId(), {
        ...(this.precio() !== null ? { precio: this.precio() as number } : {}),
        ...(this.costo() !== null ? { costo_referencia: this.costo() as number } : {}),
        ...(this.colorHex().trim() ? { color_hex: this.colorHex().trim() } : {}),
      });
      this.aviso.set("Cambios guardados.");
      this.edicionAbierta.set(false);
      await this.cargar(this.skuId());
    } catch (error) {
      this.error.set(mensajeDeError(error));
    } finally {
      this.guardando.set(false);
    }
  }

  protected async archivar(): Promise<void> {
    if (!window.confirm("¿Archivar esta variante? Se retira del catálogo sin borrar su libro.")) {
      return;
    }
    this.guardando.set(true);
    this.error.set(null);
    try {
      const result = await this.api.archivarSku(this.skuId());
      this.aviso.set(
        result.stock === 0
          ? "Variante archivada."
          : `Variante archivada con stock ${result.stock}.`,
      );
      await this.cargar(this.skuId());
    } catch (error) {
      this.error.set(mensajeDeError(error));
    } finally {
      this.guardando.set(false);
    }
  }
}
