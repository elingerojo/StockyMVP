/**
 * F7 — autoguardado y medios retirados.
 *
 * El formulario de alta guardado puede mencionar un `foto_id` que el barrido de
 * retención ya borró. Reabrir el formulario no se corrompe: los identificadores
 * inexistentes se descartan antes de mostrarlo. La regla es pura para poder
 * probarla sin navegador ni base.
 */
export function depurarFotoIds(
  ids: readonly string[],
  existentes: ReadonlySet<string>,
): string[] {
  return ids.filter((id) => existentes.has(id));
}

/** `true` cuando el formulario puede pedir imágenes nuevas sin perder datos. */
export function autoguardadoNecesitaFotos(ids: readonly string[], existentes: ReadonlySet<string>): boolean {
  return depurarFotoIds(ids, existentes).length !== ids.length;
}
