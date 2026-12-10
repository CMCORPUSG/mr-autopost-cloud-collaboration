# Integración técnica de simulación — 2026-12-01

Rama `integration/staging`. Combina el núcleo de Codex, la interfaz actualizada de Claude (`ef6bcd8`) y la auditoría Fase 3 de Muse (`c2d04e9`). `main` no se modifica. El backend es fuente de verdad para estado, bloqueo, destino, clave HMAC y pausa. La interfaz calcula hashes en memoria y envía solo metadatos a `/api/v1`. La demo exige cookie HttpOnly, CSRF, aprobación y consentimiento; no establece OAuth real. La API se inicia únicamente con `--simulation` y escucha en loopback.

## Evidencia y hallazgos

| Hallazgo | Cambio | Evidencia / condición de cierre |
| --- | --- | --- |
| F3-01 | Se prohíbe `action_required → publication_pending`. | `test/core.test.js`, caso negativo. |
| F3-02 | Reconciliación usa `source=official_api`, `remoteStatus=absent`, `remoteId` y observación reciente. | `test/core.test.js`, `test/mysql-live.test.js`; CI MySQL verde. |
| F3-03 | ID y tiempos del contenedor IG persisten con job de vencimiento y evento. | `test/mysql-live.test.js`; CI MySQL verde. |
| F3-04 | SQL guarda método de transferencia, programación y cron; cargador alimenta `requireCapability`. | `test/mysql-live.test.js`; CI MySQL verde. |
| F3-05 | Estados canónicos, digest SHA-256 de bytes y digest de carrusel v1 compartidos; HMAC solo en backend. | `web/tests/phase3.test.mjs`, `test/frontend-contract.test.js`, `test/carousel-contract.test.js`, `test/integration-http.test.js`. |
| F3-06 | Migración, claims concurrentes, leases, idempotencia, estados y expiración en MySQL 8. | `test/mysql-live.test.js` en GitHub Actions: 66/66, sin omisiones. |
| F3-07 | Conserva `remote_observed_at` en transición local. | `test/mysql-live.test.js`; CI MySQL verde. |
| F3-08 | Completar/fallar exige token de lease; reprogramar crea generación terminal. | `test/mysql-live.test.js`; CI MySQL verde. |
| F3-09 | Evidencia remota reciente y programación futura. | `test/core.test.js`. |
| F3-10 | Regla común IG: sin espera mínima, deadline estricto anterior a creación +20 h. | `web/tests/phase3.test.mjs`, `test/core.test.js`. |
| F3-11 | Tabla de presupuesto IA preparada; no hay ejecución IA. | Abierto: ledger transaccional por llamada, política de costos y autorización. |
| F3-12 | Claude reparó lectura recursiva de carpetas y estado por canal. | `web/tests/phase3.test.mjs`, `web/tests/core.test.mjs`. |
| F3-13 | Claude reparó avisos PNG/duplicados, resumen y cuotas; núcleo verifica plataforma de cuenta. | `web/tests/phase3.test.mjs`, `test/core.test.js`. Hash scrypt parametrizable/asíncrono sigue pendiente de producción. |

## Contratos y límites

- `contracts/simulation-http.d.ts` fija la forma HTTP actual. El carrusel usa SHA-256 de `mr-autopost:carousel:v1\n10\n` más diez SHA-256 en minúscula separados por `\n`, en orden y sin salto final. Ni nombres ni rutas participan.
- `contracts/gemini.d.ts` fija el borde para propuestas IA, YouTube Shorts y métricas. No habilita llamadas. Shorts exige SRT ES+EN confirmados y privacidad `private` explícita.
- `transfers/init` y `transfers/confirm` solo simulan offsets de metadatos. Nunca significan transferencia remota ni activan `transferred`.
- Ningún estado remoto se confirma en demo. `remoteAction: none` y capacidades cerradas son invariantes. Instagram fotos/carrusel permanece manual por el requisito de URL pública bajo Zero Storage estricto.

## Pruebas

Ejecutar `npm ci && npm test`. El workflow `.github/workflows/integration.yml` levanta MySQL 8 y define `MYSQL_TEST_URL`. Evidencia: Integration MySQL CI run (`58ac4e6`): **66/66 aprobadas, 0 fallidas, 0 omitidas**. La primera corrida descubrió que `mysql2` exigía autenticación segura; se permitió la clave pública solo en loopback de CI. La segunda descubrió un deadlock bajo ocho claims concurrentes; se añadió reintento acotado. La tercera reveló un job reprogramado anterior al vencimiento IG en la prueba; se consumió explícitamente antes de verificar expiración. Una corrida local sin MySQL pasa 65 pruebas puras y omite la prueba SQL, por lo que no constituye evidencia de persistencia.

## Pendientes de producción

OAuth real, sesiones persistentes, API de publicación oficial, revisión de permisos y versiones, ledger IA, prueba de Zero Storage en el hosting, reconciliación remota por adaptador, observabilidad sin cuerpos, y aprobación editorial siguen bloqueados. Ver [diagnóstico cPanel](CPANEL_DIAGNOSTIC.md), [Meta](META_ACTIVATION.md), [pasos de producción](PRODUCTION_RUNBOOK.md) y [riesgos](RISKS.md).
