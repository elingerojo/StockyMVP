import { join } from 'node:path';

/**
 * Ruta relativa de la única línea base. Vive en su propio módulo para que
 * `verify:full` pueda importarla sin ejecutar el `main()` de `migrate`.
 */
export const BASELINE_FILE = join('sql', 'migrations', '001_baseline_v2.sql');
