<!-- GENERADO por web/scripts/gen-matrix.mjs desde web/src/capabilities.js. No editar a mano. -->
# Matriz de capacidades oficiales — Facebook e Instagram

Fuentes oficiales de Meta leídas el 2026-12-01 (Graph API v27.0). Estados: Compatible / Condicionado / No compatible / Pendiente de prueba. Nada aquí se ha probado contra una cuenta real. Revalidar antes de implementar.

**Resumen:** Compatible: 16 · Condicionado: 13 · No compatible: 7 · Pendiente de prueba: 10

## Facebook — Reel

| Campo | Estado | Nota | Fuente |
|---|---|---|---|
| Subida de bytes locales (rupload, offset/file_size) | Condicionado | POST rupload.facebook.com/video-upload/{id} con cabecera Authorization: OAuth. El token no puede ir al navegador (SPEC); requiere relevo en memoria por trozos. CORS directo desde navegador no documentado. | [doc](https://developers.facebook.com/docs/video-api/guides/reels-publishing) |
| Subida por file_url | No compatible | Exige URL pública http/https sin autenticación: obligaría a alojar el archivo (viola Zero Storage). | [doc](https://developers.facebook.com/docs/video-api/guides/reels-publishing) |
| title | Compatible | Parámetro de la fase finish. | [doc](https://developers.facebook.com/docs/graph-api/reference/page/video_reels) |
| description (con hashtags) | Compatible | No existe campo de hashtags aparte: van dentro de description. | [doc](https://developers.facebook.com/docs/video-api/guides/reels-publishing) |
| Portada personalizada | Pendiente de prueba | La guía remite a /video/thumbnails (referencia no leída). Probar antes de prometer. | [doc](https://developers.facebook.com/docs/video-api/guides/reels-publishing) |
| SRT español e inglés | Pendiente de prueba | POST /{video_id}/captions, archivo filename.locale.srt, máx. 200K. Compatibilidad con Reels no declarada; locales válidos no listados. Si falla: manual. | [doc](https://developers.facebook.com/docs/graph-api/reference/video/captions) |
| Audiencia pública | Condicionado | La guía indica alcance público implícito en Páginas; el parámetro privacy no figura en la tabla. Verificar en prueba. | [doc](https://developers.facebook.com/docs/video-api/guides/reels-publishing) |
| Etiqueta de IA (is_ai_generated) | Compatible | Booleano, por defecto false; es autodeclaración del desarrollador. | [doc](https://developers.facebook.com/docs/graph-api/reference/page/video_reels) |
| Configuración de remix / audio | Pendiente de prueba | No documentado en guía ni referencia. Mantener ajuste existente de la Página. | [doc](https://developers.facebook.com/docs/video-api/guides/reels-publishing) |
| Compartir en historias | Pendiente de prueba | Sin parámetro documentado; solo consta límite de 60 s para reels publicados como historia. | [doc](https://developers.facebook.com/docs/video-api/guides/reels-publishing) |
| Listas de reproducción | Pendiente de prueba | No documentado para Reels. Paso manual si se requiere. | [doc](https://developers.facebook.com/docs/video-api/guides/reels-publishing) |
| Programación | Condicionado | video_state=SCHEDULED + scheduled_publish_time (Unix): más de 10 min y dentro de 29 días. Estado "programado remoto" solo tras leer publish_status=scheduled. | [doc](https://developers.facebook.com/docs/video-api/guides/reels-publishing) |
| Requisitos de video | Condicionado | 9:16, 3–90 s, mín. 540x960 (rec. 1080x1920), 24–60 fps, H.264/H.265, AAC. Un video fuera de rango se bloquea, no se recorta. | [doc](https://developers.facebook.com/docs/video-api/guides/reels-publishing) |
| Cuota | Compatible | 30 publicaciones por API en 24 h móviles; Meta recomienda contarlas también al programar. | [doc](https://developers.facebook.com/docs/video-api/guides/reels-publishing) |
| Estadísticas | Compatible | GET /{video-id}/video_insights: blue_reels_play_count, fb_reels_total_plays, post_impressions_unique, post_video_avg_time_watched, etc. (lifetime). Datos de 2 años. | [doc](https://developers.facebook.com/docs/graph-api/reference/video/video_insights/) |

## Facebook — Fotos (10)

| Campo | Estado | Nota | Fuente |
|---|---|---|---|
| Publicación de 10 imágenes ordenadas | Condicionado | Cada foto: POST /{page}/photos (multipart, published=false) y luego POST /{page}/feed con attached_media[i]={media_fbid} en orden. Subida de bytes soportada; fotos sin publicar caducan en ~24 h. | [doc](https://developers.facebook.com/docs/graph-api/reference/page/photos/) |
| Formato y tamaño de imagen | Condicionado | jpeg/bmp/png/gif/tiff; la página indica hasta 4 MB. Imágenes mayores: bloqueo con aviso, sin recomprimir. | [doc](https://developers.facebook.com/docs/graph-api/reference/page/photos/) |
| message con hashtags | Compatible | Campo message del feed; hashtags dentro del texto. | [doc](https://developers.facebook.com/docs/graph-api/reference/page/feed/) |
| Texto alternativo (alt_text_custom) | Compatible | Parámetro de /photos. | [doc](https://developers.facebook.com/docs/graph-api/reference/page/photos/) |
| Programación | Condicionado | published=false + scheduled_publish_time + unpublished_content_type=SCHEDULED; ventana 10 min–75 días (feed). Fotos con temporary=true. Probar. | [doc](https://developers.facebook.com/docs/graph-api/reference/page/feed/) |
| Etiqueta de IA | Pendiente de prueba | Campo no documentado en feed/photos. Declarar manualmente si aplica. | [doc](https://developers.facebook.com/docs/graph-api/reference/page/feed/) |
| Audiencia pública | Condicionado | privacy solo figura como campo de lectura en feed; en /photos existe privacy. Verificar. | [doc](https://developers.facebook.com/docs/graph-api/reference/page/feed/) |
| Compartir en historias | Pendiente de prueba | Sin parámetro documentado. | [doc](https://developers.facebook.com/docs/graph-api/reference/page/feed/) |
| Estadísticas de Página | Pendiente de prueba | La referencia de page/insights no devolvió contenido legible; lista de métricas por leer. | [doc](https://developers.facebook.com/docs/graph-api/reference/page/insights/) |

## Facebook — Reel del carrusel

| Campo | Estado | Nota | Fuente |
|---|---|---|---|
| MP4 del carrusel como Reel | Condicionado | Mismo flujo que Reel; sujeto a requisitos de video (9:16, ≤90 s). | [doc](https://developers.facebook.com/docs/video-api/guides/reels-publishing) |

## Instagram — Reel

| Campo | Estado | Nota | Fuente |
|---|---|---|---|
| Subida resumible (upload_type=resumable) | Condicionado | POST /{ig}/media (REELS, resumable) → bytes a rupload.facebook.com/ig-api-upload/{container}. Mismas restricciones de token que FB. La guía acota upload_type a apps con Facebook Login for Business. | [doc](https://developers.facebook.com/docs/instagram-platform/content-publishing) |
| video_url pública | No compatible | Meta descarga por cURL desde un servidor público: requiere alojar el archivo. | [doc](https://developers.facebook.com/docs/instagram-platform/content-publishing) |
| Relación de aspecto 9:16 original | Compatible | Se acepta de 0.01:1 a 10:1 (9:16 recomendado), MP4/MOV, ≤300 MB, 3 s–15 min, H.264/HEVC, AAC. No se recorta. | [doc](https://developers.facebook.com/documentation/instagram-platform/instagram-graph-api/reference/ig-user/media) |
| Portada personalizada (cover_url) | No compatible | cover_url debe ser JPEG público (≤8 MB): requiere alojamiento. Alternativas: thumb_offset (fotograma, ms) o portada manual en Meta Business Suite. | [doc](https://developers.facebook.com/documentation/instagram-platform/instagram-graph-api/reference/ig-user/media) |
| Fotograma de portada (thumb_offset) | Compatible | Milisegundos; por defecto 0. Sustituto compatible con Zero Storage. | [doc](https://developers.facebook.com/documentation/instagram-platform/instagram-graph-api/reference/ig-user/media) |
| Audio original | Compatible | Se conserva el audio del archivo; audio_name solo permite renombrar una vez. Música solo con audio original. | [doc](https://developers.facebook.com/documentation/instagram-platform/instagram-graph-api/reference/ig-user/media) |
| caption y hashtags | Compatible | Máx. 2200 caracteres, 30 hashtags, 20 menciones. | [doc](https://developers.facebook.com/documentation/instagram-platform/instagram-graph-api/reference/ig-user/media) |
| Etiqueta de IA (is_ai_generated) | Compatible | Autodeclaración. En carruseles solo en el contenedor padre. | [doc](https://developers.facebook.com/documentation/instagram-platform/instagram-graph-api/reference/ig-user/media) |
| Audio autorizado / tendencia (Audio API, audio_configuration) | Pendiente de prueba | Citada por la auditoría de Muse (solo Facebook/Unified Login). Página no leída por mí: confirmar existencia, catálogo y restricciones comerciales/regionales antes de usarla. | [doc](https://developers.facebook.com/documentation/instagram-platform/content-publishing/audio-api) |
| Programación | No compatible | La API no documenta fecha futura nativa. Programación propia con cron: crear el contenedor, esperar FINISHED y publicar antes de creación + 20 h (margen de seguridad de 4 h sobre la caducidad de 24 h; sin espera mínima). El archivo debe transferirse con el navegador abierto dentro de esa ventana. | [doc](https://developers.facebook.com/docs/instagram-platform/content-publishing) |
| Contenedor multimedia y vencimiento | Compatible | Caduca a las 24 h (EXPIRED). Estados IN_PROGRESS, FINISHED, ERROR, PUBLISHED. Consultar 1 vez/min, máx. 5 min. | [doc](https://developers.facebook.com/docs/instagram-platform/content-publishing) |
| Cuota de publicación | Pendiente de prueba | La guía dice 100 posts/24 h y, en carruseles, 50. Usar 50 hasta consultar content_publishing_limit. Máx. 400 contenedores/24 h. | [doc](https://developers.facebook.com/docs/instagram-platform/content-publishing) |
| Estadísticas | Compatible | views, reach, likes, comments, saved, shares, ig_reels_avg_watch_time (algunas "en desarrollo"). Retraso de hasta 48 h; 2 años. | [doc](https://developers.facebook.com/documentation/instagram-platform/reference/instagram-media/insights) |
| SRT | No compatible | Sin parámetro de subtítulos en la API. El SRT solo se usa para análisis interno (SPEC). | [doc](https://developers.facebook.com/docs/instagram-platform/content-publishing) |
| Ubicación y colaboradores | Condicionado | location_id y collaborators (máx. 3) existen; desactivados por defecto (SPEC). | [doc](https://developers.facebook.com/documentation/instagram-platform/instagram-graph-api/reference/ig-user/media) |

## Instagram — Carrusel (10 imágenes)

| Campo | Estado | Nota | Fuente |
|---|---|---|---|
| Subida de imágenes | No compatible | image_url debe ser pública; no hay subida por bytes documentada para imágenes. Sin ruta Zero Storage: usar Meta Business Suite (manual). | [doc](https://developers.facebook.com/docs/instagram-platform/content-publishing) |
| Orden y tamaño del carrusel | Condicionado | children en orden, hasta 20. Imágenes solo JPEG ≤8 MB, 4:5–1.91:1; el carrusel se recorta según la primera imagen (1:1 por defecto). Prueba pendiente si respeta la relación original. | [doc](https://developers.facebook.com/docs/instagram-platform/content-publishing) |
| alt_text | Compatible | Hasta 1000 caracteres, solo en imágenes (no en reels). | [doc](https://developers.facebook.com/documentation/instagram-platform/instagram-graph-api/reference/ig-user/media) |
| Etiqueta de IA | Compatible | Solo en contenedor padre; en hijos es error. | [doc](https://developers.facebook.com/documentation/instagram-platform/instagram-graph-api/reference/ig-user/media) |
| Estadísticas | Condicionado | La documentación indica que no hay insights para medios dentro de un álbum; el contenedor padre: no declarado. | [doc](https://developers.facebook.com/documentation/instagram-platform/reference/instagram-media/insights) |

## Instagram — General

| Campo | Estado | Nota | Fuente |
|---|---|---|---|
| Meta Business Suite | No compatible | Alternativa manual oficial. Sus funciones no equivalen a las de la API para desarrolladores. | [doc](https://developers.facebook.com/docs/instagram-platform/content-publishing) |

