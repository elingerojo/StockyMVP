// =====================================================================
// Ejecuta el servicio Python de `vision/` con el interprete correcto.
//
// `cd vision && python -m pytest` usa el Python del sistema, que no tiene las
// dependencias del servicio. Este wrapper prefiere el virtualenv local y solo
// cae al Python del PATH si no existe, avisando en ese caso.
//
// Uso: node scripts/vision.mjs dev|test [args extra]
// =====================================================================

import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";

// F9: el servicio de vision tambien lee SENTRY_DSN/SENTRY_ENVIRONMENT. Node 24
// puede cargar el `.env` local sin dependencias; el archivo esta git-ignored.
try {
  process.loadEnvFile(join(process.cwd(), ".env"));
} catch {
  // sin `.env` manda el ambiente del proceso
}

const comando = process.argv[2];
if (comando !== "dev" && comando !== "test") {
  console.error("Uso: node scripts/vision.mjs dev|test [args extra]");
  process.exit(64);
}

const raizVision = join(process.cwd(), "vision");
const candidatos = [
  process.env.VISION_PYTHON,
  join(raizVision, ".venv", "Scripts", "python.exe"), // Windows
  join(raizVision, ".venv", "bin", "python"), // macOS / Linux
].filter(Boolean);

const python = candidatos.find((ruta) => existsSync(ruta));

if (!python) {
  console.error("No hay virtualenv en vision/.venv.");
  console.error("Crearlo con:");
  console.error("  cd vision && python -m venv .venv");
  console.error("  cd vision && .venv\\Scripts\\pip install -r requirements-dev.txt");
  process.exit(1);
}

const args =
  comando === "dev"
    ? ["-m", "uvicorn", "app.main:app", "--reload", "--port", "8000"]
    : ["-m", "pytest", "-q"];

const resultado = spawnSync(python, [...args, ...process.argv.slice(3)], {
  cwd: raizVision,
  stdio: "inherit",
  env: process.env,
});

process.exit(resultado.status ?? 1);
