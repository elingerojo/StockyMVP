# Reglas de comunicación en chat vs. archivos de documentación

Aplica una separación estricta entre cómo escribes en los archivos Markdown del proyecto y cómo te comunicas conmigo en el chat:

## 1. En los archivos del proyecto (.md)
- Mantén el formato modular actual: archivos pequeños, bien estructurados y con referencias cruzadas limpias entre secciones o documentos. No dupliques texto innecesariamente dentro de los archivos.

## 2. En tus respuestas del chat (Comunicación directa conmigo)
- **Cero punteros ciegos:** Nunca menciones una sección, párrafo, regla o archivo únicamente por su número o título. Cada vez que hagas referencia a algo en el chat, añade inmediatamente entre paréntesis un resumen de una línea explicando qué hace o qué se decidió allí.
  - Ejemplo en chat: *"Esto entra en conflicto con el manejo de errores (archivo `api-spec.md`, sección 2.1: devuelve códigos HTTP estándar sin cuerpo JSON)."*
- **Sin oraciones densas:** Evita párrafos largos con múltiples referencias cruzadas cuando me pidas validar algo.
- **Tablas para decisiones:** Si surge una duda, contradicción o cambio de plan en el chat, preséntalo en una tabla comparativa breve (Conflicto | Opción A | Opción B | Impacto) para que pueda decidir rápido sin abrir otros archivos.
- **Al actualizar archivos:** Cuando apruebe una decisión en el chat, traduce mi respuesta al formato limpio y modular que corresponde dentro de los archivos `.md`.
