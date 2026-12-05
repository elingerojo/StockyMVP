import { ChangeDetectionStrategy, Component, computed, inject, output, signal } from "@angular/core";
import type { CapturaAuditoria, PendienteTriageApi } from "@stocky/shared";
import { StockyApi, mensajeDeError } from "./api";

type Vista = "auditoria" | "pendientes";

/**
 * F7 — auditoría y pendientes de triage.
 *
 * La pantalla es elevada: sin `elevada_hasta` vigente el API responde `403` y
 * aquí se pide el PIN. La captura se muestra completa —decisión, motivo, Top-12
 * por nivel, métricas y latencias— y, cuando el barrido ya retiró el pixel, se
 * marca en lugar de firmar una URL inexistente (I33).
 */
@Component({
  selector: "app-auditoria",
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="flex flex-col gap-4 rounded-xl border border-slate-800 bg-slate-900/60 p-4">
      <header class="flex items-start justify-between gap-3">
        <div>
          <h2 class="text-xs font-medium uppercase tracking-wider text-slate-400">
            Auditoría
          </h2>
          <p class="mt-1 text-xs text-slate-500">
            Cada captura conserva su decisión, su motivo y el nivel de cada candidato.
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

      @if (requierePin()) {
        <div class="flex flex-col gap-2 rounded-lg border border-amber-800/60 bg-amber-950/30 p-3">
          <p class="text-sm text-amber-200">
            Esta pantalla exige la sesión elevada. Escribe el PIN de administración.
          </p>
          <input
            type="password"
            inputmode="numeric"
            [value]="pin()"
            (input)="cambiarPin($event)"
            placeholder="ADMIN_PIN"
            class="rounded-lg border border-amber-800 bg-slate-950/60 px-3 py-2 text-sm text-slate-100"
          />
          <button
            type="button"
            (click)="elevar()"
            [disabled]="pin() === '' || elevando()"
            class="rounded-lg bg-amber-400 px-3 py-2 text-sm font-medium text-amber-950 disabled:opacity-50"
          >
            {{ elevando() ? "Elevando..." : "Elevar 15 minutos" }}
          </button>
        </div>
      }

      @if (mensaje(); as texto) {
        <p class="rounded-lg border border-rose-800/60 bg-rose-950/40 p-2 text-xs text-rose-200">
          {{ texto }}
        </p>
      }

      <div class="flex gap-2">
        <button
          type="button"
          (click)="cambiarVista('auditoria')"
          class="rounded-lg px-3 py-1.5 text-xs font-medium"
          [class]="vista() === 'auditoria' ? 'bg-slate-100 text-slate-900' : 'border border-slate-700 text-slate-300'"
        >
          Capturas
        </button>
        <button
          type="button"
          (click)="cambiarVista('pendientes')"
          class="rounded-lg px-3 py-1.5 text-xs font-medium"
          [class]="vista() === 'pendientes' ? 'bg-slate-100 text-slate-900' : 'border border-slate-700 text-slate-300'"
        >
          Pendientes de triage ({{ pendientes().length }})
        </button>
      </div>

      @if (vista() === "auditoria") {
        <div class="grid grid-cols-2 gap-2">
          <label class="flex flex-col gap-1 text-[11px] text-slate-400">
            Decisión
            <select
              [value]="decision()"
              (change)="cambiarDecision($event)"
              class="rounded-lg border border-slate-700 bg-slate-950/60 px-2 py-1.5 text-xs text-slate-100"
            >
              <option value="">Todas</option>
              <option value="PRODUCTOS">PRODUCTOS</option>
              <option value="CATEGORIAS">CATEGORIAS</option>
              <option value="ALTA_MANUAL">ALTA_MANUAL</option>
            </select>
          </label>
          <label class="flex flex-col gap-1 text-[11px] text-slate-400">
            Salida
            <select
              [value]="salida()"
              (change)="cambiarSalida($event)"
              class="rounded-lg border border-slate-700 bg-slate-950/60 px-2 py-1.5 text-xs text-slate-100"
            >
              <option value="">Todas</option>
              <option value="E0_V">E0_V</option>
              <option value="E0_M">E0_M</option>
              <option value="E1">E1</option>
              <option value="CATEGORIAS">CATEGORIAS</option>
              <option value="ALTA_MANUAL">ALTA_MANUAL</option>
            </select>
          </label>
          <label class="col-span-2 flex flex-col gap-1 text-[11px] text-slate-400">
            Motivo
            <input
              type="text"
              [value]="motivo()"
              (input)="cambiarMotivo($event)"
              placeholder="cold_start, zona_gris..."
              class="rounded-lg border border-slate-700 bg-slate-950/60 px-2 py-1.5 text-xs text-slate-100"
            />
          </label>
        </div>
        <button
          type="button"
          (click)="cargar()"
          [disabled]="cargando()"
          class="rounded-lg bg-slate-100 px-3 py-2 text-sm font-semibold text-slate-900 disabled:opacity-50"
        >
          {{ cargando() ? "Cargando..." : "Aplicar filtros" }}
        </button>

        @for (captura of capturas(); track captura.captura_id) {
          <button
            type="button"
            (click)="abrir(captura)"
            class="flex items-center justify-between gap-3 rounded-lg border border-slate-800 bg-slate-950/50 px-3 py-2 text-left text-sm hover:border-slate-600"
          >
            <span class="truncate">
              {{ captura.salida }} · {{ captura.motivo }}
            </span>
            <span class="shrink-0 text-[11px] text-slate-500">
              {{ captura.fechaTexto }}
            </span>
          </button>
        } @empty {
          <p class="text-xs text-slate-500">Sin capturas para estos filtros.</p>
        }
      } @else {
        @for (pendiente of pendientes(); track pendiente.captura_id) {
          <article class="rounded-lg border border-slate-800 bg-slate-950/50 p-3 text-sm">
            <div class="flex items-center justify-between gap-2">
              <span class="font-medium text-slate-200">{{ pendiente.salida }} · {{ pendiente.motivo }}</span>
              <span class="text-[11px] text-slate-500">{{ pendiente.antiguedad_dias }} d</span>
            </div>
            <p class="mt-1 text-[11px] text-slate-400">
              Decisión original: {{ pendiente.decision }} · Derivado el
              {{ pendiente.derivado_en }}
            </p>
            <p class="mt-1 text-[11px]" [class]="pendiente.resuelto ? 'text-emerald-300' : 'text-amber-300'">
              {{ pendiente.resuelto ? "Resuelto por un feedback posterior" : "Sin resolver" }}
              @if (pendiente.medios_retirados) {
                · medios retirados (se revisa por metadata)
              }
            </p>
          </article>
        } @empty {
          <p class="text-xs text-slate-500">No hay pendientes de triage.</p>
        }
      }

      @if (seleccion(); as captura) {
        <details open class="rounded-lg border border-slate-700 bg-slate-950/60 p-3 text-xs">
          <summary class="cursor-pointer text-sm font-medium text-slate-200">
            Detalle {{ captura.salida }} · {{ captura.motivo }}
          </summary>
          <dl class="mt-2 grid grid-cols-2 gap-1 text-slate-400">
            <dt>Decisión</dt><dd class="text-slate-200">{{ captura.decision }}</dd>
            <dt>Parámetros</dt><dd class="text-slate-200">v{{ captura.parametros_version }}</dd>
            <dt>Presentación</dt><dd class="text-slate-200">v{{ captura.presentacion_version }}</dd>
            <dt>s1 / gap</dt>
            <dd class="text-slate-200">{{ captura.metricas.s1 }} / {{ captura.metricas.gap }}</dd>
            <dt>Medios</dt>
            <dd class="text-slate-200">
              {{ captura.medios_retirados_en ? "retirados el " + captura.medios_retirados_en : "disponibles" }}
            </dd>
          </dl>
          <p class="mt-2 text-[11px] uppercase tracking-wider text-slate-500">Candidatos</p>
          @for (candidato of captura.candidatos; track candidato.id) {
            <div class="mt-1 flex items-center justify-between gap-2 border-t border-slate-800 pt-1">
              <span class="truncate text-slate-300">
                {{ candidato.nivel }} · {{ candidato.nombre ?? candidato.codigo ?? candidato.id }}
              </span>
              <span class="shrink-0 text-slate-500">
                {{ candidato.score }}
                @if (candidato.delta_e !== undefined) {
                  · ΔE {{ candidato.delta_e }}
                }
              </span>
            </div>
          } @empty {
            <p class="mt-1 text-slate-500">Sin candidatos: la captura no tuvo vecindario.</p>
          }
        </details>
      }
    </section>
  `,
})
export class AuditoriaComponent {
  private readonly api = inject(StockyApi);

  readonly cerrar = output<void>();

  protected readonly vista = signal<Vista>("auditoria");
  protected readonly requierePin = signal(false);
  protected readonly pin = signal("");
  protected readonly elevando = signal(false);
  protected readonly cargando = signal(false);
  protected readonly mensaje = signal<string | null>(null);

  protected readonly decision = signal("");
  protected readonly salida = signal("");
  protected readonly motivo = signal("");

  protected readonly capturas = signal<Array<CapturaAuditoria & { fechaTexto: string }>>([]);
  protected readonly pendientes = signal<PendienteTriageApi[]>([]);
  protected readonly seleccion = signal<(CapturaAuditoria & { fechaTexto: string }) | null>(null);

  protected readonly total = computed(() => this.capturas().length);

  constructor() {
    void this.cargar();
    void this.cargarPendientes();
  }

  protected cambiarPin(event: Event): void {
    this.pin.set((event.target as HTMLInputElement).value);
  }

  protected cambiarDecision(event: Event): void {
    this.decision.set((event.target as HTMLSelectElement).value);
  }

  protected cambiarSalida(event: Event): void {
    this.salida.set((event.target as HTMLSelectElement).value);
  }

  protected cambiarMotivo(event: Event): void {
    this.motivo.set((event.target as HTMLInputElement).value);
  }

  protected cambiarVista(vista: Vista): void {
    this.vista.set(vista);
    if (vista === "pendientes") void this.cargarPendientes();
  }

  protected async elevar(): Promise<void> {
    this.elevando.set(true);
    this.mensaje.set(null);
    try {
      await this.api.elevar(this.pin());
      this.pin.set("");
      this.requierePin.set(false);
      await this.cargar();
      await this.cargarPendientes();
    } catch (error) {
      this.mensaje.set(mensajeDeError(error));
    } finally {
      this.elevando.set(false);
    }
  }

  protected async cargar(): Promise<void> {
    this.cargando.set(true);
    this.mensaje.set(null);
    try {
      const respuesta = await this.api.listarCapturas({
        limit: 50,
        decision: this.decision() || undefined,
        salida: this.salida() || undefined,
        motivo: this.motivo() || undefined,
      });
      this.capturas.set(respuesta.capturas.map((captura) => this.conFecha(captura)));
      this.requierePin.set(false);
    } catch (error) {
      if (this.esFaltaElevacion(error)) {
        this.requierePin.set(true);
      } else {
        this.mensaje.set(mensajeDeError(error));
      }
    } finally {
      this.cargando.set(false);
    }
  }

  protected async cargarPendientes(): Promise<void> {
    try {
      const respuesta = await this.api.pendientes();
      this.pendientes.set(respuesta.capturas);
      this.requierePin.set(false);
    } catch (error) {
      if (this.esFaltaElevacion(error)) {
        this.requierePin.set(true);
      } else {
        this.mensaje.set(mensajeDeError(error));
      }
    }
  }

  protected abrir(captura: CapturaAuditoria & { fechaTexto: string }): void {
    this.seleccion.set(captura);
  }

  private conFecha(captura: CapturaAuditoria): CapturaAuditoria & { fechaTexto: string } {
    return { ...captura, fechaTexto: new Date(captura.creado_en).toLocaleString() };
  }

  private esFaltaElevacion(error: unknown): boolean {
    return (
      typeof error === "object" &&
      error !== null &&
      "status" in error &&
      (error as { status?: number }).status === 403
    );
  }
}
