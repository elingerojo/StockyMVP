import {
  ChangeDetectionStrategy,
  Component,
  input,
  OnDestroy,
  output,
  signal,
} from "@angular/core";
import { antiguedadTexto } from "@stocky/shared";
import type { EntradaAlmacenada } from "./offline/cola";

/**
 * Cola offline visible (F6): capturas y movimientos sin sincronizar, con su
 * contador, su antiguedad y un descarte explicito antes del envio.
 */
@Component({
  selector: "app-cola",
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section
      data-testid="cola"
      class="flex flex-col gap-3 rounded-xl border border-slate-800 bg-slate-900/60 p-4"
    >
      <header class="flex items-center justify-between gap-3">
        <div>
          <p class="text-[11px] font-medium uppercase tracking-wider text-slate-500">Cola local</p>
          <p class="text-sm text-slate-300">
            {{ entradas().length }}
            {{ entradas().length === 1 ? "elemento pendiente" : "elementos pendientes" }}
          </p>
        </div>
        <span class="text-[11px] text-slate-500">{{ sincronizando() ? "Sincronizando" : "En espera" }}</span>
      </header>

      <ul class="flex flex-col gap-2">
        @for (entrada of entradas(); track entrada.id) {
          <li class="flex items-start justify-between gap-3 rounded-lg border border-slate-800 bg-slate-950/50 p-3">
            <div class="min-w-0">
              <p class="text-sm text-slate-200">
                {{ tipo(entrada) }}
                <span class="text-xs text-slate-500">· {{ antiguedad(entrada) }}</span>
              </p>
              @if (entrada.estado === "failed") {
                <p class="mt-1 text-xs leading-relaxed text-rose-300">
                  {{ entrada.ultimo_error ?? "El servidor rechazo este elemento." }}
                </p>
              } @else {
                <p class="mt-1 text-xs text-slate-500">Se reintenta al volver la red.</p>
              }
            </div>
            <div class="flex shrink-0 flex-col items-end gap-1">
              <span
                class="rounded-full px-2 py-0.5 text-[10px] uppercase tracking-wider"
                [class]="
                  entrada.estado === 'failed'
                    ? 'bg-rose-900/50 text-rose-200'
                    : 'bg-slate-800 text-slate-300'
                "
              >
                {{ entrada.estado }}
              </span>
              <button
                type="button"
                (click)="pedirDescarte(entrada)"
                [disabled]="sincronizando()"
                class="text-[11px] text-slate-500 underline-offset-2 hover:text-rose-300 hover:underline disabled:opacity-40"
              >
                Descartar
              </button>
            </div>
          </li>
        }
      </ul>

      <button
        type="button"
        data-testid="cola-sincronizar"
        (click)="sincronizar.emit()"
        [disabled]="sincronizando()"
        class="w-full rounded-lg border border-slate-700 px-4 py-2 text-sm text-slate-300 disabled:opacity-50"
      >
        {{ sincronizando() ? "Sincronizando..." : "Sincronizar ahora" }}
      </button>
    </section>
  `,
})
export class ColaComponent implements OnDestroy {
  readonly entradas = input.required<EntradaAlmacenada[]>();
  readonly sincronizando = input(false);

  readonly descartar = output<string>();
  readonly sincronizar = output<void>();

  private readonly ahora = signal(new Date());
  private readonly reloj = setInterval(() => this.ahora.set(new Date()), 30_000);

  protected antiguedad(entrada: EntradaAlmacenada): string {
    return antiguedadTexto(entrada.creado_en, this.ahora());
  }

  protected tipo(entrada: EntradaAlmacenada): string {
    return entrada.tipo === "captura" ? "Captura" : "Movimiento";
  }

  protected pedirDescarte(entrada: EntradaAlmacenada): void {
    const aviso =
      "¿Descartar este elemento de la cola local? Si todavia no se envio, se perdera.";
    if (window.confirm(aviso)) this.descartar.emit(entrada.id);
  }

  ngOnDestroy(): void {
    clearInterval(this.reloj);
  }
}
