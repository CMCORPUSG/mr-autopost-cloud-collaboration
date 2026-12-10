# MR AUTOPOST CLOUD — Cierre del Motor Inteligente Gemini

> **Rama:** `feature/gemini-final-production` (desde `feature/final-consolidation` / PR #17)  
> **Estado:** Motor de IA cerrado y verificado para integración; **producción sigue NO-GO** hasta auditoría, configuración de credenciales reales, OAuth de redes sociales (responsabilidad de GPT), y autorización explícita del propietario.

---

## 1. Implementación completada

### A. Adaptadores oficiales de proveedores IA (`src/ai/providers.js`)
- **Gemini (`createGeminiOfficialAdapter`)**: cliente REST oficial (`v1beta/models/{model}:generateContent`) usando Node.js 22 `fetch` nativo y cabecera `x-goog-api-key` (nunca expuesta en URLs ni logs), respuesta JSON estructurada y conteo real de tokens/costo desde `usageMetadata`.
- **OpenAI (`createOpenAiOfficialAdapter`)**: cliente REST oficial (`v1/chat/completions`, `Authorization: Bearer ...`, `response_format: json_object`, conteo desde `usage`).
- **Claude (`createClaudeOfficialAdapter`)**: cliente REST oficial (`v1/messages`, `x-api-key` + `anthropic-version: 2023-06-01`, conteo desde `usage`).
- **Proveedores condicionados (`PROVIDER_CATALOG`)**: `muse`, `antigravity` y `ollama_remote` quedan explícitamente marcados como `conditional_official_pending` y rechazan invocaciones no verificadas (`PROVIDER_CONDITIONAL_UNAVAILABLE`) sin simular conexiones oficiales.
- Todos los adaptadores son **fail-closed** por defecto (`allowNetwork: false` → `NETWORK_DISABLED_IN_SIMULATION`) y exigen credencial descifrada en servidor (`REAL_CREDENTIAL_REQUIRED`).

### B. Persistencia real MariaDB/MySQL y ledger transaccional (`src/persistence/mysql/002_ai_intelligence.sql`, `src/persistence/mysql/ai-store.js`)
- Migración InnoDB `utf8mb4` compatible con **MySQL 8.0** y **MariaDB 10.11** (sin tipos exclusivos incompatibles): `ai_connections`, `ai_quota_ledger`, `ai_reservations`, `ai_inference_cache`, `channel_metric_snapshots`, `editorial_memory_entries`, `editorial_experiments`, `editorial_calendar_items`.
- **`MySqlAiStore`**:
  - Cifrado AES-256-GCM en reposo reutilizando `src/core/auth.js` con AAD vinculado a `instanceId + channelScope + connectionId`.
  - Control transaccional de cuotas, llamadas, tokens y presupuestos con `SELECT ... FOR UPDATE` y reintento ante deadlocks (`ER_LOCK_DEADLOCK` / `ER_LOCK_WAIT_TIMEOUT`), cubriendo buckets compartidos por organización/proyecto (p. ej. Google Gemini + Antigravity).
  - Detección y bloqueo de sobreconsumo (`overrun_blocked`).
  - Recuperación ante reinicios/caídas mediante expiración atómica de reservas huérfanas (`expireStaleReservations`).
  - Caché de inferencia persistente en SQL (`ai_inference_cache`) que sobrevive reinicios.
  - Métricas, memoria editorial append-only y calendario estrictamente aislados por `(instance_id, channel_id)`.

### C. Deduplicación concurrente y cero tokens en reposo (`src/ai/collaborative-brain.js`)
- Deduplicación **single-flight** (`this.inFlight`) para solicitudes concurrentes con igual `(channelId, taskType, sourceDigest)`: múltiples llamadas simultáneas ejecutan el proveedor una sola vez.
- Integración con `cacheStore` persistente (`MySqlAiStore`) y bloqueo estricto de eventos de reposo (`ZERO_IDLE_INFERENCE`).

### D. Conexión con endpoints HTTP e interfaz existente (`src/integration/ai-http-controller.js`, `src/integration/simulation-http.js`, `web/src/integration-client.js`, `web/src/app.js`)
- Endpoints bajo sesión + CSRF + autorización por canal (sin exponer secretos):
  - `GET /api/v1/ai/status`
  - `GET /api/v1/ai/calendar`
  - `GET /api/v1/ai/memory`
  - `POST /api/v1/ai/connections`
  - `POST /api/v1/ai/editorial/plan`
  - `POST /api/v1/ai/calendar/recommend`
  - `POST /api/v1/ai/metrics`
- Integrados en `web/src/integration-client.js` y en el panel AI Command Center de `web/src/app.js` sin alterar el diseño Premium V4.2 ni tocar OAuth de redes sociales.

---

## 2. Funciones que requieren credenciales o autorizaciones reales

| Función / Módulo | Requisito para activación real | Estado actual |
| --- | --- | --- |
| Inferencia real Gemini / OpenAI / Claude (`src/ai/providers.js`) | Clave API BYOK o OAuth oficial con alcance de inferencia, `allowNetwork: true`, `spendAuthorized: true` y `spendConsentId` con presupuesto > 0 | **Bloqueado (fail-closed)** |
| Proveedores condicionados (`muse`, `antigravity`, `ollama_remote`) | Disponibilidad de API oficial verificada, términos/retención revisados y endpoint HTTPS autenticado | **Pendiente / Manual** |
| Persistencia MariaDB en hosting cPanel | Credenciales reales de DB, `MASTER_KEY` de 32 bytes fuera de Git y ejecución de `001_foundation.sql` + `002_ai_intelligence.sql` | **Migración y store listos; DB real sin conectar** |
| OAuth y publicación en redes sociales (FB, IG, YT, TikTok) | Responsabilidad de GPT + verificación de permisos/apps oficiales | **Sin modificar (bloqueado por defecto)** |

---

## 3. Evidencia verificable de pruebas

- `npm test -- --test-reporter=spec`: **143 pruebas totales, 141 pasan, 0 fallan, 2 omitidas** (exclusivamente `MYSQL_TEST_URL` y `REQUIRE_CODEX_CORE=1` ejecutados en el workflow CI `Integration MySQL`).
- `test/gemini-mysql-persistence.test.js` ejecuta pruebas live transaccionales de concurrencia, recuperación ante reinicio y aislamiento cuando `MYSQL_TEST_URL` está definido en CI.
- Smoke visual en headless Chrome (`scripts/visual-smoke.mjs`): 52 rutas (13 rutas × 4 anchos), tema día/noche, piloto editorial conectado a `/api/v1/ai/status` y vista previa local, sin excepciones de runtime ni violaciones CSP.
- **\$0.00 / 0 tokens reales consumidos**; sin credenciales reales, sin publicaciones reales ni despliegue.
