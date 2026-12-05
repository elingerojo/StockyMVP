import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  output,
  signal,
} from "@angular/core";
import { StockyApi, esFalloDeRed, mensajeDeError, type MovimientoInput } from "./api";
import { ColaOffline } from "./offline/cola-offline.service";

type Verbo = "entrada" | "venta" | "merma" | "devolucion" | "ajuste";

const VERBOS: readonly { tipo: Verbo; etiqueta: string; signo: string }[] = [
  { tipo: "entrada", etiqueta: "Entrada", signo: "+" },
  { tipo: "venta", etiqueta: "Venta", signo: "−" },
  { tipo: "merma", etiqueta: "Merma", signo: "−" },
  { tipo: "devolucion", etiqueta: "Devolución", signo: "+" },
  { tipo: "ajuste", etiqueta: "Ajuste", signo: "±" },
];

/**
 * Pantalla de movimiento con verbos explícitos (F5). Cada intento lleva su
 * `client_movimiento_id`, así que un reintento por red no duplica el libro.
 */
@Component({
  selector: "app-movimiento",
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="flex flex-col gap-3 rounded-xl border border-slate-800 bg-slate-900/70 p-4">
      <header class="flex items-start justify-between gap-3">
        <div>
          <p class="text-[11px] uppercase tracking-wider text-slate-500">Movimiento de stock</p>
          <h3 class="text-base font-medium">
            {{ codigo() || "Variante" }}
            <span class="text-xs font-normal text-slate-500">· stock actual {{ stockActual() }}</span>
          </h3>
        </div>
        <button
          type="button"
          (click)="cerrar.emit()"
          class="text-xs text-slate-500 hover:text-slate-300"
        >
          Cerrar
        </button>
      </header>

      @if (error(); as texto) {
        <p class="rounded-lg border border-rose-800/60 bg-rose-950/40 p-2 text-sm text-rose-200" role="alert">
          {{ texto }}
        </p>
      }
      @if (aviso(); as texto) {
        <p class="rounded-lg border border-emerald-800/60 bg-emerald-950/40 p-2 text-sm text-emerald-200" role="status">
          {{ texto }}
        </p>
      }

      <div class="grid grid-cols-2 gap-2">
        @for (verbo of verbos; track verbo.tipo) {
          <button
            type="button"
            (click)="elegir(verbo.tipo)"
            [disabled]="ocupado()"
            class="rounded-lg border px-3 py-2 text-sm transition disabled:opacity-50"
            [class]="
              tipo() === verbo.tipo
                ? 'border-emerald-500 bg-emerald-950/40 text-emerald-100'
                : 'border-slate-700 bg-slate-950/60 text-slate-300 hover:border-slate-500'
            "
          >
            {{ verbo.etiqueta }} <span class="text-xs text-slate-500">{{ verbo.signo }}</span>
          </button>
        }
      </div>

      @if (tipo() === "ajuste") {
        <label class="flex items-center justify-between gap-3 text-sm text-slate-400">
          Sentido del ajuste
          <span class="flex gap-2">
            <button
              type="button"
              (click)="signo.set(1)"
              [disabled]="ocupado()"
              class="rounded-lg border px-3 py-1 text-sm"
              [class]="signo() === 1 ? 'border-emerald-500 text-emerald-200' : 'border-slate-700 text-slate-300'"
            >
              Suma
            </button>
            <button
              type="button"
              (click)="signo.set(-1)"
              [disabled]="ocupado()"
              class="rounded-lg border px-3 py-1 text-sm"
              [class]="signo() === -1 ? 'border-emerald-500 text-emerald-200' : 'border-slate-700 text-slate-300'"
            >
              Resta
            </button>
          </span>
        </label>
      }

      <label class="flex flex-col gap-1 text-xs text-slate-400">
        Cantidad
        <input
          type="number"
          min="1"
          step="1"
          inputmode="numeric"
          [value]="cantidad()"
          (input)="cantidad.set(valorNumerico($event))"
          [disabled]="ocupado()"
          class="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100"
        />
      </label>

      <label class="flex flex-col gap-1 text-xs text-slate-400">
        Nota (opcional)
        <input
          type="text"
          maxlength="2000"
          [value]="nota()"
          (input)="nota.set(valor($event))"
          [disabled]="ocupado()"
          class="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100"
        />
      </label>

      <button
        type="button"
        (click)="aplicar()"
        [disabled]="ocupado() || cantidad() < 1"
        class="w-full rounded-lg bg-slate-100 px-4 py-2.5 text-sm font-semibold text-slate-900 disabled:opacity-40"
      >
        {{ ocupado() ? "Registrando..." : textoBoton() }}
      </button>
      <p class="text-[11px] leading-relaxed text-slate-500">
        El stock es la suma del libro; una venta que dejaría negativo se rechaza con 409.
      </p>
    </section>
  `,
})
export class MovimientoComponent {
  private readonly api = inject(StockyApi);
  private readonly cola = inject(ColaOffline);

  readonly skuId = input.required<string>();
  readonly codigo = input<string | null>(null);
  readonly stockActual = input(0);

  readonly aplicado = output<{ stock: number }>();
  readonly cerrar = output<void>();

  protected readonly verbos = VERBOS;
  protected readonly tipo = signal<Verbo>("entrada");
  protected readonly cantidad = signal(1);
  protected readonly signo = signal<-1 | 1>(1);
  protected readonly nota = signal("");
  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly aviso = signal<string | null>(null);

  /** Se fija por envío: reintentar el mismo no duplica el movimiento. */
  private clientMovimientoId = crypto.randomUUID();

  protected readonly textoBoton = computed(() => {
    const verbo = VERBOS.find((item) => item.tipo === this.tipo());
    return `Registrar ${verbo?.etiqueta.toLowerCase() ?? "movimiento"}`;
  });

  protected valor(evento: Event): string {
    return (evento.target as HTMLInputElement).value;
  }

  protected valorNumerico(evento: Event): number {
    const numero = Number((evento.target as HTMLInputElement).value);
    return Number.isFinite(numero) && numero >= 1 ? Math.trunc(numero) : 1;
  }

  protected elegir(tipo: Verbo): void {
    if (this.ocupado()) return;
    this.tipo.set(tipo);
    this.error.set(null);
    this.aviso.set(null);
  }

  protected async aplicar(): Promise<void> {
    if (this.ocupado()) return;
    this.ocupado.set(true);
    this.error.set(null);
    this.aviso.set(null);

    const movimiento: MovimientoInput = {
      sku_id: this.skuId(),
      tipo: this.tipo(),
      cantidad: this.cantidad(),
      client_movimiento_id: this.clientMovimientoId,
      ...(this.nota().trim() ? { nota: this.nota().trim() } : {}),
      ...(this.tipo() === "ajuste" ? { signo: this.signo() } : {}),
    };

    try {
      const response = await this.api.registrarMovimiento(movimiento);
      this.aviso.set(`Movimiento registrado. Stock: ${response.stock}.`);
      this.aplicado.emit({ stock: response.stock });
      // Un movimiento nuevo exige otro identificador de idempotencia.
      this.clientMovimientoId = crypto.randomUUID();
    } catch (error) {
      // Sin red, el libro no se pierde: espera en la cola con su client_movimiento_id.
      if (esFalloDeRed(error) && (await this.cola.encolarMovimiento(movimiento))) {
        this.aviso.set(
          "Sin red: el movimiento quedó en la cola local y se registrará al volver la conexión.",
        );
        this.clientMovimientoId = crypto.randomUUID();
      } else {
        this.error.set(mensajeDeError(error));
      }
    } finally {
      this.ocupado.set(false);
    }
  }
}
