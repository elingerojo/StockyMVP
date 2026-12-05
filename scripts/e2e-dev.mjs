/**
 * Orquestador del e2e de F6 contra `dev`.
 *
 * Crea una invitacion de un solo uso directamente en Neon `dev` (no hay
 * ADMIN_PIN en el entorno local), corre el spec de Playwright con el token en
 * el ambiente y, pase o falle, revoca el aparato y borra la invitacion.
 * El token nunca se imprime.
 */
import { spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";
import { Pool } from "pg";

process.loadEnvFile?.(".env");

const ORIGEN = process.env.E2E_ORIGIN ?? "https://stocky.elingerojo.workers.dev";
const DATABASE_URL = process.env.DATABASE_URL;

if (process.env.NODE_ENV === "production") {
  console.error("e2e:dev: se niega a correr con NODE_ENV=production.");
  process.exit(1);
}
if (!DATABASE_URL || !DATABASE_URL.includes("neon.tech")) {
  console.error("e2e:dev: falta DATABASE_URL de Neon `dev`.");
  process.exit(1);
}

const etiqueta = `e2e offline ${new Date().toISOString()}`;
const token = randomBytes(32).toString("base64url");
const tokenHash = createHash("sha256").update(token).digest("hex");
const pool = new Pool({ connectionString: DATABASE_URL });

let codigo = 1;
try {
  await pool.query(
    `INSERT INTO invitaciones (token_hash, etiqueta, expira_en)
     VALUES ($1, $2, now() + interval '1 hour')`,
    [tokenHash, etiqueta],
  );
  console.log(`e2e:dev: invitacion creada para "${etiqueta}" en ${ORIGEN}`);

  // Se invoca el CLI con Node directamente: en Windows `npx.cmd` no se puede
  // lanzar sin shell y `shell: true` concatena argumentos sin escaparlos.
  const cli = fileURLToPath(
    new URL("../node_modules/@playwright/test/cli.js", import.meta.url),
  );
  const resultado = spawnSync(process.execPath, [cli, "test", "e2e/offline-dev.spec.ts"], {
    stdio: "inherit",
    env: {
      ...process.env,
      E2E_ORIGIN: ORIGEN,
      E2E_TOKEN: token,
      E2E_ETIQUETA: etiqueta,
      E2E_DEV_ONLY: "1",
    },
  });
  if (resultado.error) console.error(`e2e:dev: ${resultado.error.message}`);
  codigo = resultado.status ?? 1;
} finally {
  try {
    const sesiones = await pool.query(
      `UPDATE sesiones_dispositivos
          SET revocada_en = now()
        WHERE etiqueta = $1 AND revocada_en IS NULL
        RETURNING id`,
      [etiqueta],
    );
    await pool.query("DELETE FROM invitaciones WHERE etiqueta = $1", [etiqueta]);
    console.log(`e2e:dev: sesiones revocadas: ${sesiones.rowCount}; invitacion borrada.`);
  } finally {
    await pool.end();
  }
}

process.exitCode = codigo;
