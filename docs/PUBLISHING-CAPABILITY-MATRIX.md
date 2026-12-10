# Matriz de Capacidades de Publicación — MR AUTOPOST CLOUD (`MR-HYBRID-ZERO-v1`)

Documento técnico oficial de capacidades para los **8 flujos diarios** (`FB-01` a `YT-02`) sobre las **4 redes sociales** (Facebook, Instagram, TikTok y YouTube) en modo cero almacenamiento persistente de archivos multimedia y cero costo de infraestructura cloud.

## Leyenda de clasificación

| Clasificación | Significado |
|---|---|
| **AUTOMÁTICO** | Ejecutado y confirmado por API oficial de extremo a extremo sin intervención manual adicional. |
| **ASISTIDO** | Preparado automáticamente (copy IA, orden, horario y guía/enlace oficial), pero requiere acción manual del propietario en la plataforma oficial porque la API no expone el control. |
| **NO DISPONIBLE** | La plataforma oficial no ofrece endpoint público soportado para esa capacidad. |
| **PENDIENTE DE VALIDACIÓN REAL** | Implementado sobre el contrato oficial documentado y verificado contra dobles HTTP deterministas; requiere validación en vivo con credenciales reales del propietario en la primera publicación controlada. |

---

## 1. Facebook — Meta Graph API v27.0 (Nativo)

Adaptador: `src/integration/facebook-publisher.js` · Orquestador: `src/integration/hybrid-orchestrator.js`

### `FB-01` — Reels y Videos cortos (MP4 vertical / video del carrusel)

| Control / Capacidad | Clasificación | Endpoint / Contrato oficial | Notas técnicas y comportamiento |
|---|---|---|---|
| Preflight de permisos (`pages_manage_posts`, `pages_read_engagement`) y modo Live | **AUTOMÁTICO** | `GET /v27.0/me/permissions` · `GET /v27.0/{page-id}` | Bloquea con `FACEBOOK_PUBLISH_PERMISSIONS_MISSING` si faltan scopes. |
| Inicialización de carga de Reel | **AUTOMÁTICO** | `POST /v27.0/{page-id}/video_reels` (`upload_phase=start`) | Crea `video_id` oficial. |
| Transferencia binaria en memoria (Zero Storage) | **AUTOMÁTICO** | `POST https://rupload.facebook.com/video-upload/v27.0/{video_id}` | Binario en RAM, nunca se guarda en disco. |
| Programación nativa de Reel (`SCHEDULED`) | **AUTOMÁTICO** | `POST /v27.0/{page-id}/video_reels` (`upload_phase=finish`, `video_state=SCHEDULED`, `scheduled_publish_time`) | Confirmación verificada con `GET /v27.0/{video_id}?fields=status,permalink_url`. |
| Video largo / Feed con título, descripción y programación | **AUTOMÁTICO** | `POST /v27.0/{page-id}/videos` | Soporta `scheduled_publish_time` y `published=false`. |
| Portada personalizada en Reel (`video_reels`) | **ASISTIDO** | No expuesto en `video_reels` finish | El backend devuelve `assistedSteps` indicando seleccionar portada en Meta Business Suite. |
| Subtítulos SRT (`es-419` / `en-US`) en Reel | **ASISTIDO** | No expuesto en `video_reels` finish | `assistedSteps` guía la carga manual en Meta Business Suite cuando aplica. |
| Etiqueta de contenido con IA / Remix / Compartir en Historia | **ASISTIDO** | No expuesto en Meta Graph API v27.0 | Reportado explícitamente en `assistedSteps`; nunca se marca como aplicado automáticamente. |
| Validación en vivo con Página real en modo Live | **PENDIENTE DE VALIDACIÓN REAL** | Meta Graph API v27.0 (App en modo Live) | Requiere primera prueba controlada del propietario con Página real. |

### `FB-02` — Carrusel multi-foto (10 imágenes ordenadas `001`–`010`)

| Control / Capacidad | Clasificación | Endpoint / Contrato oficial | Notas técnicas y comportamiento |
|---|---|---|---|
| Validación de orden exacto `001`–`010` y manifiesto SHA-256 | **AUTOMÁTICO** | Local en `facebook-publisher.js` | Verifica cantidad y orden estricto antes de transferir. |
| Carga individual de cada lámina (`published=false`) | **AUTOMÁTICO** | `POST /v27.0/{page-id}/photos` | Genera `media_fbid` en orden exacto `001`–`010`. |
| Publicación / programación del carrusel en Feed (`attached_media`) | **AUTOMÁTICO** | `POST /v27.0/{page-id}/feed` (`attached_media`, `scheduled_publish_time`, `published=false`) | Devuelve ID oficial y se reconcilia vía `GET /v27.0/{post_id}`. |
| Compartir en Historia / Etiqueta IA | **ASISTIDO** | No expuesto en Graph API `/feed` | Reportado en `assistedSteps`. |
| Validación en vivo con Página real | **PENDIENTE DE VALIDACIÓN REAL** | Meta Graph API v27.0 | Requiere prueba controlada del propietario. |

---

## 2. Instagram — Zernio API v2 Free (con Zero Content Retention)

Adaptador: `src/integration/zernio-publisher.js` · Orquestador: `src/integration/hybrid-orchestrator.js`

### `IG-01` — Reels (MP4 + portada)

| Control / Capacidad | Clasificación | Endpoint / Contrato oficial | Notas técnicas y comportamiento |
|---|---|---|---|
| Verificación de cuenta conectada y cuota Free | **AUTOMÁTICO** | `GET https://api.zernio.com/v2/accounts` | Detecta cuenta `@cuenta_ejemplo` y su ID oficial. |
| Verificación obligatoria de Zero Content Retention (`mode: 'none'`) | **AUTOMÁTICO** | `GET https://api.zernio.com/v1/content-retention` | Bloquea publicación si ZCR no está activo (`ZERNIO_ZCR_REQUIRED`). |
| Consentimiento explícito de almacenamiento temporal | **AUTOMÁTICO** | Validado localmente en bóveda DPAPI (`tempStorageConsent`) | Bloquea publicación si el propietario no activó el consentimiento. |
| Carga presignada de un solo uso (video + portada) | **AUTOMÁTICO** | `POST /v1/media/presign` + `PUT {uploadUrl}` | Bytes en memoria; URL de un solo uso bajo ZCR. |
| Programación oficial de Reel (`scheduledFor`) | **AUTOMÁTICO** | `POST https://api.zernio.com/v2/posts` | Reconciliación vía `GET /v2/posts/{id}`. Manejo de `429` sin pérdida. |
| Validación en vivo con cuenta Instagram real vía Zernio | **PENDIENTE DE VALIDACIÓN REAL** | Zernio API v2 + Instagram Graph API | Requiere primera publicación controlada del propietario. |

### `IG-02` — Carrusel de 10 imágenes ordenadas (`001`–`010`)

| Control / Capacidad | Clasificación | Endpoint / Contrato oficial | Notas técnicas y comportamiento |
|---|---|---|---|
| Carga presignada de 10 imágenes en orden estricto `001`–`010` | **AUTOMÁTICO** | `POST /v1/media/presign` + `PUT {uploadUrl}` (×10) | Conserva el orden exacto del carrusel. |
| Programación de carrusel en Instagram (`mediaItems`) | **AUTOMÁTICO** | `POST https://api.zernio.com/v2/posts` | Confirmación oficial `remote_scheduled` / `published_confirmed`. |
| Validación en vivo del carrusel de 10 imágenes | **PENDIENTE DE VALIDACIÓN REAL** | Zernio API v2 | Requiere prueba controlada del propietario. |

---

## 3. TikTok — Zernio API v2 Free (con Creator Info obligatorio)

Adaptador: `src/integration/zernio-publisher.js` · Orquestador: `src/integration/hybrid-orchestrator.js`

### `TT-01` — Video corto (MP4)

| Control / Capacidad | Clasificación | Endpoint / Contrato oficial | Notas técnicas y comportamiento |
|---|---|---|---|
| Consulta obligatoria de `creator-info` (`privacyLevels`, interacción) | **AUTOMÁTICO** | `GET /v1/accounts/{accountId}/tiktok/creator-info` | Valida privacidad permitida, `allow_comment`, `allow_duet`, `allow_stitch`. |
| Consentimiento de contenido y vista previa (`content_preview_confirmed`, `express_consent_given`) | **AUTOMÁTICO** | `POST /v2/posts` (`platformSpecificData`) | Requerido antes de enviar a TikTok. |
| Carga presignada en memoria y programación oficial | **AUTOMÁTICO** | `POST /v1/media/presign` + `PUT` + `POST /v2/posts` | Si TikTok responde en **Creator Inbox / draft**, el sistema registra `pending_creator_inbox` y **NUNCA** lo marca como publicado. |
| Selección de sonido viral específico / música de fondo a bajo volumen | **ASISTIDO** | No expuesto por TikTok Content Posting API | Reportado explícitamente en `assistedSteps` para ajuste en la app de TikTok si se requiere. |
| Validación en vivo en cuenta TikTok real | **PENDIENTE DE VALIDACIÓN REAL** | Zernio API v2 + TikTok Content Posting API | Verificar si la cuenta publica directo (`PUBLIC_TO_EVERYONE`) o aterriza en Creator Inbox. |

### `TT-02` — Carrusel fotográfico (10 imágenes ordenadas `001`–`010`)

| Control / Capacidad | Clasificación | Endpoint / Contrato oficial | Notas técnicas y comportamiento |
|---|---|---|---|
| Carga presignada de 10 imágenes ordenadas (`001`–`010`) | **AUTOMÁTICO** | `POST /v1/media/presign` + `PUT` (×10) | Orden preservado estrictamente. |
| Programación de carrusel fotográfico en TikTok (`media_type: PHOTO`) | **AUTOMÁTICO** | `POST /v2/posts` | Respeta `creator-info` y regla anti-falsos positivos (Creator Inbox ≠ publicado). |
| Música de fondo / sonido tendencia específico | **ASISTIDO** | No expuesto por API oficial de TikTok | Reportado explícitamente en `assistedSteps`. |
| Validación en vivo del carrusel fotográfico | **PENDIENTE DE VALIDACIÓN REAL** | Zernio API v2 + TikTok API | Requiere prueba controlada del propietario. |

---

## 4. YouTube — Google Data API v3 (OAuth 2.0 local DPAPI)

Adaptadores: `src/integration/youtube-publisher.js`, `src/integration/youtube-captions.js`, `src/integration/official-publishing.js`, `src/integration/hybrid-orchestrator.js`

### `YT-01` — Shorts y Video del carrusel (MP4 + subtítulos SRT ES y EN obligatorios)

| Control / Capacidad | Clasificación | Endpoint / Contrato oficial | Notas técnicas y comportamiento |
|---|---|---|---|
| Subida resumible de MP4 (streaming o memoria) | **AUTOMÁTICO** | `POST /upload/youtube/v3/videos?uploadType=resumable` | Nunca se guardan copias en disco. |
| Metadatos completos (`title`, `description`, `madeForKids`, `containsSyntheticMedia`, `publishAt`) | **AUTOMÁTICO** | `POST /upload/youtube/v3/videos` + `PUT /youtube/v3/videos` | Visibilidad pública programada en ventana válida (15 min – 180 días). |
| **Subtítulos SRT en Español (`es`) e Inglés (`en`) OBLIGATORIOS** | **AUTOMÁTICO** | `POST /upload/youtube/v3/captions` + verificación `GET /youtube/v3/captions` | **Regla crítica YT-01:** si falta el SRT en español o en inglés, el destino de YouTube se bloquea con `YOUTUBE_SRT_ES_EN_REQUIRED` sin detener Facebook, Instagram ni TikTok. Sin bypass (`captionsOptional`/`skipCaptions` eliminados). |
| Miniatura / Portada personalizada (`setThumbnail`) | **AUTOMÁTICO** | `POST /upload/youtube/v3/thumbnails/set` | Aplicada cuando hay portada adjunta y canal verificado para miniaturas personalizadas. |
| Validación en vivo con canal YouTube real | **PENDIENTE DE VALIDACIÓN REAL** | YouTube Data API v3 (cuota diaria estándar 10,000 unidades) | Requiere primera publicación controlada del propietario. |

### `YT-02` — Carrusel de 10 imágenes en YouTube Comunidad (NO excluido)

| Control / Capacidad | Clasificación | Endpoint / Contrato oficial | Notas técnicas y comportamiento |
|---|---|---|---|
| API oficial pública para crear publicaciones de YouTube Comunidad con carrusel de imágenes | **NO DISPONIBLE** | Google YouTube Data API v3 no expone endpoint para Community Posts | Documentado oficialmente por Google. |
| Inclusión como destino independiente en el Cronograma (copy IA, orden `001`–`010`, hora programada) | **AUTOMÁTICO** | `web/src/autonomous-schedule.js` (`allowYoutubeCommunity: true`) + `hybrid-orchestrator.js` | **Regla crítica YT-02:** YouTube **NO** se excluye del carrusel de 10 imágenes. |
| Entrega asistida con enlace directo oficial a YouTube Studio Comunidad | **ASISTIDO** | `https://studio.youtube.com/channel/{channelId}/content/posts` | El motor devuelve `state: 'assisted_manual_pending'`, `evidenceSource: 'assisted_handoff'`, `officialStudioUrl` y lista de `assistedSteps`. |
| Registro de confirmación manual del propietario | **ASISTIDO** | `POST /api/v1/local/hybrid/confirm-assisted` | Transiciona a `state: 'manual_confirmed'` con `evidenceSource: 'owner_manual_confirmation'` (nunca `official_api`). |

---

## Cobertura de pruebas automatizadas

- **Pruebas unitarias e integración multicanal (`test/hybrid-multichannel.test.js`):**
  - FB-01, FB-02, IG-01, IG-02, TT-01 (incluyendo Creator Inbox ≠ publicado), TT-02, YT-01 (SRT ES+EN obligatorio y bloqueo cuando falta un SRT), YT-02 (asistido + confirmación manual), aislamiento de fallos, `429` diferido, idempotencia HMAC-SHA256, y **lote diario completo de 40 destinos** (8 videos + 1 carrusel de 10 imágenes + 1 video del carrusel × 4 redes).
- **Prueba E2E real en navegador (`scripts/hybrid-browser-e2e.mjs`):**
  - Abre la interfaz real en Chromium headless, carga contenido local, ejecuta el clic real sobre **`APROBAR Y PROGRAMAR TODO`** contra proveedores HTTP simulados inyectados, y verifica ejecución real sobre Facebook, Instagram, TikTok y YouTube (incluyendo YT-01 con SRT ES+EN y YT-02 Comunidad asistido).
