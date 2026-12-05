// =====================================================================
// `npm run dev` arranca la API (3000) y la web (4200) a la vez, con la
// salida prefijada por servicio. Sustituye a la dependencia de turno
// (concurrently / npm-run-all): el repo solo necesita node.
//
// Criterio de F0: `npm run dev` levanta API en 3000 y web en 4200.
// =====================================================================

import { spawn } from "node:child_process";

// F9: el `.env` de la raiz alimenta a la API y al worker en `npm run dev`.
// Node 24 lo carga sin dependencias; el archivo esta git-ignored.
try {
  process.loadEnvFile(".env");
} catch {
  // sin `.env` manda el ambiente del proceso
}
try {
  process.loadEnvFile(".env.local");
} catch {
  // opcional
}

const isWindows = process.platform === "win32";
const npm = isWindows ? "npm.cmd" : "npm";

/** @type {import("node:child_process").ChildProcess[]} */
const children = [];
let stopping = false;

function start(label, args) {
  const child = spawn(npm, args, {
    stdio: ["ignore", "pipe", "pipe"],
    env: process.env,
    shell: isWindows,
  });

  const prefix = `[${label}]`;
  const forward = (chunk) => {
    for (const line of chunk.toString().split(/\r?\n/)) {
      if (line.trim().length > 0) console.log(`${prefix} ${line}`);
    }
  };

  child.stdout.on("data", forward);
  child.stderr.on("data", forward);

  child.on("exit", (code, signal) => {
    if (stopping) return;
    const reason = signal ? `senal ${signal}` : `codigo ${code}`;
    console.error(`${prefix} termino con ${reason}`);
    stopAll(code ?? 1);
  });

  children.push(child);
  return child;
}

function stopAll(exitCode) {
  if (stopping) return;
  stopping = true;
  for (const child of children) {
    if (child.exitCode === null) child.kill();
  }
  // Give children a moment to release ports before exiting.
  setTimeout(() => process.exit(exitCode), 200);
}

process.on("SIGINT", () => stopAll(0));
process.on("SIGTERM", () => stopAll(0));

start("api", ["run", "dev", "--workspace", "@stocky/backend"]);
start("web", ["run", "start", "--workspace", "@stocky/frontend"]);
