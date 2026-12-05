// =====================================================================
// Railway Infrastructure as Code
// ---------------------------------------------------------------------
// Desired state for the `outstanding-rebirth` project. The only
// environment is `dev`: the PoC `production` environment was deleted, so
// there is nothing to keep in sync with it. Replaces the retired Config
// as Code files (railway.json / railway.worker.json), removed from the repo.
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
//    has `@stocky/backend` and `@stocky/vision`, which play the `api` and
//    `vision` roles of the plan. The queue consumer is the first service
//    this file CREATES, and it is born as `@stocky/worker` to keep the
//    same naming, not as `worker`.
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
      // `shared` es dependencia compilada del backend: si cambia y no se
      // vigila, un push a `shared/` deja el servicio con codigo viejo.
      watchPatterns: ["/backend/**", "/shared/**"],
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
      // F9: un solo DSN para api, worker y vision (D2). Valores en el panel.
      SENTRY_DSN: preserve(),
      SENTRY_ENVIRONMENT: preserve(),
      SENTRY_SERVICE: preserve(),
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
    //   railway domain delete <dominio> --service @stocky/vision -e dev --yes
    // Hoy `dev` no tiene ese dominio: el que existia vivia en el entorno
    // `production`, que ya fue borrado.
    // ademas, el servicio se protege solo: si detecta `RAILWAY_PUBLIC_DOMAIN`
    // responde 403 en /internal/embed y nunca se declara listo
    // (ver vision/app/main.py). Esa guarda es la que si vive en el repo.
    replicas: { sfo: 1 },
    env: {
      EMBED_FILE: preserve(),
      EMBED_REPO: preserve(),
      PORT: preserve(),
      // F9: comparte el proyecto Sentry; el tag `service` es `vision`.
      SENTRY_DSN: backend.env.SENTRY_DSN,
      SENTRY_ENVIRONMENT: backend.env.SENTRY_ENVIRONMENT,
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

  // --- @stocky/worker: consumidor de la cola de lotes ----------------
  // Tercer servicio del plan (`00-referencia.md` §5: "worker, proceso
  // aparte, misma imagen"). Comparte imagen y build con la API; solo
  // cambia el entry point. Se arranca `node backend/dist/worker.js`, que
  // es el equivalente desplegable de `npm run worker` (`make-dist.mjs`
  // genera ese lanzador). Sin dominio publico y sin etiqueta de red:
  // nadie le habla de entrada, el saca trabajo de la tabla `lotes`.
  //
  // En F0 el proceso arranca, valida la config y termina con exit 0,
  // porque el consumo `SKIP LOCKED` llega en F6.5. Con ON_FAILURE un
  // exit 0 no se reinicia, asi que el servicio no cuesta nada mientras
  // no tenga trabajo que hacer.
  //
  // Las variables NO se copian: se referencian las del backend
  // (`backend.env.X`). El secreto vive en un solo sitio y el worker sigue
  // cualquier cambio, incluido DATABASE_URL.
  const worker = service("@stocky/worker", {
    source: github("elingerojo/StockyMVP", {
      branch: "main",
      checkSuites: false,
    }),
    build: {
      builder: "RAILPACK",
      buildCommand: "npm run build -w @stocky/shared && npm run build -w @stocky/backend",
      buildEnvironment: "V3",
      watchPatterns: ["/backend/**", "/shared/**"],
    },
    deploy: {
      startCommand: "node backend/dist/worker.js",
      restartPolicyType: "ON_FAILURE",
      restartPolicyMaxRetries: 10,
    },
    replicas: { sfo: 1 },
    env: {
      DATABASE_URL: backend.env.DATABASE_URL,
      DB_MODE: backend.env.DB_MODE,
      NODE_ENV: backend.env.NODE_ENV,
      // F9: mismo DSN y ambiente; el codigo cambia el tag a `worker`.
      SENTRY_DSN: backend.env.SENTRY_DSN,
      SENTRY_ENVIRONMENT: backend.env.SENTRY_ENVIRONMENT,
      SENTRY_SERVICE: backend.env.SENTRY_SERVICE,
      R2_ACCESS_KEY_ID: backend.env.R2_ACCESS_KEY_ID,
      R2_BUCKET: backend.env.R2_BUCKET,
      R2_ENDPOINT: backend.env.R2_ENDPOINT,
      R2_MODE: backend.env.R2_MODE,
      R2_SECRET_ACCESS_KEY: backend.env.R2_SECRET_ACCESS_KEY,
      VISION_MODE: backend.env.VISION_MODE,
      VISION_URL: backend.env.VISION_URL,
    },
  });

  // `name` is a label only; the target project comes from `railway link`.
  return project("outstanding-rebirth", {
    resources: [backend, worker, vision],
  });
});
