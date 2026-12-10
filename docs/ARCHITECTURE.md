# Arquitectura técnica de fundación

Estado: base funcional en simulación. El hosting y las API de producción no están verificados. Esta rama no habilita publicaciones ni gastos.

## Decisiones

| Capa | Decisión | Motivo / condición |
| --- | --- | --- |
| Web | JavaScript ESM y CSS de Claude, sin compilación | Interfaz ligera; la API local de simulación es la fuente de estados. |
| Núcleo | Módulos ESM sin dependencias de ejecución, Node >=22 para desarrollo/CI | Estados, autorización, planificación y contratos compartidos. Node en cPanel sigue por verificar. |
| Backend | API HTTPS con sesiones de servidor y adaptadores oficiales, pendiente | Ningún endpoint de publicación se monta hasta validar runtime, proxy, streaming y OAuth. |
| Datos | MySQL/MariaDB InnoDB, solo metadatos | `src/persistence/mysql/001_foundation.sql`; compatibilidad de versión por verificar. |
| Cola | Tabla `jobs`, reclamo atómico y lease | Cron puede lanzar un proceso breve si el host lo permite; sin daemon obligatorio. |
| Hora | UTC en DB; presentación `America/Lima` | Evita ambigüedad de cambios de zona. |
| Multimedia | Originales en navegador y destinos oficiales | Jamás disco, DB, caché, logs, backups o bucket propios. |

## Límites de módulos

- `src/core`: lógica pura, simulación, estados, autorización, capacidad, idempotencia y programación.
- `src/persistence/mysql`: esquema y adaptador SQL inyectable; `mysql2` es dependencia de desarrollo para CI. La conexión de producción requiere verificar el hosting.
- `src/integration`: API HTTP local de simulación. Acepta solo metadatos, exige cookie de demostración, CSRF, aprobación, consentimiento y cuenta de destino.
- `web`: interfaz de Claude; SHA-256 incremental en el navegador y cliente de API del mismo origen.
- `contracts`: tipos de las plataformas y proveedores IA para que otros agentes implementen sin cambiar el núcleo.
- `test`: pruebas del núcleo sin servicios externos ni credenciales.

Claude puede desarrollar la UI y Meta en módulos propios; Gemini puede implementar IA, métricas y YouTube; Muse puede auditar. Cambios de contrato requieren revisión coordinada. `docs/foundation` es referencia documental, no prueba de capacidad técnica.

## Flujo de publicación

1. Usuario autenticado escoge canal y cuenta vinculada; el backend comprueba membresía, cuenta remota, consentimiento, pausa y capacidad.
2. El navegador calcula SHA-256 del archivo. El servidor persiste solo una clave HMAC de canal + cuenta + formato + digest; el digest original puede permanecer solo en memoria. Se valida tamaño y tipo antes de cualquier transferencia.
3. `simulatePublication` devuelve el plan y bloqueos. No envía contenido ni cobra API. La revisión editorial ocurre antes de un flujo real.
4. En una futura integración real, el adaptador obtiene un destino oficial de carga directa temporal, o el backend transmite en memoria con límites estrictos. Si el hosting/proxy/API aloja temporalmente el cuerpo, el flujo queda deshabilitado y pasa a acción manual.
5. La transferencia y la programación se confirman con evidencia de la API oficial, ID remoto y hora observada. Solo entonces cambian los estados remotos.
6. Un cron reclama trabajos vencidos. Un lease vencido pasa a `reconcile`; el adaptador consulta la API oficial antes de reintentar. Nunca se asume que un timeout significa ausencia.

El navegador debe permanecer abierto mientras haya bytes por transferir desde sus archivos locales. Cerrar la pestaña solo es seguro cuando el destino remoto confirmó la transferencia; un plan o una cola local no equivalen a carga completa.

## Autenticación y aislamiento

- Identidad local: contraseña con scrypt y sal aleatoria; tokens de sesión aleatorios, únicamente hash en DB. La futura capa HTTP usa cookie `Secure`, `HttpOnly`, `SameSite=Lax`, expiración y rotación; solicitudes con cambio de estado exigen CSRF.
- Autorización: `viewer`, `editor`, `owner` por canal; consultas y cambios llevan `channel_id`. Cuenta de plataforma, publicación y trabajo tienen claves foráneas compuestas para impedir cruces de canal.
- OAuth: consentimiento oficial y permisos mínimos por cuenta. Token solo en backend, AES-256-GCM con clave maestra de 32 bytes fuera de Git y DB; AAD vincula canal y cuenta. Revocación detiene trabajos. Nunca se muestran credenciales al navegador ni se escriben en logs.
- La futura API no aceptará `actorId` del cliente como identidad: proviene de la sesión validada. También debe verificar el ID remoto de la cuenta antes de actuar.
- La clave HMAC de idempotencia es distinta de la clave de cifrado. Rotar cualquiera exige un procedimiento de migración explícito.

## Estados, cola y duplicados

`prepared → awaiting_transfer → transferred → remote_scheduled/publication_pending → published_confirmed` son rutas posibles, según destino. `remote_scheduled` se reserva a programación nativa confirmada por API oficial. Para Instagram Reels, una tarea cron local dentro de la ventana del contenedor usa `publication_pending`; nunca se presenta como programada remotamente. `action_required`, `blocked` y `error` señalan intervención o recuperación. Una simulación permanece en `prepared` y reporta `remoteAction: none`.

`publications.idempotency_key` es única. `jobs(publication_id, kind, generation)` también es única; una generación nueva exige que la previa termine. El `UPDATE ... ORDER BY ... LIMIT 1` reclama un solo trabajo de la cola; el lease evita dos ejecutores simultáneos. La expiración no reencola automáticamente: obliga a reconciliar. La prevención de duplicados depende además de que cada adaptador busque el resultado remoto antes del reintento; si la API no permite esa comprobación, el trabajo requiere revisión manual.

## Contratos de UI y API de simulación

La UI trabaja con `channelId`, `accountId`, manifiesto sin contenido y plan de simulación. La API local implementa `GET /api/v1/demo/bootstrap`, `GET /api/v1/channels`, `GET /api/v1/capabilities`, `GET /api/v1/publications?channelId=…`, `POST /api/v1/simulations`, `POST /api/v1/demo/pause`, `POST /api/v1/transfers/init` y `POST /api/v1/transfers/confirm`. Estas dos rutas de transferencia solo confirman offsets de metadatos: no reciben bytes ni prueban una transferencia remota. Las rutas de transferencia real quedan sin montar hasta aprobar el hosting y los adaptadores. Cada respuesta de simulación lleva `mode: simulation`, `remoteAction: none`, bloqueos explícitos y costo adicional estimado 0.

No se permite un campo genérico `payload`, ni contenido de archivo, guion o SRT en estas rutas. Los metadatos editoriales generados (título, descripción, hashtags) se almacenan aparte y necesitan aprobación humana. La UI no debe presentar `prepared`, `transferred` o `publication_pending` como publicación exitosa.

## Capacidad de plataformas e IA

La configuración inicial en `defaultCapabilities` deshabilita Facebook, Instagram, TikTok y YouTube. Cada acción/formato se habilita únicamente con versión de API, fecha, permisos y prueba del flujo oficial registrados. `PlatformAdapter` exige transferencia, reconciliación, programación, publicación y revocación; un método puede devolver `manual` cuando la API o el hosting impiden Zero Storage. Instagram y TikTok no reciben capacidad de programación remota por analogía. Los adaptadores GPT, Claude, Gemini y Muse son opcionales; deben tener autorización de API propia, política de retención revisada y presupuesto explícito. Las suscripciones de consumo no se convierten en cuotas de API. El motor determinista funciona sin IA.

La matriz operativa y pasos manuales están en [CAPABILITIES.md](CAPABILITIES.md). No se declara compatibilidad real por el mero hecho de existir un tipo o contrato.
