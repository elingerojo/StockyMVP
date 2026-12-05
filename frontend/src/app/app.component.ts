import { HttpClient } from "@angular/common/http";
import { ChangeDetectionStrategy, Component, inject, signal } from "@angular/core";
import { firstValueFrom } from "rxjs";
import { leerTokenDeFragmento } from "./invitacion";

type EstadoApi = "sin-probar" | "comprobando" | "ok" | "error";

/**
 * Cascaron de la PWA (F0). No implementa ningun flujo de producto: solo
 * comprueba que el workspace compila, que Tailwind aplica y que el proxy
 * de desarrollo alcanza el API en el puerto 3000.
 */
@Component({
  selector: "app-root",
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <main class="mx-auto flex min-h-dvh max-w-md flex-col gap-6 px-5 py-10">
      <header class="flex flex-col gap-1">
        <h1 class="text-2xl font-semibold tracking-tight">StockyApp</h1>
        <p class="text-sm text-slate-400">Inventario visual para una sola tienda</p>
      </header>

      @if (invitacionPendiente()) {
        <section class="rounded-xl border border-emerald-700/60 bg-emerald-950/40 p-4">
          <h2 class="text-xs font-medium uppercase tracking-wider text-emerald-300">
            Invitación detectada
          </h2>
          <p class="mt-2 text-sm text-emerald-100">
            El token ya salió de la barra de direcciones. El enrolamiento del aparato se
            conecta en la fase de sesión.
          </p>
        </section>
      }

      <section class="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
        <h2 class="text-xs font-medium uppercase tracking-wider text-slate-400">API</h2>
        <p class="mt-2 flex items-center gap-2 text-sm">
          <span
            class="inline-block size-2 rounded-full"
            [class]="colorEstado()"
            aria-hidden="true"
          ></span>
          <span>{{ textoEstado() }}</span>
        </p>
        <button
          type="button"
          class="mt-4 w-full rounded-lg bg-slate-100 px-4 py-2 text-sm font-medium text-slate-900 disabled:opacity-50"
          [disabled]="estado() === 'comprobando'"
          (click)="comprobarApi()"
        >
          Comprobar /health
        </button>
      </section>

      <p class="text-xs leading-relaxed text-slate-500">
        Fase 0: esqueleto. La identificacion, la Bandeja y el modo rafaga llegan en fases
        posteriores.
      </p>
    </main>
  `,
})
export class AppComponent {
  private readonly http = inject(HttpClient);

  protected readonly estado = signal<EstadoApi>("sin-probar");

  /** Token de invitación leído del fragmento; nunca se muestra ni se persiste. */
  protected readonly invitacionPendiente = signal<string | null>(null);

  constructor() {
    const token = leerTokenDeFragmento(window.location.hash);
    if (token) {
      this.invitacionPendiente.set(token);
      // El fragmento no se envía al servidor, pero tampoco debe quedarse visible.
      window.history.replaceState(null, "", window.location.pathname);
    }
  }

  protected textoEstado(): string {
    switch (this.estado()) {
      case "comprobando":
        return "Comprobando...";
      case "ok":
        return "API responde 200";
      case "error":
        return "API no responde";
      default:
        return "Sin comprobar";
    }
  }

  protected colorEstado(): string {
    switch (this.estado()) {
      case "ok":
        return "bg-emerald-400";
      case "error":
        return "bg-rose-400";
      case "comprobando":
        return "bg-amber-400";
      default:
        return "bg-slate-600";
    }
  }

  protected async comprobarApi(): Promise<void> {
    this.estado.set("comprobando");
    try {
      await firstValueFrom(this.http.get("/health", { responseType: "json" }));
      this.estado.set("ok");
    } catch {
      this.estado.set("error");
    }
  }
}
