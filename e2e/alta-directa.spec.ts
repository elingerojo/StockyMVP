import { expect, test, type Page } from "@playwright/test";
import { abrirAppLocal, fotoPng } from "./soporte";

const SKU_ID = "20000000-0000-4000-8000-0000000000aa";
const PRODUCTO_ID = "30000000-0000-4000-8000-0000000000bb";

interface EstadoAlta {
  borradores: number;
  activas: number;
  ultimoBorrador: { foto_ids?: string[]; nombre?: string } | null;
  ultimaActiva: { foto_ids?: string[]; nombre?: string } | null;
}

function autoguardado(payload: Record<string, unknown>, fotoIds: string[]) {
  const ahora = new Date().toISOString();
  return {
    id: "70000000-0000-4000-8000-000000000001",
    payload,
    foto_ids: fotoIds,
    estado: "abierto",
    creado_en: ahora,
    actualizado_en: ahora,
  };
}

/**
 * Mock del API para el alta directa: sesión, nivel, catálogos, subida de fotos
 * y las dos puertas del alta. Las rutas se registran de la más general a la más
 * específica porque en Playwright la última registrada gana.
 */
async function mockApi(page: Page, estado: EstadoAlta): Promise<void> {
  await page.route("**/health", (route) => route.fulfill({ status: 200, json: { status: "ok" } }));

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

  await page.route("**/api/v1/experience", (route) =>
    route.fulfill({
      status: 200,
      json: { nivel: { persistente: "intermedio", preset: null, efectivo: "intermedio" } },
    }),
  );

  await page.route("**/api/v1/categorias", (route) =>
    route.fulfill({
      status: 200,
      json: {
        categorias: [
          {
            id: "80000000-0000-4000-8000-000000000001",
            parent_id: null,
            nombre: "Cajas",
            slug: "cajas",
            es_default: false,
            activo: true,
          },
        ],
      },
    }),
  );

  await page.route("**/api/v1/autoguardados", async (route) => {
    if (route.request().method() === "GET") {
      return route.fulfill({ status: 200, json: { autoguardados: [] } });
    }
    const body = route.request().postDataJSON() as {
      payload?: Record<string, unknown>;
      foto_ids?: string[];
    };
    return route.fulfill({
      status: 201,
      json: { autoguardado: autoguardado(body.payload ?? {}, body.foto_ids ?? []) },
    });
  });

  await page.route("**/api/v1/autoguardados/*", (route) =>
    route.fulfill({
      status: 200,
      json: { autoguardado: autoguardado({}, []) },
    }),
  );

  await page.route("**/api/v1/fotos", (route) =>
    route.fulfill({
      status: 201,
      json: { foto_id: crypto.randomUUID(), url: null },
    }),
  );

  await page.route("**/api/v1/productos", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    const body = route.request().postDataJSON() as { foto_ids?: string[]; nombre?: string };
    estado.activas += 1;
    estado.ultimaActiva = body;
    return route.fulfill({
      status: 201,
      json: {
        producto_id: PRODUCTO_ID,
        sku_id: SKU_ID,
        estado_catalogo: "ACTIVO",
        producto_estado: "ACTIVO",
        faltantes: [],
      },
    });
  });

  await page.route("**/api/v1/productos/borrador", async (route) => {
    const body = route.request().postDataJSON() as { foto_ids?: string[]; nombre?: string };
    estado.borradores += 1;
    estado.ultimoBorrador = body;
    return route.fulfill({
      status: 201,
      json: {
        producto_id: PRODUCTO_ID,
        sku_id: SKU_ID,
        estado_catalogo: "BORRADOR",
        producto_estado: "BORRADOR",
        faltantes: ["fotos", "color_hex", "color_lab"],
      },
    });
  });
}

test("alta directa: guardar en borradores avisa por toast y cicla en el lugar", async ({ page }) => {
  const estado: EstadoAlta = { borradores: 0, activas: 0, ultimoBorrador: null, ultimaActiva: null };
  await mockApi(page, estado);
  await abrirAppLocal(page);

  await page.getByTestId("alta-directa").click();
  await expect(page.getByText("Alta directa")).toBeVisible();

  const borradores = page.getByRole("button", { name: "Guardar en borradores" });
  const activa = page.getByRole("button", { name: /Dar de alta/ });
  await expect(borradores).toBeDisabled();
  await expect(activa).toBeDisabled();

  await page.getByLabel("Código").fill("CAJA-001");
  await expect(borradores).toBeEnabled();
  await expect(activa).toBeDisabled();

  await borradores.click();
  await expect(page.getByText("Guardado en Neon · borrador")).toBeVisible();
  await expect(page.getByText(/faltan: fotos, color, color medido/)).toBeVisible();
  expect(estado.borradores).toBe(1);
  expect(estado.ultimoBorrador?.foto_ids).toEqual([]);

  // Ciclo: el formulario queda vacío en la misma pantalla.
  await expect(page.getByLabel("Código")).toHaveValue("");
  await expect(page.getByText("Alta directa")).toBeVisible();
  await expect(borradores).toBeDisabled();

  await page.getByRole("button", { name: "Salir a inicio" }).click();
  await expect(page.getByTestId("identificar")).toBeVisible();
  await expect(page.getByTestId("alta-directa")).toBeVisible();
});

test("alta directa: la alta activa espera dos fotos, código, precio y color", async ({ page }) => {
  const estado: EstadoAlta = { borradores: 0, activas: 0, ultimoBorrador: null, ultimaActiva: null };
  await mockApi(page, estado);
  await abrirAppLocal(page);

  await page.getByTestId("alta-directa").click();
  const activa = page.getByRole("button", { name: /Dar de alta/ });
  const borradores = page.getByRole("button", { name: "Guardar en borradores" });

  await page.getByLabel("Código").fill("CAJA-002");
  await page.getByLabel("Precio").fill("149.90");
  await page.getByLabel("Color (#RRGGBB)").fill("#AABBCC");
  await expect(activa).toBeDisabled();
  await expect(borradores).toBeEnabled();

  await page.getByTestId("directa-foto-camara").setInputFiles(fotoPng());
  await expect(page.getByRole("button", { name: "Quitar" })).toHaveCount(1);
  await page.getByTestId("directa-foto-galeria").setInputFiles(fotoPng());
  await expect(page.getByRole("button", { name: "Quitar" })).toHaveCount(2);

  await expect(activa).toBeEnabled();
  await activa.click();

  await expect(page.getByText("Guardado en Neon · alta activa")).toBeVisible();
  expect(estado.activas).toBe(1);
  expect(estado.ultimaActiva?.foto_ids ?? []).toHaveLength(2);

  // El ciclo deja la pantalla lista para la siguiente pieza.
  await expect(page.getByLabel("Código")).toHaveValue("");
  await expect(page.getByText("Alta directa")).toBeVisible();
});
