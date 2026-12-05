import { ChangeDetectionStrategy, Component, output } from "@angular/core";

/**
 * F9 — aviso de privacidad mínimo.
 *
 * Qué se fotografía, dónde se guarda y cuánto se conserva, en una pantalla que
 * el operador puede abrir desde la app. No hay datos de personas: el aparato es
 * la credencial y su etiqueta es el único rastro (I32).
 */
@Component({
  selector: "app-aviso-privacidad",
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="flex flex-col gap-3 rounded-xl border border-slate-700 bg-slate-900/80 p-4">
      <header class="flex items-start justify-between gap-3">
        <h2 class="text-sm font-semibold text-slate-100">Aviso de privacidad</h2>
        <button
          type="button"
          (click)="cerrar.emit()"
          class="shrink-0 text-xs text-slate-400 hover:text-slate-200"
        >
          Cerrar
        </button>
      </header>
      <ul class="flex list-disc flex-col gap-2 pl-5 text-xs leading-relaxed text-slate-300">
        <li>
          <span class="font-medium text-slate-200">Qué se fotografía:</span> piezas del inventario.
          La app no pide fotos de personas ni datos personales.
        </li>
        <li>
          <span class="font-medium text-slate-200">Dónde se guarda:</span> la foto se sube al
          almacenamiento privado de la tienda (Cloudflare R2). Las capturas viven en
          <code class="text-slate-200">tmp/</code> y solo pasan a
          <code class="text-slate-200">catalogo/</code> cuando se confirman como evidencia de un
          producto.
        </li>
        <li>
          <span class="font-medium text-slate-200">Cuánto se conserva:</span> el pixel de una
          captura se borra a los 30 días
          (<code class="text-slate-200">CAPTURA_RETENCION_DIAS</code>); la fila conserva decisión,
          motivo y métricas para auditoría. Las fotos de catálogo permanecen mientras el SKU siga
          activo.
        </li>
        <li>
          <span class="font-medium text-slate-200">Identidad:</span> no se guarda identidad de
          persona. La sesión identifica el aparato y su etiqueta es el único rastro.
        </li>
        <li>
          <span class="font-medium text-slate-200">Uso:</span> las fotos se usan solo para
          identificar inventario dentro de esta tienda; no se comparten ni se venden.
        </li>
      </ul>
    </section>
  `,
})
export class AvisoPrivacidadComponent {
  readonly cerrar = output<void>();
}
