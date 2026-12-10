# MR AUTOPOST CLOUD — Cierre Técnico: Bóveda DPAPI, Seguridad MCP, Cloudflare Bajo Demanda y Motor IA

## 1. Endurecimiento de la Bóveda de Credenciales (`src/integration/local-credential-vault.js`)

### Causas raíz confirmadas del incidente de corrupción (`168574` bytes · `VAULT_JSON_INVALID` · `FORMAT_UNRECOVERABLE`)
1. **Ausencia de `fsyncSync` previo al reemplazo atómico (`renameSync`)**: el archivo temporal permanecía en caché del sistema operativo; ante un corte abrupto o terminación forzada (`Stop-Process -Force`), NTFS podía persistir bytes truncados o nulos.
2. **Sin exclusión mutua entre procesos / escritores concurrentes**: múltiples procesos podían abrir la bóveda sin bloqueo y sobrescribirse entre sí (pérdida de actualizaciones y colisiones `EPERM`/`EBUSY` en Windows).
3. **Amplificación de escritura (monolito de 168 KB)**: los historiales de lotes editoriales, memoria colectiva, presupuestos y configuración del monitor compartían el mismo archivo `connections.enc` que los tokens OAuth y Bearer, provocando reescrituras completas constantes.
4. **Sin verificación criptográfica previa ni respaldos versionados**: no existía copia `.last-good.enc` ni rotación verificada de respaldos, por lo que cualquier copia posterior a la corrupción replicaba el archivo dañado.
5. **Diagnóstico genérico y riesgo de reinicialización de clave**: todos los fallos se colapsaban en `VAULT_UNLOCK_FAILED`, y `mr-autopost-manager.ps1` no bloqueaba la creación de un nuevo `master.dpapi` si `connections.enc` ya existía.

### Medidas implementadas
- **Escritura atómica durable para Windows**: `openSync(..., 'wx', 0o600)` → escritura completa → `fsyncSync(fd)` → `closeSync(fd)` → verificación criptográfica de lectura (descifrado AES-256-GCM + verificación SHA-256 + objeto JSON válido) → `renameSync` con reintento acotado ante `EPERM`/`EBUSY`/`EACCES`.
- **Bloqueo exclusivo entre procesos**: archivo `.lock` con detección de bloqueos huérfanos por PID/antigüedad y recarga del estado en disco dentro del bloqueo antes de mutar (elimina pérdidas de actualización).
- **Respaldos cifrados versionados y verificados**: respaldo `.last-good.enc` y rotación configurable (`MR_VAULT_MAX_BACKUPS`, mínimo estricto **10 versiones válidas** verificadas mediante descifrado autenticado AES-256-GCM). Nunca se sobrescribe un respaldo válido con una primaria dañada.
- **Recuperación automática transparente**: si el archivo primario está corrupto o truncado y existe un respaldo válido, se archiva la copia corrupta en `corrupted/` (sin eliminar copias archivadas), se restaura atómicamente desde el respaldo válido más reciente y se reporta el incidente sin secretos mediante `vaultHealth.recoveryIncidents`, stderr y la interfaz.
- **Cero reinicialización silenciosa**: si no existe ningún respaldo válido o la clave maestra es incorrecta, falla cerrado con diagnósticos diferenciados (`VAULT_DECRYPT_AUTH_FAILED`, `VAULT_JSON_INVALID`, `VAULT_FORMAT_INVALID`, `VAULT_EMPTY_OR_TRUNCATED`, `VAULT_SIZE_LIMIT_EXCEEDED`, `VAULT_PERMISSION_DENIED`, `VAULT_LOCK_TIMEOUT`, `VAULT_WRITE_FAILED`).
- **Separación compatible y reversible de metadatos operativos**: las claves de alta frecuencia (`local-agents:editorial-batch:v1`, `local-agents:collective-memory:v1`, `hybrid:ledger:v1`, `ai-budget`, `monitor:config`, `local-agents:muse-claims:v1`) se aíslan en `editorial-state.enc` (en `<projectRoot>\.runtime\state\editorial-state.enc` mediante `MR_VAULT_METADATA_PATH`) manteniendo intacto `connections.enc` y su clave DPAPI en `%LOCALAPPDATA%\MR AUTOPOST CLOUD\credentials`, con `migrateMetadataToSidecar()` y `rollbackMetadataToUnified()`.

## 2. Seguridad del Conector Muse MCP (`src/ai/local-agents/muse-mcp-connector.js`)
- `editorial_submit_result` exige obligatoriamente: Bearer válido, `batchId` válido, reclamo activo vigente, `claimToken` obligatorio (en esquema y validación), coincidencia en tiempo constante del hash SHA-256 del `claimToken`, lote pendiente real, `pieceId`s pertenecientes al reclamo, esquema válido, y rechazo de duplicados o piezas no autorizadas.
- Protección ante reclamos simultáneos incompatibles (`alreadyClaimed: true`, nunca filtra el token del reclamo activo).
- Soporte de entregas parciales, expiración de leases (`MUSE_CLAIM_EXPIRED`), persistencia de reclamos tras reinicio y rechazo de reutilización indebida (`MUSE_CLAIM_TOKEN_REUSED`).
- Idempotencia legítima únicamente con el `claimToken` correspondiente (`idempotentReplay: true`, `stateModified: false`, sin incrementar telemetría ni re-ejecutar GPT/Claude).
- Endpoint público `/health` minimizado (`ok`, `service`, `protocol`, `scope`), manteniendo estrictamente `/health` y `/mcp` en puerto aislado `4174` (nunca `4173`).

## 3. Cloudflare Bajo Demanda y Cuota de Tarea Programada Muse
- Deduplicación de inicios concurrentes (`startInFlight`), registro de PID en `.runtime/cloudflared/tunnel.pid.json`, limpieza de huérfanos al reiniciar, exposición de PID/estado/diagnóstico real y drenado seguro (`drainActive: true`) incluso al alcanzar el límite de 45 minutos.
- **Análisis de cuota de la tarea programada de Muse**: una ejecución cada 5 minutos equivale a un máximo teórico de **288 invocaciones diarias**. No debe asumirse consumo cero de cuota cuando no hay lotes activos mientras no exista evidencia verificable del contador real de Muse AI; por ello, el prompt de tarea instruye salida inmediata ante HTTP 530 o `pendingCount === 0` sin reintentos ni diagnósticos.

## 4. Orquestador Colectivo y Botón `ANALIZAR CON EL CEREBRO IA`
- Trazabilidad real por etapa (`executedBy`, `substituted`, `substitutionReason`, `durationMs`, `resultSummary`): ningún proveedor se atribuye participación que no ejecutó.
- Contingencia explícita (`fallbackMuseToCollective` / botón `Continuar sin Muse (contingencia)`) para impedir lotes estancados al 40 %.
- Endpoint `POST /api/v1/local/brain/analyze` y botón visible **`ANALIZAR CON EL CEREBRO IA`** en Dashboard e IA: opera de forma independiente a la carga de nuevos videos, mantiene aislamiento estricto por canal (sin mezclar datos entre canales) y distingue explícitamente métricas reales, señales públicas, estimaciones, recomendaciones y datos no disponibles (`N/D`).
