// =====================================================================
// Railway Infrastructure as Code
// ---------------------------------------------------------------------
// Desired state for the `outstanding-rebirth` project (environment
// `production`). Replaces the retired Config as Code files
// (railway.json / railway.worker.json), already removed from the repo.
//
// This file is NOT read by Railway at deploy time. It is diffed against
// the live environment by the Railway CLI:
//
//   railway config plan     # preview the diff
//   railway config apply    # apply it (--yes to skip prompts)
//
// Requires @railway/cli >= 5.42.1 and `railway` (the SDK) installed in
// this repo, because the file imports `railway/iac`.
//
// TWO HARD RULES, both learned the expensive way:
//
// 1. Service names MUST match the existing Railway services. The project
//    has `@stocky/backend` and `@stocky/vision`; there is no `api` or
//    `worker` service, so using those names creates duplicates instead of
//    adopting the existing ones.
// 2. The graph is AUTHORITATIVE for the whole environment: any service
//    present in Railway but missing here is planned for DELETION. Every
//    service in the project must be declared below.
// =====================================================================

import { defineRailway, github, preserve, project, service } from "railway/iac";

export default defineRailway(() => {
  // --- @stocky/backend: HTTP API + pg_notify listener for SSE ---------
  // Long-running. Generated Railway domains are never part of IaC, and
  // sleepApplication keeps its current default (off).
  const backend = service("@stocky/backend", {
    source: github("elingerojo/StockyMVP", {
      branch: "main",
      checkSuites: false,
    }),
    build: {
      builder: "RAILPACK",
      buildCommand: "npm run build -w @stocky/shared && npm run build -w @stocky/backend",
      buildEnvironment: "V3",
      watchPatterns: ["/backend/**"],
    },
    deploy: {
      startCommand: "node backend/dist/index.js",
      healthcheckPath: "/health",
      healthcheckTimeout: 120,
      restartPolicyType: "ON_FAILURE",
      restartPolicyMaxRetries: 10,
    },
    // Private DNS label the app already uses: http://stockyapi.railway.internal
    networking: {
      privateNetworkEndpoint: "stockyapi",
    },
    // Single replica in the current region.
    replicas: { sfo: 1 },
    // Values stay in the Railway dashboard. `preserve()` keeps what
    // Railway already holds, so this file documents the keys without
    // taking ownership of the secrets.
    env: {
      DATABASE_URL: preserve(),
      DB_MODE: preserve(),
      NODE_ENV: preserve(),
      PORT: preserve(),
      R2_ACCESS_KEY_ID: preserve(),
      R2_BUCKET: preserve(),
      R2_ENDPOINT: preserve(),
      R2_MODE: preserve(),
      R2_SECRET_ACCESS_KEY: preserve(),
      VISION_MODE: preserve(),
      VISION_URL: preserve(),
    },
  });

  // --- @stocky/vision: FastAPI inference service ----------------------
  // Same repository, `vision/` root directory. Listens on port 8000 and
  // is allowed to sleep (it wakes on request), so `sleepApplication`
  // must stay true or the plan would change billing behaviour.
  const vision = service("@stocky/vision", {
    source: github("elingerojo/StockyMVP", {
      branch: "main",
      rootDirectory: "vision",
      checkSuites: false,
    }),
    build: {
      builder: "RAILPACK",
      buildEnvironment: "V3",
      watchPatterns: ["/vision/**"],
    },
    deploy: {
      // Comando real documentado en plans/03-operacion.md §4.
      startCommand: "uvicorn app.main:app --host 0.0.0.0 --port $PORT",
      sleepApplication: true,
      restartPolicyType: "ON_FAILURE",
      restartPolicyMaxRetries: 10,
    },
    networking: {
      privateNetworkEndpoint: "stockyvision",
    },
    // Sin acceso publico: vision solo se alcanza por la red privada
    // (http://stockyvision.railway.internal:8000), como exige
    // `00-referencia.md` §3.
    //
    // Ojo: los dominios GENERADOS no son parte de IaC. Se verifico con
    // `iac:plan` que ni `domains: []` ni `serviceDomains: { "<dominio>": null }`
    // planean un solo cambio, asi que retirar el dominio es una accion de
    // plataforma y se hace una sola vez:
    //   railway domain delete stockyvision-production.up.railway.app --service @stocky/vision --yes
    // ademas, el servicio se protege solo: si detecta `RAILWAY_PUBLIC_DOMAIN`
    // responde 403 en /internal/embed y nunca se declara listo
    // (ver vision/app/main.py). Esa guarda es la que si vive en el repo.
    replicas: { sfo: 1 },
    env: {
      EMBED_FILE: preserve(),
      EMBED_REPO: preserve(),
      PORT: preserve(),
      SEG_FILE: preserve(),
      SEG_REPO: preserve(),
      VISION_EMBEDDING_BACKEND: preserve(),
      VISION_EMBED_DIM: preserve(),
      VISION_EMBED_POOLING: preserve(),
      VISION_LOAD_BACKGROUND: preserve(),
      VISION_MAX_BYTES: preserve(),
      VISION_MAX_SIDE: preserve(),
      VISION_ONNX_ARENA: preserve(),
      VISION_ONNX_THREADS: preserve(),
      VISION_REJECT_LOW_QUALITY: preserve(),
      VISION_SEGMENTATION_BACKEND: preserve(),
    },
  });

  // --- worker: NOT declared yet --------------------------------------
  // The project has no worker service today. Adding one creates a real,
  // billable process that polls the job queue and needs its own copy of
  // the backend variables, so it is a deliberate step, not a rename.
  // When the service exists in Railway (same repo, start
  // `npm run worker`), declare it here and add it to `resources`.
  // Do not declare it before it exists, or apply creates an unconfigured
  // duplicate.

  // `name` is a label only; the target project comes from `railway link`.
  return project("outstanding-rebirth", {
    resources: [backend, vision],
  });
});
