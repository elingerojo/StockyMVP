import { defineConfig } from "vitest/config";

/**
 * Un solo thread y sin paralelismo entre archivos. Con el pool de `forks` en
 * Windows, tinypool cerraba el proceso hijo al arrancar ("Worker exited
 * unexpectedly") de forma intermitente; con `threads` la suite corre 4 veces
 * seguidas sin fallar y tarda ~3 s igual.
 */
export default defineConfig({
  test: {
    pool: "threads",
    poolOptions: { threads: { singleThread: true } },
    fileParallelism: false,
  },
});
