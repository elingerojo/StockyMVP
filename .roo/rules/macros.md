# Macros de Arquitectura (ACTIVACIÓN ESTRICTAMENTE EXPLÍCITA)

## Macro: [BULK-FLOW]
- **REGLA DE AISLAMIENTO:** IGNORA por completo esta definición a menos que el prompt del usuario contenga literalmente la etiqueta `[BULK-FLOW]`. NUNCA la apliques ni la sugieras por iniciativa propia ante palabras como "masivo", "lote", "tabla" o "selección múltiple".
- **REGLA DE ATOMICIDAD:** Cuando el usuario incluya `[BULK-FLOW]`, implementa OBLIGATORIAMENTE los siguientes 4 pilares como un bloque único e indivisible (todos juntos o ninguno):

1. **Frontend (Delegación de baja fricción):** Selección múltiple con barra de acciones contextual, envío en una sola petición por lote y liberación inmediata de la UI (actualización optimista o *toast* discreto de "Procesando en segundo plano") sin bloquear la navegación.
2. **Backend - API (Encolado rápido):** Endpoint que valida la entrada, encola la tarea en un *job queue* y responde de inmediato con `202 Accepted` + `jobId`, sin mantener abierta la conexión HTTP.
3. **Worker (Procesamiento masivo):** *Worker* en segundo plano que consume la cola y ejecuta operaciones masivas nativas en la base de datos (*bulk operations*), incluyendo reintentos y manejo de errores parciales.
4. **Tiempo Real (Feedback asíncrono):** Notificación del progreso y resultado final hacia el cliente mediante WebSockets o Server-Sent Events (SSE) para actualizar el estado en la UI.
