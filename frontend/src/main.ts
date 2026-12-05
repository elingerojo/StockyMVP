import { provideHttpClient } from "@angular/common/http";
import { ErrorHandler, provideZonelessChangeDetection } from "@angular/core";
import { bootstrapApplication } from "@angular/platform-browser";

import { AppComponent } from "./app/app.component";
import { sentryWeb, SentryErrorHandler } from "./app/observability";

// Zoneless: no zone.js, change detection driven by signals.
bootstrapApplication(AppComponent, {
  providers: [
    provideZonelessChangeDetection(),
    provideHttpClient(),
    // F9: los errores de Angular y de la app llegan a Sentry con tags; sin DSN
    // el reporter queda apagado y no envía nada.
    { provide: ErrorHandler, useClass: SentryErrorHandler },
  ],
}).catch((error: unknown) => {
  sentryWeb.captureException(error, { route: "bootstrap" });
  console.error("No se pudo arrancar la app", error);
});

if (typeof window !== "undefined") {
  window.addEventListener("error", (event) => {
    sentryWeb.captureException(event.error ?? event.message, {
      route: window.location.pathname,
    });
  });
  window.addEventListener("unhandledrejection", (event) => {
    sentryWeb.captureException(event.reason, { route: window.location.pathname });
  });
}

// F6: el shell queda disponible sin red. No se registra en desarrollo local
// para no servir builds viejos desde la cache; en `dev` y produccion (https)
// el Worker de Cloudflare sirve `sw.js`. El e2e local lo fuerza con `?sw=1`.
const forzarServiceWorker = new URLSearchParams(window.location.search).has("sw");
if (
  typeof window !== "undefined" &&
  "serviceWorker" in navigator &&
  window.isSecureContext &&
  (forzarServiceWorker ||
    (window.location.hostname !== "localhost" && window.location.hostname !== "127.0.0.1"))
) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js").catch((error: unknown) => {
      console.warn("Service Worker no registrado", error);
    });
  });
}
