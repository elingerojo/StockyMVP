import {
  ChangeDetectionStrategy,
  Component,
  computed,
  input,
  linkedSignal,
  output,
  signal,
} from "@angular/core";
import {
  candidatosDeNivel,
  categoriaSugerida,
  deltaTexto,
  etiquetaDeCandidato,
  puntajeTexto,
  textoDeMotivo,
  uiDeSalida,
  variantesDeProducto,
  type Candidato,
  type CapturaResponse,
} from "@stocky/shared";

/**
 * Pantalla de resultado conmutada por `salida` (F2).
 *
 * La app propone y la persona confirma: aquí no se recalcula la decisión ni se
 * filtra el universo. Toda pantalla conserva al final la salida no bloqueante
 * "Dejar pendiente de triage", que no es la acción principal (00 §1.4).
 */
@Component({
  selector: "app-resultado",
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="flex flex-col gap-4">
      <header class="flex flex-col gap-1">
        <p class="text-[11px] font-medium uppercase tracking-wider text-slate-500">
          {{ ui().titulo }}
        </p>
        <h2 class="text-xl font-semibold leading-tight">{{ motivo() }}</h2>
        <p class="text-sm leading-relaxed text-slate-400">{{ ui().detalle }}</p>
      </header>

      @if (aviso(); as texto) {
        <p
          class="rounded-lg border border-emerald-800/60 bg-emerald-950/40 p-3 text-sm text-emerald-200"
          role="status"
        >
          {{ texto }}
        </p>
      }

      @switch (respuesta().salida) {
        @case ("E0_V") {
          @if (skus()[0]; as sku) {
            <article class="rounded-xl border border-emerald-700/60 bg-slate-900/70 p-4">
              <div class="flex items-start justify-between gap-3">
                <div class="min-w-0">
                  <p class="text-[11px] uppercase tracking-wider text-emerald-300">Variante</p>
                  <h3 class="truncate text-lg font-medium">{{ etiqueta(sku) }}</h3>
                  @if (sku.nombre) {
                    <p class="truncate text-sm text-slate-400">{{ sku.nombre }}</p>
                  }
                </div>
                <span
                  class="shrink-0 rounded-full bg-emerald-900/60 px-2 py-1 text-xs text-emerald-200"
                >
                  {{ puntaje(sku.score) }}
                </span>
              </div>
              @if (delta(sku); as valor) {
                <p class="mt-2 text-xs text-slate-500">ΔE {{ valor }} frente al color de la variante</p>
              }
            </article>
          } @else {
            <p
              class="rounded-lg border border-amber-800/60 bg-amber-950/30 p-3 text-sm text-amber-200"
            >
              La respuesta no trajo la variante ganadora. Repite la captura.
            </p>
          }
        }

        @case ("E0_M") {
          @if (productoTop(); as modelo) {
            <article class="rounded-xl border border-slate-700 bg-slate-900/70 p-4">
              <p class="text-[11px] uppercase tracking-wider text-slate-400">Modelo</p>
              <h3 class="truncate text-lg font-medium">{{ etiqueta(modelo) }}</h3>
              @if (modelo.nombre) {
                <p class="truncate text-sm text-slate-400">{{ modelo.nombre }}</p>
              }
              <p class="mt-1 text-xs text-slate-500">{{ puntaje(modelo.score) }} de parecido</p>
            </article>
          }
        }

        @case ("E1") {
          <div class="grid grid-cols-2 gap-2">
            @for (c of respuesta().candidatos; track c.nivel + ":" + c.id) {
              <button
                type="button"
                (click)="elegirCandidato(c)"
                [disabled]="ocupado() || !!aviso()"
                class="flex flex-col gap-1 rounded-lg border px-3 py-2 text-left text-sm transition disabled:opacity-50"
                [class]="
                  seleccion() === c.id
                    ? 'border-emerald-500 bg-emerald-950/40'
                    : 'border-slate-800 bg-slate-900/50 hover:border-slate-600'
                "
              >
                <span class="text-[10px] uppercase tracking-wider text-slate-500">{{ c.nivel }}</span>
                <span class="truncate font-medium">{{ etiqueta(c) }}</span>
                <span class="text-xs text-slate-400">{{ puntaje(c.score) }}</span>
              </button>
            } @empty {
              <p
                class="col-span-2 rounded-lg border border-slate-800 bg-slate-900/50 p-3 text-sm text-slate-400"
              >
                El vecindario llegó vacío. Da de alta la pieza o déjala pendiente de triage.
              </p>
            }
          </div>
          @if (respuesta().candidatos.length > 0) {
            <button
              type="button"
              (click)="pedirAltaNueva()"
              [disabled]="ocupado() || !!aviso()"
              class="w-full rounded-lg border border-slate-700 px-4 py-2 text-sm text-slate-300 disabled:opacity-50"
            >
              Ninguno de estos / Dar de alta
            </button>
          }
        }

        @case ("CATEGORIAS") {
          @if (categorias().length > 0) {
            <div class="grid grid-cols-2 gap-2">
              @for (c of categorias(); track c.id) {
                <button
                  type="button"
                  (click)="elegirCategoria.emit({ categoriaId: c.id })"
                  [disabled]="ocupado() || !!aviso()"
                  class="rounded-lg border border-slate-800 bg-slate-900/50 px-3 py-3 text-left text-sm transition hover:border-slate-600 disabled:opacity-50"
                >
                  <span class="block truncate font-medium">{{ etiqueta(c) }}</span>
                  <span class="text-xs text-slate-400">{{ puntaje(c.score) }}</span>
                </button>
              }
            </div>
            <p class="text-xs text-slate-500">
              Al elegir una categoría se repite la búsqueda con la misma foto, sin volver a subirla.
            </p>
          } @else {
            <p
              class="rounded-lg border border-slate-800 bg-slate-900/50 p-3 text-sm text-slate-400"
            >
              No hay categorías en el vecindario. Puedes dejar la pieza pendiente de triage.
            </p>
          }
        }

        @case ("ALTA_MANUAL") {
          <p
            class="rounded-lg border border-slate-800 bg-slate-900/50 p-3 text-sm text-slate-400"
          >
            La base no ofrece una identidad para esta foto. El alta queda lista con lo que
            sí se pudo sugerir.
          </p>
        }
      }

      @if (muestraVariantes()) {
        <section class="flex flex-col gap-2">
          <p class="text-[11px] uppercase tracking-wider text-slate-500">Variantes conocidas</p>
          @for (sku of variantes(); track sku.id) {
            <button
              type="button"
              (click)="seleccionarSku(sku.id)"
              [disabled]="ocupado() || !!aviso()"
              class="flex items-center justify-between gap-3 rounded-lg border px-3 py-2 text-left text-sm transition disabled:opacity-50"
              [class]="
                seleccion() === sku.id
                  ? 'border-emerald-500 bg-emerald-950/40'
                  : 'border-slate-800 bg-slate-900/50 hover:border-slate-600'
              "
            >
              <span class="truncate">{{ etiqueta(sku) }}</span>
              <span class="shrink-0 text-xs text-slate-400">{{ puntaje(sku.score) }}</span>
            </button>
          } @empty {
            <p
              class="rounded-lg border border-slate-800 bg-slate-900/50 p-3 text-sm text-slate-400"
            >
              El modelo no tiene variantes separables en el vecindario.
            </p>
          }
        </section>
      }

      @if (muestraCrearVariante()) {
        <button
          type="button"
          (click)="pedirAltaVariante()"
          [disabled]="ocupado() || !!aviso()"
          class="w-full rounded-lg border border-emerald-700/60 bg-emerald-950/30 px-4 py-2.5 text-sm font-medium text-emerald-200 disabled:opacity-50"
        >
          Crear variante
        </button>
      }

      @if (skuSeleccionado(); as sku) {
        <section class="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
          <p class="text-[11px] uppercase tracking-wider text-slate-500">Seleccionada</p>
          <h3 class="mt-0.5 truncate font-medium">{{ etiqueta(sku) }}</h3>
          <div class="mt-3 flex items-center justify-between gap-3">
            <label for="cantidad" class="text-sm text-slate-400">Cantidad</label>
            <div class="flex items-center gap-2">
              <button
                type="button"
                (click)="cambiarCantidad(-1)"
                [disabled]="cantidad() <= 1 || ocupado() || !!aviso()"
                aria-label="Restar uno"
                class="size-8 rounded-lg border border-slate-700 text-slate-200 disabled:opacity-40"
              >
                −
              </button>
              <input
                id="cantidad"
                type="number"
                inputmode="numeric"
                min="1"
                step="1"
                [value]="cantidad()"
                (input)="fijarCantidad($event)"
                [disabled]="ocupado() || !!aviso()"
                class="w-14 rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 text-center text-sm"
              />
              <button
                type="button"
                (click)="cambiarCantidad(1)"
                [disabled]="ocupado() || !!aviso()"
                aria-label="Sumar uno"
                class="size-8 rounded-lg border border-slate-700 text-slate-200 disabled:opacity-40"
              >
                +
              </button>
            </div>
          </div>
          <button
            type="button"
            (click)="confirmarSeleccion()"
            [disabled]="ocupado() || !!aviso()"
            class="mt-4 w-full rounded-lg bg-slate-100 px-4 py-2.5 text-sm font-semibold text-slate-900 disabled:opacity-40"
          >
            {{ ocupado() ? "Confirmando..." : "Es esta · Confirmar" }}
          </button>
        </section>
      }

      @if (muestraAlta()) {
        <section class="flex flex-col gap-2 rounded-xl border border-slate-800 bg-slate-900/60 p-4">
          <p class="text-[11px] uppercase tracking-wider text-slate-400">Alta de la pieza</p>
          @if (sugerida(); as categoria) {
            <p class="text-sm">
              Categoría sugerida: <span class="font-medium">{{ etiqueta(categoria) }}</span>
            </p>
          } @else {
            <p class="text-sm text-slate-400">
              Sin categoría sugerida: el alta usará
              <span class="font-medium text-slate-300">por-definir</span>.
            </p>
          }
          @if (productoTop(); as modelo) {
            <p class="text-sm text-slate-400">
              Modelo sugerido: <span class="text-slate-300">{{ etiqueta(modelo) }}</span>
            </p>
          }
          <button
            type="button"
            (click)="pedirAltaNueva()"
            [disabled]="ocupado() || !!aviso()"
            class="mt-1 w-full rounded-lg bg-slate-100 px-4 py-2.5 text-sm font-semibold text-slate-900 disabled:opacity-40"
          >
            Abrir formulario de alta
          </button>
        </section>
      }

      <footer class="mt-1 flex flex-col gap-2 border-t border-slate-800 pt-3">
        <button
          type="button"
          (click)="derivar.emit()"
          [disabled]="ocupado() || !!aviso()"
          class="self-start text-left text-xs text-slate-500 underline-offset-2 hover:text-slate-300 hover:underline disabled:opacity-40"
        >
          Dejar pendiente de triage
        </button>
        @if (skuSeleccionado(); as sku) {
          <button
            type="button"
            (click)="ficha.emit({ skuId: sku.id })"
            class="self-start text-xs text-emerald-400 underline-offset-2 hover:text-emerald-300 hover:underline"
          >
            Ver ficha y stock
          </button>
        }
        <button
          type="button"
          data-testid="nueva-captura"
          (click)="nueva.emit()"
          class="self-start text-xs text-slate-400 hover:text-slate-200"
        >
          Nueva captura
        </button>
      </footer>
    </section>
  `,
})
export class ResultadoComponent {
  readonly respuesta = input.required<CapturaResponse>();
  readonly ocupado = input(false);
  readonly aviso = input<string | null>(null);

  readonly confirmar = output<{ skuId: string; cantidad: number }>();
  readonly elegirCategoria = output<{ categoriaId: string }>();
  readonly derivar = output<void>();
  readonly nueva = output<void>();
  /** Abre el formulario de alta; `productoId` lo convierte en variante. */
  readonly alta = output<{ productoId: string | null }>();
  /** Abre la ficha de la variante confirmada (F5). */
  readonly ficha = output<{ skuId: string }>();

  protected readonly ui = computed(() => uiDeSalida(this.respuesta().salida));
  protected readonly motivo = computed(() => textoDeMotivo(this.respuesta().motivo));

  protected readonly skus = computed(() => candidatosDeNivel(this.respuesta().candidatos, "SKU"));
  protected readonly productos = computed(() =>
    candidatosDeNivel(this.respuesta().candidatos, "PRODUCTO"),
  );
  protected readonly categorias = computed(() =>
    candidatosDeNivel(this.respuesta().candidatos, "CATEGORIA"),
  );
  protected readonly sugerida = computed(() => categoriaSugerida(this.respuesta().candidatos));

  private readonly modeloElegido = signal<Candidato | null>(null);
  private readonly altaSolicitada = signal(false);

  /**
   * E0_V ya pasó `sE0` en el servidor, así que se preselecciona. En E0_M o E1
   * no se preselecciona nada: elegir es la confirmación humana.
   */
  protected readonly seleccion = linkedSignal<CapturaResponse, string | null>({
    source: this.respuesta,
    computation: (respuesta) =>
      respuesta.salida === "E0_V"
        ? (candidatosDeNivel(respuesta.candidatos, "SKU")[0]?.id ?? null)
        : null,
  });

  protected readonly cantidad = linkedSignal({ source: this.respuesta, computation: () => 1 });

  protected readonly productoTop = computed<Candidato | null>(
    () => this.modeloElegido() ?? this.productos()[0] ?? null,
  );

  protected readonly variantes = computed<Candidato[]>(() => {
    const modelo = this.productoTop();
    const propias = variantesDeProducto(this.respuesta().candidatos, modelo?.id);
    return propias.length > 0 ? propias : this.skus();
  });

  protected readonly skuSeleccionado = computed<Candidato | null>(
    () => this.skus().find((candidato) => candidato.id === this.seleccion()) ?? null,
  );

  protected readonly muestraVariantes = computed(
    () => this.ui().muestraVariantes || this.modeloElegido() !== null,
  );

  protected readonly muestraCrearVariante = computed(
    () =>
      (this.ui().accion === "crear_variante" || this.modeloElegido() !== null) &&
      this.skuSeleccionado() === null,
  );

  protected readonly muestraAlta = computed(() => this.ui().muestraAlta || this.altaSolicitada());

  protected etiqueta(candidato: Candidato): string {
    return etiquetaDeCandidato(candidato);
  }

  protected puntaje(score: number): string {
    return puntajeTexto(score);
  }

  protected delta(candidato: Candidato): string | null {
    return deltaTexto(candidato);
  }

  protected seleccionarSku(skuId: string): void {
    if (this.ocupado() || this.aviso()) return;
    this.seleccion.set(skuId);
  }

  /** En E1, elegir un SKU es confirmar; elegir un PRODUCTO abre la variante. */
  protected elegirCandidato(candidato: Candidato): void {
    if (this.ocupado() || this.aviso()) return;
    if (candidato.nivel === "SKU") {
      this.seleccion.set(candidato.id);
      return;
    }
    if (candidato.nivel === "PRODUCTO") {
      this.modeloElegido.set(candidato);
      this.altaSolicitada.set(true);
    }
  }

  protected pedirAltaNueva(): void {
    if (this.ocupado() || this.aviso()) return;
    this.alta.emit({ productoId: null });
  }

  protected pedirAltaVariante(): void {
    if (this.ocupado() || this.aviso()) return;
    this.alta.emit({ productoId: this.productoTop()?.id ?? null });
  }

  protected cambiarCantidad(delta: number): void {
    this.cantidad.set(Math.max(1, this.cantidad() + delta));
  }

  protected fijarCantidad(event: Event): void {
    const valor = Number((event.target as HTMLInputElement).value);
    this.cantidad.set(Number.isFinite(valor) && valor >= 1 ? Math.floor(valor) : 1);
  }

  protected confirmarSeleccion(): void {
    const sku = this.skuSeleccionado();
    if (!sku || this.ocupado() || this.aviso()) return;
    this.confirmar.emit({ skuId: sku.id, cantidad: this.cantidad() });
  }
}
