import {
  ChangeDetectionStrategy,
  Component,
  computed,
  input,
  OnDestroy,
  output,
  signal,
} from "@angular/core";
import { antiguedadTexto, puedeAgregarABandeja } from "@stocky/shared";
import type { EntradaAlmacenada } from "./offline/cola";

/**
 * Bandeja (F6): fotos en IndexedDB con tope `LOTE_MAX_ITEMS`, antiguedad
 * visible y descarte solo explicito. Se pueden seleccionar varias fotos para
 * enviarlas o descartarlas como bloque; la cola nunca se vacia sola.
 */
@Component({
  selector: "app-bandeja",
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section
      data-testid="bandeja"
      class="flex flex-col gap-3 rounded-xl border border-slate-800 bg-slate-900/60 p-4"
    >
      <header class="flex items-center justify-between gap-3">
        <div>
          <p class="text-[11px] font-medium uppercase tracking-wider text-slate-500">Bandeja</p>
          <p class="text-sm text-slate-300">
            {{ entradas().length }} de {{ tope() }} fotos
          </p>
        </div>
        <span class="text-[11px] text-slate-500">IndexedDB</span>
      </header>

      @if (!puedeLote() && entradas().length > 0) {
        <p class="rounded-lg border border-amber-800/60 bg-amber-950/30 p-2 text-xs leading-relaxed text-amber-200">
          Tu nivel ya no habilita la Bandeja. Estas fotos se envian como capturas individuales
          y ninguna se descarta sola.
        </p>
      }

      @if (seleccionados().length > 0) {
        <div class="flex flex-wrap items-center gap-2 rounded-lg border border-emerald-700/60 bg-emerald-950/40 p-2">
          <span class="text-xs text-emerald-100">{{ seleccionados().length }} seleccionadas</span>
          <button
            type="button"
            (click)="enviar.emit(seleccionados())"
            [disabled]="sincronizando()"
            class="rounded bg-emerald-500 px-2.5 py-1 text-xs font-medium text-emerald-950 disabled:opacity-50"
          >
            Enviar seleccion
          </button>
          <button
            type="button"
            data-testid="bandeja-descartar-seleccion"
            (click)="pedirDescarteSeleccion()"
            [disabled]="sincronizando()"
            class="rounded border border-rose-700 px-2.5 py-1 text-xs text-rose-200 disabled:opacity-50"
          >
            Descartar seleccion
          </button>
          <button
            type="button"
            (click)="limpiarSeleccion()"
            class="text-xs text-slate-400 hover:text-slate-200"
          >
            Cancelar
          </button>
        </div>
      }

      <div class="grid grid-cols-3 gap-2">
        @for (entrada of entradas(); track entrada.id) {
          <figure class="flex flex-col gap-1 rounded-lg border border-slate-800 bg-slate-950/50 p-1.5">
            <div class="relative">
              @if (url(entrada); as src) {
                <img
                  [src]="src"
                  alt="Foto en la Bandeja"
                  class="aspect-square w-full rounded object-cover"
                />
              } @else {
                <div class="flex aspect-square w-full items-center justify-center rounded bg-slate-900 text-[10px] text-slate-500">
                  Sin foto
                </div>
              }
              <input
                type="checkbox"
                data-testid="bandeja-check"
                [checked]="seleccionado(entrada.id)"
                (change)="alternar(entrada.id)"
                [disabled]="sincronizando() || entrada.estado === 'failed'"
                aria-label="Seleccionar foto"
                class="absolute left-1 top-1 size-4 accent-emerald-500"
              />
            </div>
            <figcaption class="flex flex-col gap-1">
              <span class="text-[10px] text-slate-400">{{ antiguedad(entrada) }}</span>
              <span
                class="w-fit rounded-full px-1.5 py-0.5 text-[9px] uppercase tracking-wider"
                [class]="
                  entrada.estado === 'failed'
                    ? 'bg-rose-900/50 text-rose-200'
                    : entrada.estado_bandeja === 'en_lote'
                      ? 'bg-sky-900/50 text-sky-200'
                      : 'bg-slate-800 text-slate-300'
                "
              >
                {{ estado(entrada) }}
              </span>
              <button
                type="button"
                (click)="pedirDescarte(entrada)"
                [disabled]="sincronizando()"
                class="text-left text-[10px] text-slate-500 underline-offset-2 hover:text-rose-300 hover:underline disabled:opacity-40"
              >
                Descartar
              </button>
            </figcaption>
          </figure>
        } @empty {
          <p class="col-span-3 rounded-lg border border-dashed border-slate-700 p-4 text-center text-xs text-slate-500">
            La Bandeja esta vacia. Captura piezas en rafaga sin esperar la decision.
          </p>
        }
      </div>

      @if (!llena()) {
        <p class="text-[11px] text-slate-500">
          Quedan {{ restantes() }} {{ restantes() === 1 ? "espacio" : "espacios" }} en la Bandeja.
        </p>
      } @else {
        <p class="text-[11px] text-amber-300">
          La Bandeja esta llena: envia o descarta una foto antes de capturar otra.
        </p>
      }

      <button
        type="button"
        data-testid="bandeja-enviar"
        (click)="enviar.emit([])"
        [disabled]="sincronizando() || entradas().length === 0"
        class="w-full rounded-lg bg-slate-100 px-4 py-2.5 text-sm font-semibold text-slate-900 disabled:opacity-40"
      >
        {{ sincronizando() ? "Enviando..." : "Enviar todas (" + entradas().length + ")" }}
      </button>
    </section>
  `,
})
export class BandejaComponent implements OnDestroy {
  readonly entradas = input.required<EntradaAlmacenada[]>();
  readonly tope = input(5);
  readonly sincronizando = input(false);
  readonly puedeLote = input(true);

  /** Lista vacia significa enviar todas las fotos capturadas. */
  readonly enviar = output<string[]>();
  readonly descartar = output<string>();
  readonly descartarSeleccion = output<string[]>();

  private readonly seleccion = signal<ReadonlySet<string>>(new Set());
  private readonly urls = new Map<string, string>();
  private readonly ahora = signal(new Date());
  private readonly reloj = setInterval(() => this.ahora.set(new Date()), 30_000);

  protected readonly seleccionados = computed(() => {
    const existentes = new Set(this.entradas().map((entrada) => entrada.id));
    return [...this.seleccion()].filter((id) => existentes.has(id));
  });

  protected url(entrada: EntradaAlmacenada): string | null {
    if (!entrada.foto) return null;
    const existente = this.urls.get(entrada.id);
    if (existente) return existente;
    const creada = URL.createObjectURL(entrada.foto);
    this.urls.set(entrada.id, creada);
    return creada;
  }

  protected antiguedad(entrada: EntradaAlmacenada): string {
    return antiguedadTexto(entrada.creado_en, this.ahora());
  }

  protected estado(entrada: EntradaAlmacenada): string {
    if (entrada.estado === "failed") return "fallida";
    return entrada.estado_bandeja === "en_lote" ? "en lote" : "capturada";
  }

  protected seleccionado(id: string): boolean {
    return this.seleccion().has(id);
  }

  protected alternar(id: string): void {
    const siguiente = new Set(this.seleccion());
    if (siguiente.has(id)) siguiente.delete(id);
    else siguiente.add(id);
    this.seleccion.set(siguiente);
  }

  protected limpiarSeleccion(): void {
    this.seleccion.set(new Set());
  }

  protected llena(): boolean {
    return !puedeAgregarABandeja(this.entradas().length, this.tope());
  }

  protected restantes(): number {
    return Math.max(0, this.tope() - this.entradas().length);
  }

  protected pedirDescarte(entrada: EntradaAlmacenada): void {
    const aviso =
      "¿Descartar esta foto de la Bandeja? Hasta que el servidor la recibe, esta es la unica copia.";
    if (window.confirm(aviso)) this.descartar.emit(entrada.id);
  }

  protected pedirDescarteSeleccion(): void {
    const ids = this.seleccionados();
    if (ids.length === 0) return;
    const aviso = `¿Descartar ${ids.length} ${ids.length === 1 ? "foto" : "fotos"} de la Bandeja? Hasta que el servidor las recibe, son la unica copia.`;
    if (window.confirm(aviso)) {
      this.descartarSeleccion.emit(ids);
      this.limpiarSeleccion();
    }
  }

  ngOnDestroy(): void {
    clearInterval(this.reloj);
    for (const url of this.urls.values()) URL.revokeObjectURL(url);
    this.urls.clear();
  }
}
