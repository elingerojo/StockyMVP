import { ChangeDetectionStrategy, Component, computed, input, output, signal } from "@angular/core";
import type { FeedbackResultado, LoteItemApi } from "@stocky/shared";

interface ResultadoCapturaLote {
  captura_id?: string;
  salida?: string;
  motivo?: string;
}

export interface DecisionRevision {
  captura_id: string;
  resultado: FeedbackResultado;
}

export interface RevisionLote {
  lote_id: string;
  items: LoteItemApi[];
}

/**
 * Cola de revision (F6.5): muestra lo que produjo el lote de capturas y exige
 * una confirmacion explicita antes de encolar el lote de efectos (I20).
 */
@Component({
  selector: "app-revision",
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section
      data-testid="revision"
      class="flex flex-col gap-3 rounded-xl border border-sky-800/60 bg-sky-950/30 p-4"
    >
      <header class="flex items-start justify-between gap-3">
        <div>
          <p class="text-[11px] font-medium uppercase tracking-wider text-sky-300">
            Cola de revisión
          </p>
          <p class="text-sm text-sky-100">
            {{ pendientes().length }} de {{ items().length }} piezas por confirmar
          </p>
          <p class="text-[11px] text-sky-300/70">
            El lote no escribió nada: los efectos solo se aplican al confirmar.
          </p>
        </div>
        <button
          type="button"
          (click)="descartar.emit()"
          class="shrink-0 text-xs text-sky-300 hover:text-sky-100"
        >
          Cerrar
        </button>
      </header>

      <ul class="flex flex-col gap-2">
        @for (item of items(); track item.id) {
          <li class="rounded-lg border border-slate-800 bg-slate-950/50 p-2">
            <div class="flex items-center justify-between gap-2">
              <div class="min-w-0">
                <p class="truncate text-sm text-slate-200">
                  {{ etiqueta(item) }}
                </p>
                <p class="text-[11px] text-slate-500">{{ item.client_item_id.slice(0, 8) }}</p>
              </div>
              <select
                [value]="decisionDe(item)"
                (change)="cambiar(item, $event)"
                class="rounded border border-slate-700 bg-slate-900 px-2 py-1 text-xs text-slate-200"
              >
                <option value="correcto">Confirmar</option>
                <option value="alta_nueva">Dar de alta</option>
                <option value="incorrecto">No es</option>
                <option value="derivado">Dejar pendiente</option>
              </select>
            </div>
          </li>
        } @empty {
          <li class="text-xs text-slate-500">El lote no dejó piezas para revisar.</li>
        }
      </ul>

      <button
        type="button"
        data-testid="revision-confirmar"
        (click)="confirmarDecisiones()"
        [disabled]="pendientes().length === 0"
        class="w-full rounded-lg bg-sky-500 px-4 py-2.5 text-sm font-semibold text-sky-950 disabled:opacity-40"
      >
        Confirmar lote de efectos ({{ pendientes().length }})
      </button>
    </section>
  `,
})
export class RevisionComponent {
  readonly loteId = input.required<string>();
  readonly items = input.required<LoteItemApi[]>();

  readonly confirmar = output<DecisionRevision[]>();
  readonly descartar = output<void>();

  private readonly decisiones = signal<Record<string, FeedbackResultado>>({});

  protected readonly pendientes = computed(() =>
    this.items().filter((item) => this.capturaDe(item) !== null),
  );

  protected etiqueta(item: LoteItemApi): string {
    const resultado = this.resultado(item);
    const salida = resultado.salida ?? "sin salida";
    const motivo = resultado.motivo ? ` · ${resultado.motivo}` : "";
    return `${salida}${motivo}`;
  }

  protected decisionDe(item: LoteItemApi): FeedbackResultado {
    const captura = this.capturaDe(item);
    if (!captura) return "derivado";
    const guardada = this.decisiones()[captura];
    if (guardada) return guardada;
    const salida = this.resultado(item).salida;
    return salida === "E0_V" || salida === "E0_M" ? "correcto" : "derivado";
  }

  protected cambiar(item: LoteItemApi, evento: Event): void {
    const captura = this.capturaDe(item);
    if (!captura) return;
    const valor = (evento.target as HTMLSelectElement).value as FeedbackResultado;
    this.decisiones.set({ ...this.decisiones(), [captura]: valor });
  }

  protected confirmarDecisiones(): void {
    const decisiones: DecisionRevision[] = [];
    for (const item of this.items()) {
      const captura = this.capturaDe(item);
      if (!captura) continue;
      decisiones.push({ captura_id: captura, resultado: this.decisionDe(item) });
    }
    if (decisiones.length > 0) this.confirmar.emit(decisiones);
  }

  private resultado(item: LoteItemApi): ResultadoCapturaLote {
    return (item.resultado ?? {}) as ResultadoCapturaLote;
  }

  private capturaDe(item: LoteItemApi): string | null {
    const captura = this.resultado(item).captura_id;
    return typeof captura === "string" ? captura : null;
  }
}
