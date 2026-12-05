import { defineConfig, devices } from "@playwright/test";

/**
 * E2e de F6.
 *
 * La suite local sirve `frontend/dist/browser` con `scripts/serve-dist.mjs` y
 * mockea el API; el spec de `dev` se salta solo si no hay `E2E_ORIGIN` y
 * `E2E_TOKEN`. El Service Worker se prueba en `http://127.0.0.1`, que es un
 * contexto seguro, con `?sw=1`.
 */
// El spec de `dev` habla con el Worker real y no necesita el servidor local.
const soloDev = process.env.E2E_DEV_ONLY === "1";

export default defineConfig({
  testDir: "./e2e",
  timeout: 90_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  reporter: [["list"]],
  use: {
    baseURL: "http://127.0.0.1:4173",
    serviceWorkers: "allow",
    trace: "retain-on-failure",
  },
  webServer: soloDev
    ? undefined
    : {
        command: "node scripts/serve-dist.mjs",
        url: "http://127.0.0.1:4173",
        reuseExistingServer: true,
        timeout: 30_000,
      },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});
