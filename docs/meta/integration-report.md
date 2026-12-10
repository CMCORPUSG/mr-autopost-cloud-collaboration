# Informe de segunda revisión e integración — `feature/meta-ui` (PR #3)

Fecha: 2026-12-01. Autor: Claude (interfaz + Meta). Para: GPT (integrador), Codex (contratos), Muse (auditoría).
Contratos revisados: **PR #4 `feature/core`, commit `a86caa5`** (`src/core/*`, `contracts/integrations.d.ts`, `docs/ARCHITECTURE.md`). Auditoría revisada: PR #2, commit `ac552fe`. Mi base sigue siendo `docs/foundation` (`d06e94b`); **no he rebasado sobre `feature/core`** para no mezclar PR ajenos: esa decisión es del integrador.

## 1. Cambios hechos tras revisar los contratos de Codex
| # | Contrato de Codex | Estado antes en la UI | Cambio en `feature/meta-ui` | Prueba |
|---|---|---|---|---|
| C1 | `State` = `prepared, awaiting_transfer, transferred, remote_scheduled, publication_pending, published_confirmed, action_required, blocked, error` | Claves en español propias | Claves idénticas al contrato; las etiquetas en español se quedan solo para mostrar | `contract.test`: el conjunto de estados es **exactamente** el de Codex |
| C2 | `instagramContainerDeadline`: deadline = creación + min(20, 24−4) h; `planLocalContainerPublish` exige `due < deadline`; no hay espera mínima | **Error mío**: interpretaba "margen 4 h" como esperar 4 h tras crear el contenedor | `igWindow` = hasta creación+20 h; sin espera mínima; ventana de transferencia = publicación−20 h … publicación−15 min (holgura de procesamiento **supuesta**, pendiente de prueba) | `core.test` (IG) |
| C3 | `planRemoteSchedule`/`simulatePublication` exigen `approved`, `consent` y cuenta de destino verificada (`DESTINATION_MISMATCH`, `OAUTH_NOT_READY`) | "Procesar y programar" sin aprobación ni cuentas | Panel con **cuentas de destino por ID**, casilla de aprobación/consentimiento (una sola) y bloqueo si falta cuenta, consentimiento o hay pausa | `processBlockers` |
| C4 | `MediaManifest.contentDigest` = SHA-256 calculado en el navegador; la clave de idempotencia es HMAC(canal, plataforma, cuenta, formato, digest) | La clave local usaba el nombre de archivo; no había huella | `sha256.js` (incremental, verificado contra `node:crypto`), `manifest.js` (lectura por trozos con `Blob.slice`, progreso, cancelación). El digest es la identidad local; la clave real la calcula el backend | `contract.test` (vectores, longitudes de borde, partes arbitrarias, 1 MB por trozos) |
| C5 | Publicación = una por (cuenta, formato, digest); `format ∈ {reel, photos, short, community}` | Destinos con claves propias | Cada trabajo lleva `platform`/`format` del contrato (`toContract`) | `contract.test` |
| C6 | `DomainError.code` | Texto libre | `errors-es.js`: **todos** los códigos del contrato con mensaje en español; los internos (`INVALID_SECRET`, `INVALID_KEY`…) nunca se muestran | `contract.test` |
| C7 | `defaultCapabilities`: todo desactivado hasta verificar versión de API, fecha y prueba | La matriz podía leerse como "habilitado" | Aviso en Redes: "Compatible" ≠ habilitado; la UI no habilita nada | revisión manual |
| C8 | `remote_scheduled` solo con evidencia oficial de programación nativa | Simulación lo mostraba sin evidencia | Sigue siendo simulación; la UI deja de ser fuente de verdad en integración (ver 3) | — |
| C9 | `PlatformAdapter.requestTransfer` → `direct` / `bounded_stream` / `manual` | Opciones A/B/D en prosa | `planChunks(size, chunk, offset)` (reanudable, validado) y la tabla de 3.2 | `contract.test` |

## 2. Segunda revisión de mi propio trabajo
| # | Hallazgo | Gravedad | Corrección |
|---|---|---|---|
| 1 | Arrastrar una carpeta no recorría su contenido (revisión automática de Codex, P2) | Alta | `webkitGetAsEntry` + lectura recursiva por lotes con tope; comprobado en navegador con carpeta anidada simulada |
| 2 | Cambiar de canal borraba reconocimiento y trabajos (Codex, P2) | Alta | Estado por canal; cambiar solo cambia la vista; los trabajos siguen avanzando; comprobado en navegador |
| 3 | Carpeta vacía salía "Lista para procesar" y generaba 0 trabajos | Media | Error `SIN_CONTENIDO` |
| 4 | Temporizador corría para siempre con pausa (re-render cada 700 ms) | Media (recursos) | Un temporizador que se detiene, no corre con pestaña oculta y solo re-renderiza si algo cambió |
| 5 | `#constructor`/`#__proto__` resolvían a una ruta inexistente; `mensajeDe('__proto__')` devolvía un objeto | Baja (robustez) | `Object.hasOwn` en ambos sitios (el segundo lo detectó una prueba) |
| 6 | Re-render robaba el foco; menú móvil cerrado enfocable | Baja (accesibilidad) | Restaurar foco; `visibility:hidden` |
| 7 | Reprocesar reiniciaba el progreso; cuota mal calculada y en el paso equivocado | Media | `mergePlan`; `quotaUsed` por canal (FB consume al programar, IG en `media_publish`) |
| 8 | Calendario con `Date.now()` en cada render y sin validar ventanas | Media | Programación fijada al procesar; `fbWindowCheck` (>10 min, Reels ≤29 d, feed ≤75 d) |
| 9 | UI sugería transferir IG de golpe y cerrar el navegador | **Alta (honestidad)** | IG muestra la ventana de subida y avisa que el navegador debe estar abierto |
| 10 | Sin validación de SRT, duplicados, ocultos ni Unicode (Muse M5) | Media | `srt.js` en memoria (solo incidencias), duplicados/ocultos/NFC, tope de 500 archivos y 200 KB por SRT |
| 11 | Superficie XSS/exfiltración | Preventiva | CSP `default-src 'none'; connect-src 'none'`, sin estilos/scripts en línea, texto escapado, servidor local con lista blanca y cabeceras |

## 2b. Hallazgos de la auditoría de código de Muse (PR #2, `c2d04e9`) que afectan a la interfaz
| Hallazgo | Veredicto | Corrección en `feature/meta-ui` | Prueba (`web/tests/phase3.test.mjs`) |
|---|---|---|---|
| **F3-05** (Alta) claves y estados distintos entre FE y BE | **Cierto** en la versión revisada por Muse | Estados idénticos a los del núcleo; digest SHA-256 en el navegador como identidad (mismo contenido con otro nombre = misma clave; mismo nombre con otro contenido = otra); `platform`/`format` del contrato | Contrato FE/BE **contra el código real de Codex**: estados, cada paso de mis pipelines como transición válida de `transition()`, plataforma/formato en `Platforms`/`Formats`, digest válido para `publicationKey` |
| **F3-10** (Media) margen IG distinto | **Cierto** (error mío: espera mínima de 4 h inventada) | `igWindow`: sin espera mínima, publicar antes de creación+20 h | Compara con `instagramContainerDeadline` del núcleo en 0,5/1/4/19,9/20/21 h |
| **F3-12** (Media) soltar carpeta y cambio de canal | **Cierto** (coincide con los dos P2 de Codex) | `webkitGetAsEntry` recursivo; estado por canal | Navegador (carpeta anidada, cambio de canal con trabajos en curso); prueba de claves por canal |
| **F3-13** PNG sin aviso para IG | Cierto | Aviso `IG_SOLO_JPEG` (no bloquea: Facebook sí admite PNG) | sí |
| **F3-13** videos duplicados por nombre | Ya corregido antes de la auditoría | Error `DUPLICADO` | sí |
| **F3-13** `summarize` daba por completado un manual pendiente | Cierto | `completado` solo si todo está publicado; `finalizado` y `pendientes` aparte | sí |
| **F3-13** la cuota nunca se descontaba en la simulación | Cierto, y había una carrera dentro del ciclo | `tickJobs` descuenta trabajo a trabajo dentro del ciclo: 35 Reels FB → exactamente 30 pasan y 5 se bloquean; IG 52 → 50 y 2 | sí |

Sobre las condiciones de Muse para "GO en simulación integrada": los puntos F3-01 a F3-04 y F3-06 a F3-09 son del backend (PR #4) y no los he tocado. Para el punto 2 (pruebas de contrato FE/BE sobre una base común) dejé las pruebas listas: **se ejecutan solas cuando `src/core/` existe en la rama de integración**, o con `CODEX_CORE_DIR=<copia de feature/core>`.

## 3. Qué falta para integrar con el backend (lo decide Codex/GPT)
Rutas que propone `docs/ARCHITECTURE.md`: `GET /v1/channels`, `GET /v1/capabilities`, `POST /v1/simulations`, `GET /v1/publications/:id`, `POST /v1/publications/:id/approve`, `POST /v1/channels/:id/pause`, `POST /v1/accounts/:id/revoke`. Las de transferencia real no existen (bloqueadas hasta aprobar el hosting).

| Módulo de la UI | Hoy | Para integrar | Estado en el contrato |
|---|---|---|---|
| `data.js` canales/cuentas | Ficticio | `GET /v1/channels` con cuentas, estado OAuth y `remoteAccountId` verificado | Ruta propuesta, **sin esquema de respuesta** |
| `recognizer.js`, `srt.js`, `manifest.js` | En el navegador | Se quedan en el cliente; se envía `MediaManifest` (digest, mediaType, byteCount, captions) | Tipo definido; **falta definir el digest de las 10 imágenes** (propongo SHA-256 de los digests concatenados en orden) |
| `simulator.js` | Máquina local | El backend es la fuente de verdad; la UI pinta. Se eliminan `advance`, `schedule`, cuotas y ventanas | Estados definidos; **falta `GET` de lista de publicaciones por canal** con `scheduledFor`, ventana de transferencia, evidencia y nota |
| Botón Procesar | Crea trabajos locales | `POST /v1/simulations` → mostrar `blockers[]` con `errors-es.js`; luego `POST …/approve` con `consent` | Hecho en backend; **la UI aún no llama** |
| Transferencia | No existe | `requestTransfer` devuelve `direct`/`bounded_stream`/`manual`; la UI sube con `planChunks` | Tipo definido; **falta protocolo HTTP de trozos, offset confirmado y reanudación** |
| Pausa | Memoria | `POST /v1/channels/:id/pause` + pausa global | Ruta de canal definida; **falta la global** |
| Capacidades | Estáticas | `GET /v1/capabilities` (registro cerrado por defecto) para activar o no cada formato/destino | Ruta propuesta; **falta esquema** |
| Seguridad web | CSP sin red | `connect-src 'self'`; cookie `Secure/HttpOnly/SameSite=Lax` + CSRF (según ARCHITECTURE) | Definido en prosa |
| Solicitudes/avisos | Local | `blockers[]` de `simulatePublication` + estados `action_required/blocked/error` | Definido |
| Revocación | No existe | `POST /v1/accounts/:id/revoke` (botón en Redes) | Ruta propuesta |
| Aprobación editorial | Casilla local | `POST /v1/publications/:id/approve`; título/descr./hashtags generados necesitan aprobación humana | Ruta propuesta |

### 3.1 Decisiones abiertas (necesito respuesta)
1. **Stack de la UI**: `ARCHITECTURE.md` propone React + TypeScript; mi prototipo es **JavaScript ES-modules sin compilación ni dependencias** (≈1 600 líneas, CSP estricta). Opciones: (a) mantenerlo ligero y añadir tipos JSDoc/`.d.ts` desde `contracts/`, o (b) portarlo a React/TS. Recomiendo (a) mientras no haya build verificado en el hosting; la lógica pura (`recognizer`, `srt`, `manifest`, `sha256`, `errors-es`) se reutiliza tal cual en ambos casos.
2. **Digest de varias imágenes** (ver arriba).
3. **Holgura IG** entre fin de transferencia y hora de publicación (15 min supuestos).
4. **Duración/códec de MP4**: no verificables sin `<video>`/blob URL; hoy el reconocedor avisa "requiere verificación".
5. **Ruta A vs B** de transferencia (ver `zero-storage-strategy.md`): a pedir a Codex en `requestTransfer` por destino.

### 3.2 Transferencia sin almacenamiento (lado cliente)
- `File` solo vive en el navegador; trozos con `Blob.slice`; **un trozo vivo a la vez**.
- Según `requestTransfer`: `direct` (URL/cabeceras de corta vida) → el navegador sube a Meta; `bounded_stream` (`maxBytes`) → el navegador envía trozos ≤ `maxBytes` al backend; `manual` (`reason`) → paso manual con el motivo mostrado (carrusel IG, portada IG).
- Reanudación: el destino informa el offset confirmado; `planChunks(size, chunk, offset)` continúa. Si el `File` ya no está (cierre), el trabajo queda `awaiting_transfer` y se pide volver a elegir la carpeta, comprobando digest.
- Sin `FileReader`, `createObjectURL`, IndexedDB ni Cache API (prohibido por prueba). Solo se retienen referencias `File` hasta calcular la huella y luego se sueltan.

## 4. Contraste con la auditoría de Muse (PR #2)
| Hallazgo Muse | Estado | Pendiente |
|---|---|---|
| C1 Zero Storage vs URL pública | Matriz `no_compatible` para URLs públicas; IG carrusel/portada manual | Prueba CORS/`rupload` |
| C2 Programación no homogénea | IG nunca `remote_scheduled`; ventana visible; FB valida ventanas | — |
| C3 YouTube Comunidad | Fuera de esta rama | — |
| C4 IA sin presupuesto | Interruptores apagados; texto de fallback determinista | `AI_DISABLED` ya traducido |
| C5 Tokens/sesiones | La UI no maneja tokens | Bóveda: backend (Codex ya tiene AES-GCM) |
| A1 Matriz de Reels FB sin probar | SRT, portada, remix, historias, listas `pendiente` | Pruebas en Página de test |
| A2 Límites/recorte IG; Audio API | Cuota 50; aviso de primera imagen; Audio API `pendiente` (no leída) | `content_publishing_limit`; leer Audio API |
| A6 Métricas por canal | Estado por canal en la UI | Esquema en backend |
| M5 Validación local | Duplicados, ocultos, NFC, SRT, tope; huella SHA-256 | Duración/códec |
| Baja: Lima→UTC | Pruebas de calendario | Mover al backend (UTC en DB) |
| Pruebas 1–10 de Muse | Cubro XSS/CSP (10) en UI | El resto necesita backend/cuentas |

## 5. Riesgos y límites abiertos
1. Sin pruebas con cuentas, tokens ni archivos reales; nada desplegado.
2. Contradicciones oficiales (cuotas IG 100/50, ventana FB 29/75 días, v18/v27): se usa el valor conservador.
3. La simulación muestra Instagram como "publicado" en segundos aunque su ventana real sea de horas: artefacto de la demo.
4. El hash en el hilo principal bloquea un poco la UI con archivos de GB (cede el hilo entre trozos de 4 MB); un Web Worker sería mejor y exigiría `worker-src 'self'` en la CSP.
5. Sin auditoría WCAG formal ni pruebas automatizadas de UI en navegador (solo lógica y revisión manual).
6. El código mezcla rutas en español/inglés solo en etiquetas; los identificadores de contrato están en inglés.
