import { provideHttpClient } from "@angular/common/http";
import { provideZonelessChangeDetection } from "@angular/core";
import { bootstrapApplication } from "@angular/platform-browser";

import { AppComponent } from "./app/app.component";

// Zoneless: no zone.js, change detection driven by signals.
bootstrapApplication(AppComponent, {
  providers: [provideZonelessChangeDetection(), provideHttpClient()],
}).catch((error: unknown) => {
  console.error("No se pudo arrancar la app", error);
});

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
