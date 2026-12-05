import { expect, test } from "@playwright/test";
import { esperarServiceWorker, fotoPng } from "./soporte";

const ORIGEN = process.env.E2E_ORIGIN;
const TOKEN = process.env.E2E_TOKEN;

/**
 * Aceptacion 7 de F6 contra `dev` real: Worker de Cloudflare, Neon `dev`,
 * R2 `dev/` y vision real. Se salta solo si no hay origen y una invitacion de
 * un solo uso; nunca corre contra produccion.
 */
test.skip(
  !ORIGEN || !TOKEN,
  "Requiere E2E_ORIGIN (Worker de dev) y E2E_TOKEN (invitacion de un solo uso).",
);

test("dev: captura sin red se encola, sobrevive a recargar y se replica", async ({
  page,
  context,
}) => {
  // La primera captura despierta vision; el limite global es para el e2e local.
  test.setTimeout(300_000);

  const etiqueta = process.env.E2E_ETIQUETA ?? "e2e offline";
  await page.goto(`${ORIGEN}/#i=${TOKEN}`);
  await expect(page.getByRole("button", { name: /enrolar/i })).toBeVisible();
  await page.getByRole("textbox").fill(etiqueta);
  await page.getByRole("button", { name: /enrolar/i }).click();
  await expect(page.getByTestId("input-captura")).toBeAttached();
  await esperarServiceWorker(page);
  // Recarga online con el SW ya activo: la pagina queda controlada desde el
  // arranque, que es lo que la recarga sin red necesita.
  await page.reload();
  await expect(page.getByTestId("input-captura")).toBeAttached();
  await page.waitForTimeout(1_000);

  await page.getByTestId("input-captura").setInputFiles(fotoPng());
  await context.setOffline(true);
  await page.getByTestId("identificar").click();
  await expect(page.getByTestId("cola")).toBeVisible();
  await expect(page.getByText("1 elemento pendiente")).toBeVisible();

  const estadoSw = await page.evaluate(async () => {
    const registro = await navigator.serviceWorker.getRegistration();
    const claves = await caches.keys();
    const detalle = [];
    for (const clave of claves) {
      const cache = await caches.open(clave);
      detalle.push({
        clave,
        raiz: !!(await cache.match("/")),
        index: !!(await cache.match("/index.html")),
      });
    }
    return {
      controller: navigator.serviceWorker.controller?.scriptURL ?? null,
      registro: registro?.active?.scriptURL ?? null,
      detalle,
    };
  });
  console.log(`e2e:dev estado SW ${JSON.stringify(estadoSw)}`);

  await page.reload();
  await expect(page.getByText("1 elemento pendiente")).toBeVisible();

  const esperaCaptura = page.waitForResponse(
    (respuesta) =>
      respuesta.url().includes("/api/v1/capturas") &&
      respuesta.request().method() === "POST",
    { timeout: 200_000 },
  );

  await page.waitForTimeout(2_500);
  await context.setOffline(false);
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await page.getByTestId("cola-sincronizar").click();

  // Falla rapido si vision rechaza la imagen: 422 deja el item `failed`.
  const respuesta = await esperaCaptura;
  expect(respuesta.status(), await respuesta.text()).toBe(201);
  await expect(page.getByTestId("cola")).toHaveCount(0, { timeout: 180_000 });
});
