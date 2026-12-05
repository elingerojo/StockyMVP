import { expect, test, type Page } from "@playwright/test";
import { abrirAppLocal, fotoPng, respuestaCaptura } from "./soporte";

interface EstadoApi {
  apiDisponible: boolean;
  capturas: number;
  lotes: number;
}

/**
 * Mock del API para el e2e local: permite alternar la disponibilidad sin
 * apagar el servidor estatico, cuenta capturas y lotes aceptados, y sirve el
 * detalle de un lote ya `COMPLETADO` para el respaldo de polling (F6.5).
 */
async function mockApi(page: Page, estado: EstadoApi): Promise<void> {
  let ultimoLoteId = "50000000-0000-4000-8000-000000000001";
  let ultimoPayload: { items: { client_item_id: string }[] } = { items: [] };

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

  // El lote no recibe binarios: cada foto se sube primero (F6.5).
  await page.route("**/api/v1/fotos", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    if (!estado.apiDisponible) return route.abort("internetdisconnected");
    return route.fulfill({
      status: 201,
      json: { foto_id: crypto.randomUUID(), url: null },
    });
  });

  await page.route("**/api/v1/lotes", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    if (!estado.apiDisponible) return route.abort("internetdisconnected");
    const body = route.request().postDataJSON() as {
      items: { client_item_id: string }[];
    };
    ultimoPayload = body;
    ultimoLoteId = crypto.randomUUID();
    estado.lotes += 1;
    return route.fulfill({
      status: 202,
      json: { lote_id: ultimoLoteId, estado: "PENDIENTE", total: body.items.length },
    });
  });

  await page.route("**/api/v1/lotes/*/items", async (route) => {
    const ahora = new Date().toISOString();
    const items = ultimoPayload.items.map((item, indice) => ({
      id: crypto.randomUUID(),
      lote_id: ultimoLoteId,
      client_item_id: item.client_item_id,
      estado: "OK",
      operacion: null,
      payload: {},
      resultado: respuestaCaptura(indice + 1),
      error_code: null,
      intentos: 1,
      proximo_intento_en: ahora,
      creado_en: ahora,
      actualizado_en: ahora,
    }));
    return route.fulfill({
      status: 200,
      json: { lote_id: ultimoLoteId, items },
    });
  });

  // Sin SSE en el servidor estatico: el cliente cae al respaldo de polling.
  await page.route("**/api/v1/lotes/*/eventos", (route) =>
    route.fulfill({ status: 404, body: "" }),
  );

  await page.route("**/api/v1/lotes/*", async (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    const total = ultimoPayload.items.length || 1;
    const ahora = new Date().toISOString();
    return route.fulfill({
      status: 200,
      json: {
        lote: {
          id: ultimoLoteId,
          client_lote_id: "e2e",
          tipo: "capturas",
          estado: "COMPLETADO",
          total,
          procesados: total,
          exitosos: total,
          fallidos: 0,
          credencial: "dispositivo",
          lote_origen_id: null,
          confirmado_en: null,
          creado_en: ahora,
          actualizado_en: ahora,
        },
      },
    });
  });
}

test("cola offline: la captura sobrevive a recargar y se replica una sola vez", async ({
  page,
  context,
}) => {
  const estado: EstadoApi = { apiDisponible: true, capturas: 0, lotes: 0 };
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
  const estado: EstadoApi = { apiDisponible: true, capturas: 0, lotes: 0 };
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
  const lotesAntes = estado.lotes;
  await page.getByTestId("bandeja-check").first().check();
  await expect(page.getByText("1 seleccionadas")).toBeVisible();
  page.once("dialog", (dialogo) => void dialogo.accept());
  await page.getByTestId("bandeja-descartar-seleccion").click();
  await expect(page.getByText("1 de 5 fotos")).toBeVisible();
  expect(estado.lotes).toBe(lotesAntes);

  // Enviar la que queda: un solo POST /lotes y la foto se libera al quedar OK.
  await page.getByTestId("bandeja-enviar").click();
  await expect(page.getByText("La Bandeja esta vacia", { exact: false })).toBeVisible({
    timeout: 15_000,
  });
  expect(estado.lotes).toBe(lotesAntes + 1);
});
