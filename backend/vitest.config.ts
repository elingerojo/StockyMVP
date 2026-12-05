import { defineConfig } from "vitest/config";

/**
 * Un solo fork y sin paralelismo entre archivos: en Windows, 18 archivos que
 * importan `pg` y `express` a la vez hacen que tinypool cierre un worker a
 * mitad de la corrida ("Worker exited unexpectedly"). La suite tarda ~3 s
 * igual, así que no hay razón para repartirla.
 */
export default defineConfig({
  test: {
    pool: "forks",
    poolOptions: { forks: { singleFork: true } },
    fileParallelism: false,
  },
});
