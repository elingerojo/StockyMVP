import { ChangeDetectionStrategy, Component, inject, output, signal } from "@angular/core";
import { antiguedadTexto, type SkuListItem } from "@stocky/shared";
import { StockyApi, mensajeDeError } from "./api";
import { comprimirFoto } from "./foto";
import { NivelActual } from "./nivel";

/**
 * F8 — borradores de catálogo.
 *
 * Lista los SKU en `BORRADOR` con su antigüedad y permite completar, promover
 * y archivar. La lista no es la Bandeja ni el autoguardado: son piezas que ya
 * existen en el catálogo y todavía no son operativas (I27).
 */
@Component({
  selector: "app-borradores",
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="flex flex-col gap-3 rounded-xl border border-slate-800 bg-slate-900/60 p-4">
      <header class="flex items-start justify-between gap-3">
        <div>
          <h2 class="text-xs font-medium uppercase tracking-wider text-slate-400">
            Borradores de catálogo ({{ items().length }})
          </h2>
          <p class="mt-1 text-xs text-slate-500">
            Existen y se completan; no se proponen en identificación ni admiten movimientos.
          </p>
        </div>
        <button
          type="button"
          (click)="cerrar.emit()"
          class="shrink-0 rounded-lg border border-slate-700 px-2.5 py-1 text-xs text-slate-300"
        >
          Cerrar
        </button>
      </header>

      @if (mensaje(); as texto) {
        <p class="rounded-lg border border-rose-800/60 bg-rose-950/40 p-2 text-xs text-rose-200">
          {{ texto }}
        </p>
      }
      @if (aviso(); as texto) {
        <p class="rounded-lg border border-emerald-800/60 bg-emerald-950/40 p-2 text-xs text-emerald-200">
          {{ texto }}
        </p>
      }

      <button
        type="button"
        (click)="cargar()"
        [disabled]="cargando()"
        class="rounded-lg border border-slate-700 px-3 py-1.5 text-xs text-slate-300 disabled:opacity-50"
      >
        {{ cargando() ? "Cargando..." : "Actualizar" }}
      </button>

      @for (item of items(); track item.id) {
        <article class="rounded-lg border border-slate-800 bg-slate-950/50 p-3 text-sm">
          <div class="flex items-center justify-between gap-2">
            <span class="truncate font-medium text-slate-200">
              {{ item.nombre_producto }} · {{ item.codigo ?? "sin código" }}
            </span>
            <span class="shrink-0 text-[11px] text-slate-500">
              {{ antiguedad(item.creado_en) }}
            </span>
          </div>
          <p class="mt-1 text-[11px] text-slate-500">
            SKU {{ item.id.slice(0, 8) }} · {{ item.stock }} en stock ·
            {{ item.precio === null ? "sin precio" : "$" + item.precio }}
          </p>
          <div class="mt-2 flex flex-wrap gap-1.5">
            <button
              type="button"
              (click)="promover(item)"
              [disabled]="ocupado() === item.id"
              class="rounded-lg bg-slate-100 px-2.5 py-1 text-[11px] font-semibold text-slate-900 disabled:opacity-50"
            >
              Promover
            </button>
            <label
              class="cursor-pointer rounded-lg border border-slate-700 px-2.5 py-1 text-[11px] text-slate-300"
            >
              Tomar foto
              <input
                type="file"
                accept="image/*"
                capture="environment"
                class="hidden"
                (change)="completar(item, $event)"
              />
            </label>
            @if (nivelActual.puedeGaleria()) {
              <label
                class="cursor-pointer rounded-lg border border-slate-700 px-2.5 py-1 text-[11px] text-slate-300"
              >
                De galería
                <input
                  type="file"
                  accept="image/*"
                  class="hidden"
                  (change)="completar(item, $event)"
                />
              </label>
            }
            <button
              type="button"
              (click)="archivar(item)"
              [disabled]="ocupado() === item.id"
              class="rounded-lg border border-rose-800/60 px-2.5 py-1 text-[11px] text-rose-300 disabled:opacity-50"
            >
              Archivar
            </button>
          </div>
        </article>
      } @empty {
        <p class="text-xs text-slate-500">No hay borradores pendientes.</p>
      }
    </section>
  `,
})
export class BorradoresComponent {
  private readonly api = inject(StockyApi);
  protected readonly nivelActual = inject(NivelActual);

  readonly cerrar = output<void>();

  protected readonly items = signal<SkuListItem[]>([]);
  protected readonly cargando = signal(false);
  protected readonly ocupado = signal<string | null>(null);
  protected readonly mensaje = signal<string | null>(null);
  protected readonly aviso = signal<string | null>(null);

  constructor() {
    void this.cargar();
  }

  protected antiguedad(fecha: string): string {
    return antiguedadTexto(fecha);
  }

  protected async cargar(): Promise<void> {
    this.cargando.set(true);
    this.mensaje.set(null);
    try {
      const respuesta = await this.api.listarSkus({ estado_catalogo: "BORRADOR" });
      this.items.set(respuesta.items);
    } catch (error) {
      this.mensaje.set(mensajeDeError(error));
    } finally {
      this.cargando.set(false);
    }
  }

  protected async promover(item: SkuListItem): Promise<void> {
    this.ocupado.set(item.id);
    this.mensaje.set(null);
    this.aviso.set(null);
    try {
      const resultado = await this.api.promoverSku(item.id);
      this.aviso.set(`SKU ${resultado.sku_id.slice(0, 8)} quedó ${resultado.estado_catalogo}.`);
      await this.cargar();
    } catch (error) {
      this.mensaje.set(mensajeDeError(error));
    } finally {
      this.ocupado.set(null);
    }
  }

  protected async archivar(item: SkuListItem): Promise<void> {
    this.ocupado.set(item.id);
    this.mensaje.set(null);
    this.aviso.set(null);
    try {
      const resultado = await this.api.archivarSku(item.id);
      this.aviso.set(
        `SKU ${resultado.sku_id.slice(0, 8)} archivado${resultado.stock !== 0 ? " (tenía stock)" : ""}.`,
      );
      await this.cargar();
    } catch (error) {
      this.mensaje.set(mensajeDeError(error));
    } finally {
      this.ocupado.set(null);
    }
  }

  /** Añade una foto al borrador; completa sin exigir elevación (F8). */
  protected async completar(item: SkuListItem, event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const archivo = input.files?.[0];
    input.value = "";
    if (!archivo) return;

    this.ocupado.set(item.id);
    this.mensaje.set(null);
    this.aviso.set(null);
    try {
      const comprimida = await comprimirFoto(archivo);
      const subida = await this.api.subirFoto(comprimida);
      const resultado = await this.api.editarSku(item.id, { foto_ids: [subida.foto_id] });
      this.aviso.set(
        resultado.faltantes.length === 0
          ? "Borrador completo: ya se puede promover."
          : `Foto añadida. Sigue faltando: ${resultado.faltantes.join(", ")}.`,
      );
      await this.cargar();
    } catch (error) {
      this.mensaje.set(mensajeDeError(error));
    } finally {
      this.ocupado.set(null);
    }
  }
}
