import { ChangeDetectionStrategy, Component, inject, output, signal } from "@angular/core";
import {
  antiguedadTexto,
  type DispositivoApi,
  type ExperienciaApi,
  type NivelExperiencia,
  type NivelHistorialItem,
  type SkuListItem,
} from "@stocky/shared";
import { StockyApi, mensajeDeError } from "./api";
import { AuditoriaComponent } from "./auditoria.component";
import { BorradoresComponent } from "./borradores.component";
import { NivelActual } from "./nivel";

type Tab = "nivel" | "catalogo" | "inventario" | "pendientes" | "aparatos";

const NIVELES: NivelExperiencia[] = ["principiante", "intermedio", "avanzado"];

/**
 * F8 — shell `/admin`.
 *
 * Reúne lo que exige elevación: nivel de experiencia, historial, catálogo
 * (borradores y fusión), inventario, pendientes de triage y aparatos. La
 * elevación se pide en el servidor; aquí solo se refleja el `403`.
 */
@Component({
  selector: "app-admin",
  standalone: true,
  imports: [BorradoresComponent, AuditoriaComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="flex flex-col gap-4 rounded-xl border border-slate-800 bg-slate-900/60 p-4">
      <header class="flex items-start justify-between gap-3">
        <div>
          <p class="text-[11px] font-medium uppercase tracking-wider text-slate-500">Administración</p>
          <h2 class="text-xl font-semibold leading-tight">Panel de la tienda</h2>
          @if (experiencia(); as exp) {
            <p class="mt-1 text-xs text-slate-400">
              Nivel efectivo
              <span class="rounded-full bg-slate-800 px-2 py-0.5 text-slate-100">{{ exp.nivel.efectivo }}</span>
              @if (exp.nivel.preset) {
                · preset de esta sesión: {{ exp.nivel.preset }}
              }
              · persistente: {{ exp.nivel.persistente }}
            </p>
          }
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
            (input)="pin.set(valor($event))"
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
      @if (aviso(); as texto) {
        <p class="rounded-lg border border-emerald-800/60 bg-emerald-950/40 p-2 text-xs text-emerald-200">
          {{ texto }}
        </p>
      }

      <nav class="flex flex-wrap gap-2">
        @for (item of tabs; track item.id) {
          <button
            type="button"
            (click)="tab.set(item.id)"
            class="rounded-lg px-3 py-1.5 text-xs font-medium"
            [class]="tab() === item.id ? 'bg-slate-100 text-slate-900' : 'border border-slate-700 text-slate-300'"
          >
            {{ item.nombre }}
          </button>
        }
      </nav>

      @switch (tab()) {
        @case ("nivel") {
          @if (experiencia(); as exp) {
            <section class="flex flex-col gap-3 rounded-lg border border-slate-800 bg-slate-950/50 p-3">
              <div class="grid grid-cols-2 gap-2 text-xs text-slate-400">
                <span>Altas</span><span class="text-slate-200">{{ exp.actividad.altas }}</span>
                <span>Capturas</span><span class="text-slate-200">{{ exp.actividad.capturas }}</span>
                <span>Consultas</span><span class="text-slate-200">{{ exp.actividad.consultas }}</span>
                <span>Correcciones</span><span class="text-slate-200">{{ exp.actividad.correcciones }}</span>
              </div>
              <p class="text-[11px] text-slate-500">
                P1: {{ exp.promocion.altas }} altas · {{ exp.promocion.capturas }} capturas ·
                {{ exp.promocion.consultas }} consultas · amplitud {{ exp.promocion.amplitud }}.
              </p>
              <div class="flex flex-col gap-2">
                <label class="flex flex-col gap-1 text-xs text-slate-400">
                  Nivel persistente
                  <select
                    [value]="nivelSeleccionado()"
                    (change)="cambiarNivelSeleccionado($event)"
                    class="rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-sm text-slate-100"
                  >
                    @for (nivel of niveles; track nivel) {
                      <option [value]="nivel">{{ nivel }}</option>
                    }
                  </select>
                </label>
                <button
                  type="button"
                  (click)="cambiarNivel()"
                  [disabled]="guardandoNivel()"
                  class="rounded-lg bg-slate-100 px-3 py-2 text-sm font-semibold text-slate-900 disabled:opacity-50"
                >
                  {{ guardandoNivel() ? "Guardando..." : "Cambiar nivel persistente" }}
                </button>
                <label class="flex flex-col gap-1 text-xs text-slate-400">
                  Preset de esta sesión (no cambia el persistente)
                  <select
                    [value]="presetSeleccionado()"
                    (change)="presetSeleccionado.set(nivelDe($event))"
                    class="rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-sm text-slate-100"
                  >
                    @for (nivel of niveles; track nivel) {
                      <option [value]="nivel">{{ nivel }}</option>
                    }
                  </select>
                </label>
                <button
                  type="button"
                  (click)="aplicarPreset()"
                  class="rounded-lg border border-slate-700 px-3 py-2 text-sm text-slate-300"
                >
                  Aplicar preset a esta pestaña
                </button>
              </div>
              <div class="flex flex-col gap-1">
                <p class="text-[11px] uppercase tracking-wider text-slate-500">
                  Historial (últimos {{ historial().length }})
                </p>
                @for (cambio of historial(); track cambio.id) {
                  <div class="flex items-center justify-between gap-2 border-t border-slate-800 pt-1 text-[11px]">
                    <span class="text-slate-300">
                      {{ cambio.nivel_anterior }} → {{ cambio.nivel_nuevo }}
                    </span>
                    <span class="text-slate-500">{{ cambio.origen }} · {{ cambio.rol }}</span>
                  </div>
                } @empty {
                  <p class="text-xs text-slate-500">Sin cambios registrados.</p>
                }
              </div>
            </section>
          }
        }
        @case ("catalogo") {
          <app-borradores (cerrar)="tab.set('nivel')" />
          <section class="flex flex-col gap-2 rounded-lg border border-slate-800 bg-slate-950/50 p-3">
            <p class="text-xs font-medium uppercase tracking-wider text-slate-500">Fusionar modelos</p>
            <p class="text-[11px] text-slate-500">
              Fusionar es la única acción de esta lista que vive en /admin. Conserva variantes y
              referencias; borra padres vacíos.
            </p>
            <input
              type="text"
              [value]="mergePadre()"
              (input)="mergePadre.set(valor($event))"
              placeholder="producto que sobrevive (uuid)"
              class="rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs text-slate-100"
            />
            <input
              type="text"
              [value]="mergeAbsorber()"
              (input)="mergeAbsorber.set(valor($event))"
              placeholder="ids a absorber, separados por coma"
              class="rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs text-slate-100"
            />
            <button
              type="button"
              (click)="fusionar()"
              [disabled]="fusionando()"
              class="rounded-lg border border-slate-700 px-3 py-1.5 text-xs text-slate-300 disabled:opacity-50"
            >
              {{ fusionando() ? "Fusionando..." : "Fusionar" }}
            </button>
          </section>
        }
        @case ("inventario") {
          <section class="flex flex-col gap-2">
            <div class="flex gap-2">
              <input
                type="text"
                [value]="busqueda()"
                (input)="busqueda.set(valor($event))"
                placeholder="Buscar por nombre o código"
                class="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs text-slate-100"
              />
              <button
                type="button"
                (click)="cargarInventario()"
                class="rounded-lg border border-slate-700 px-3 py-1.5 text-xs text-slate-300"
              >
                Buscar
              </button>
            </div>
            @for (sku of inventario(); track sku.id) {
              <article class="rounded-lg border border-slate-800 bg-slate-950/50 p-2 text-xs">
                <div class="flex items-center justify-between gap-2">
                  <span class="truncate text-slate-200">
                    {{ sku.nombre_producto }} · {{ sku.codigo ?? "sin código" }}
                  </span>
                  <span class="shrink-0 text-slate-500">{{ sku.stock }} en stock</span>
                </div>
                <p class="mt-1 text-[11px] text-slate-500">
                  {{ sku.estado_catalogo }} · {{ sku.estado_ciclo_vida }} ·
                  {{ antiguedad(sku.creado_en) }}
                </p>
              </article>
            } @empty {
              <p class="text-xs text-slate-500">Sin resultados.</p>
            }
          </section>
        }
        @case ("pendientes") {
          <app-auditoria (cerrar)="tab.set('nivel')" />
        }
        @case ("aparatos") {
          <section class="flex flex-col gap-3">
            <div class="flex flex-col gap-2 rounded-lg border border-slate-800 bg-slate-950/50 p-3">
              <p class="text-xs font-medium uppercase tracking-wider text-slate-500">
                Invitación de un solo uso (72 h)
              </p>
              <input
                type="text"
                [value]="etiqueta()"
                (input)="etiqueta.set(valor($event))"
                placeholder="Etiqueta del aparato"
                class="rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs text-slate-100"
              />
              <button
                type="button"
                (click)="generarInvitacion()"
                [disabled]="etiqueta().trim() === '' || generando()"
                class="rounded-lg bg-slate-100 px-3 py-2 text-sm font-semibold text-slate-900 disabled:opacity-50"
              >
                {{ generando() ? "Generando..." : "Generar invitación" }}
              </button>
              @if (invitacionLink(); as link) {
                <p class="break-all rounded-lg bg-slate-900 p-2 text-[11px] text-emerald-200">
                  {{ link }}
                </p>
                <p class="text-[11px] text-slate-500">
                  Compártelo una sola vez: el token viaja en el fragmento y no se guarda.
                </p>
              }
            </div>

            <p class="text-xs font-medium uppercase tracking-wider text-slate-500">
              Aparatos ({{ dispositivos().length }})
            </p>
            @for (dispositivo of dispositivos(); track dispositivo.id) {
              <article class="flex items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-950/50 p-2 text-xs">
                <div class="min-w-0">
                  <p class="truncate text-slate-200">{{ dispositivo.etiqueta }}</p>
                  <p class="text-[11px] text-slate-500">
                    último uso {{ antiguedad(dispositivo.ultimo_uso_en ?? dispositivo.creada_en) }}
                  </p>
                </div>
                <button
                  type="button"
                  (click)="revocar(dispositivo)"
                  class="shrink-0 rounded-lg border border-rose-800/60 px-2.5 py-1 text-[11px] text-rose-300"
                >
                  Expulsar
                </button>
              </article>
            } @empty {
              <p class="text-xs text-slate-500">Sin aparatos listados.</p>
            }
          </section>
        }
      }
    </section>
  `,
})
export class AdminComponent {
  private readonly api = inject(StockyApi);
  private readonly nivelActual = inject(NivelActual);

  readonly cerrar = output<void>();

  protected readonly tabs: Array<{ id: Tab; nombre: string }> = [
    { id: "nivel", nombre: "Nivel de experiencia" },
    { id: "catalogo", nombre: "Catálogo" },
    { id: "inventario", nombre: "Inventario" },
    { id: "pendientes", nombre: "Pendientes" },
    { id: "aparatos", nombre: "Aparatos" },
  ];
  protected readonly niveles = NIVELES;

  protected readonly tab = signal<Tab>("nivel");
  protected readonly experiencia = signal<ExperienciaApi | null>(null);
  protected readonly historial = signal<NivelHistorialItem[]>([]);
  protected readonly dispositivos = signal<DispositivoApi[]>([]);
  protected readonly inventario = signal<SkuListItem[]>([]);

  protected readonly requierePin = signal(false);
  protected readonly pin = signal("");
  protected readonly elevando = signal(false);
  protected readonly mensaje = signal<string | null>(null);
  protected readonly aviso = signal<string | null>(null);

  protected readonly nivelSeleccionado = signal<NivelExperiencia>("principiante");
  protected readonly presetSeleccionado = signal<NivelExperiencia>("principiante");
  protected readonly guardandoNivel = signal(false);

  protected readonly mergePadre = signal("");
  protected readonly mergeAbsorber = signal("");
  protected readonly fusionando = signal(false);

  protected readonly busqueda = signal("");
  protected readonly etiqueta = signal("Aparato nuevo");
  protected readonly generando = signal(false);
  protected readonly invitacionLink = signal<string | null>(null);

  constructor() {
    void this.cargarExperiencia();
    void this.cargarAdmin();
  }

  protected valor(event: Event): string {
    return (event.target as HTMLInputElement).value;
  }

  protected nivelDe(event: Event): NivelExperiencia {
    return (event.target as HTMLSelectElement).value as NivelExperiencia;
  }

  protected antiguedad(fecha: string): string {
    return antiguedadTexto(fecha);
  }

  protected cambiarNivelSeleccionado(event: Event): void {
    this.nivelSeleccionado.set(this.nivelDe(event));
  }

  private async cargarExperiencia(): Promise<void> {
    try {
      const exp = await this.api.experiencia();
      this.aplicarExperiencia(exp);
    } catch (error) {
      this.mensaje.set(mensajeDeError(error));
    }
  }

  private aplicarExperiencia(exp: ExperienciaApi): void {
    this.experiencia.set(exp);
    this.nivelSeleccionado.set(exp.nivel.persistente);
    this.presetSeleccionado.set(exp.nivel.efectivo);
    // El shell decide qué botones ofrece (galería desde intermedio).
    this.nivelActual.fijar(exp.nivel.efectivo);
  }

  private async cargarAdmin(): Promise<void> {
    try {
      const [historial, dispositivos] = await Promise.all([
        this.api.historialNivel(),
        this.api.dispositivos(),
      ]);
      this.historial.set(historial.historial);
      this.dispositivos.set(dispositivos.dispositivos);
      this.requierePin.set(false);
    } catch (error) {
      if (this.esFaltaElevacion(error)) this.requierePin.set(true);
      else this.mensaje.set(mensajeDeError(error));
    }
  }

  protected async elevar(): Promise<void> {
    this.elevando.set(true);
    this.mensaje.set(null);
    try {
      await this.api.elevar(this.pin());
      this.pin.set("");
      await this.cargarAdmin();
      this.aviso.set("Sesión elevada 15 minutos.");
    } catch (error) {
      this.mensaje.set(mensajeDeError(error));
    } finally {
      this.elevando.set(false);
    }
  }

  protected async cambiarNivel(): Promise<void> {
    this.guardandoNivel.set(true);
    this.mensaje.set(null);
    this.aviso.set(null);
    try {
      this.aplicarExperiencia(await this.api.cambiarNivel(this.nivelSeleccionado()));
      this.historial.set((await this.api.historialNivel()).historial);
      this.aviso.set(`Nivel persistente: ${this.nivelSeleccionado()}.`);
    } catch (error) {
      this.mensaje.set(mensajeDeError(error));
    } finally {
      this.guardandoNivel.set(false);
    }
  }

  protected async aplicarPreset(): Promise<void> {
    this.mensaje.set(null);
    this.aviso.set(null);
    try {
      await this.api.fijarPreset(this.presetSeleccionado());
      this.aplicarExperiencia(await this.api.experiencia());
      this.aviso.set("Preset aplicado a esta pestaña; el nivel persistente no cambió.");
    } catch (error) {
      this.mensaje.set(mensajeDeError(error));
    }
  }

  protected async cargarInventario(): Promise<void> {
    this.mensaje.set(null);
    try {
      const respuesta = await this.api.listarSkus({ q: this.busqueda() || undefined });
      this.inventario.set(respuesta.items);
    } catch (error) {
      this.mensaje.set(mensajeDeError(error));
    }
  }

  protected async fusionar(): Promise<void> {
    const padre = this.mergePadre().trim();
    const absorber = this.mergeAbsorber()
      .split(",")
      .map((id) => id.trim())
      .filter((id) => id.length > 0);
    if (!padre || absorber.length === 0) {
      this.mensaje.set("Indica el producto que sobrevive y al menos uno a absorber.");
      return;
    }
    this.fusionando.set(true);
    this.mensaje.set(null);
    this.aviso.set(null);
    try {
      const resultado = await this.api.mergeProductos(padre, absorber);
      this.aviso.set(
        `Fusión: ${resultado.skus_movidos} variantes movidas, ${resultado.productos_eliminados.length} padres eliminados.`,
      );
      this.mergeAbsorber.set("");
    } catch (error) {
      this.mensaje.set(mensajeDeError(error));
    } finally {
      this.fusionando.set(false);
    }
  }

  protected async generarInvitacion(): Promise<void> {
    this.generando.set(true);
    this.mensaje.set(null);
    this.invitacionLink.set(null);
    try {
      const respuesta = await this.api.crearInvitacion(this.etiqueta().trim());
      this.invitacionLink.set(
        `${window.location.origin}/#i=${encodeURIComponent(respuesta.invitacion.token)}`,
      );
    } catch (error) {
      this.mensaje.set(mensajeDeError(error));
    } finally {
      this.generando.set(false);
    }
  }

  protected async revocar(dispositivo: DispositivoApi): Promise<void> {
    this.mensaje.set(null);
    this.aviso.set(null);
    try {
      await this.api.revocarDispositivo(dispositivo.id);
      this.dispositivos.set(
        this.dispositivos().filter((item) => item.id !== dispositivo.id),
      );
      this.aviso.set(`Aparato «${dispositivo.etiqueta}» expulsado.`);
    } catch (error) {
      this.mensaje.set(mensajeDeError(error));
    }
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
