import { expect, test, type Page } from "@playwright/test";
import { abrirAppLocal, fotoPng, respuestaCaptura } from "./soporte";

interface EstadoApi {
  apiDisponible: boolean;
  capturas: number;
}

/**
 * Mock del API para el e2e local: permite alternar la disponibilidad sin
 * apagar el servidor estatico, y cuenta las capturas aceptadas.
 */
async function mockApi(page: Page, estado: EstadoApi): Promise<void> {
  await page.route("**/health", (route) =>
    route.fulfill({ status: 200, json: { status: "ok" } }),
  );

  await page.route("**/api/v1/auth/sesion", (route) =>
    route.fulfill({
      status: 200,
      json: {
        sesion: {
          id: "40000000-0000-4000-8000-000000000001",
          etiqueta: "e2e",
          elevada_hasta: null,
          expira_en: "2099-01-01T00:00:00.000Z",
        },
      },
    }),
  );

  await page.route("**/api/v1/capturas", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    if (!estado.apiDisponible) return route.abort("internetdisconnected");
    estado.capturas += 1;
    return route.fulfill({ status: 201, json: respuestaCaptura(estado.capturas) });
  });
}

test("cola offline: la captura sobrevive a recargar y se replica una sola vez", async ({
  page,
  context,
}) => {
  const estado: EstadoApi = { apiDisponible: true, capturas: 0 };
  await mockApi(page, estado);
  await abrirAppLocal(page);

  await page.getByTestId("input-captura").setInputFiles(fotoPng());
  await expect(page.getByTestId("identificar")).toBeEnabled();

  // Sin red: la captura no se pierde, queda en la cola con su client_captura_id.
  estado.apiDisponible = false;
  await context.setOffline(true);
  await page.getByTestId("identificar").click();
  await expect(page.getByTestId("cola")).toBeVisible();
  await expect(page.getByText("1 elemento pendiente")).toBeVisible();

  // Recarga sin red: shell desde el SERVICE WORKER y cola desde IndexedDB.
  await page.reload();
  await expect(page.getByTestId("cola")).toBeVisible();
  await expect(page.getByText("1 elemento pendiente")).toBeVisible();

  // Deja vencer el backoff del intento fallido y reconecta.
  await page.waitForTimeout(2_200);
  estado.apiDisponible = true;
  await context.setOffline(false);
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await page.getByTestId("cola-sincronizar").click();

  await expect(page.getByTestId("cola")).toHaveCount(0);
  expect(estado.capturas).toBe(1);
});

test("Bandeja: sobrevive recargar, descarta en lote y envia la restante", async ({ page }) => {
  const estado: EstadoApi = { apiDisponible: true, capturas: 0 };
  await mockApi(page, estado);
  await abrirAppLocal(page);

  // Una captura online fija `flags.puede_lote`, que habilita la Bandeja.
  await page.getByTestId("input-captura").setInputFiles(fotoPng());
  await page.getByTestId("identificar").click();
  await expect(page.getByTestId("nueva-captura")).toBeVisible();
  await page.getByTestId("nueva-captura").click();
  await expect(page.getByTestId("bandeja")).toBeVisible();

  await page.getByTestId("input-rafaga").setInputFiles(fotoPng());
  await expect(page.getByText("1 de 5 fotos")).toBeVisible();
  await page.getByTestId("input-rafaga").setInputFiles(fotoPng());
  await expect(page.getByText("2 de 5 fotos")).toBeVisible();

  // Recarga: la foto vive en IndexedDB, no en memoria.
  await page.reload();
  await expect(page.getByTestId("bandeja")).toBeVisible();
  await expect(page.getByText("2 de 5 fotos")).toBeVisible();

  // Seleccion multiple y descarte explicito antes de encolar: cero POST.
  const capturasAntes = estado.capturas;
  await page.getByTestId("bandeja-check").first().check();
  await expect(page.getByText("1 seleccionadas")).toBeVisible();
  page.once("dialog", (dialogo) => void dialogo.accept());
  await page.getByTestId("bandeja-descartar-seleccion").click();
  await expect(page.getByText("1 de 5 fotos")).toBeVisible();
  expect(estado.capturas).toBe(capturasAntes);

  // Enviar la que queda: la foto se libera y el resultado se conserva.
  await page.getByTestId("bandeja-enviar").click();
  await expect(page.getByText("La Bandeja esta vacia", { exact: false })).toBeVisible();
  expect(estado.capturas).toBe(capturasAntes + 1);
});
