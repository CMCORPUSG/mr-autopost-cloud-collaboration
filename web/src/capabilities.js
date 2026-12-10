// Fuente única de la matriz de capacidades Meta (FB/IG). docs/meta/*.md se genera con scripts/gen-matrix.mjs.
// Estados: compatible | condicionado | no_compatible | pendiente
// Fuentes leídas el 2026-12-01 (Graph API v27.0). Revalidar antes de implementar (SPEC "Referencias").
export const ESTADOS = {
  compatible: 'Compatible',
  condicionado: 'Condicionado',
  no_compatible: 'No compatible',
  pendiente: 'Pendiente de prueba',
};

const R = 'https://developers.facebook.com/docs/video-api/guides/reels-publishing';
const RR = 'https://developers.facebook.com/docs/graph-api/reference/page/video_reels';
const PF = 'https://developers.facebook.com/docs/graph-api/reference/page/feed/';
const PP = 'https://developers.facebook.com/docs/graph-api/reference/page/photos/';
const CAP = 'https://developers.facebook.com/docs/graph-api/reference/video/captions';
const VI = 'https://developers.facebook.com/docs/graph-api/reference/video/video_insights/';
const IGP = 'https://developers.facebook.com/docs/instagram-platform/content-publishing';
const IGM = 'https://developers.facebook.com/documentation/instagram-platform/instagram-graph-api/reference/ig-user/media';
const IGI = 'https://developers.facebook.com/documentation/instagram-platform/reference/instagram-media/insights';

export const CAPABILITIES = [
  // ---------- Facebook Reels ----------
  { id: 'fb-reel-upload-local', plataforma: 'Facebook', formato: 'Reel', campo: 'Subida de bytes locales (rupload, offset/file_size)', estado: 'condicionado', nota: 'POST rupload.facebook.com/video-upload/{id} con cabecera Authorization: OAuth. El token no puede ir al navegador (SPEC); requiere relevo en memoria por trozos. CORS directo desde navegador no documentado.', fuente: R },
  { id: 'fb-reel-upload-url', plataforma: 'Facebook', formato: 'Reel', campo: 'Subida por file_url', estado: 'no_compatible', nota: 'Exige URL pública http/https sin autenticación: obligaría a alojar el archivo (viola Zero Storage).', fuente: R },
  { id: 'fb-reel-title', plataforma: 'Facebook', formato: 'Reel', campo: 'title', estado: 'compatible', nota: 'Parámetro de la fase finish.', fuente: RR },
  { id: 'fb-reel-desc', plataforma: 'Facebook', formato: 'Reel', campo: 'description (con hashtags)', estado: 'compatible', nota: 'No existe campo de hashtags aparte: van dentro de description.', fuente: R },
  { id: 'fb-reel-cover', plataforma: 'Facebook', formato: 'Reel', campo: 'Portada personalizada', estado: 'pendiente', nota: 'La guía remite a /video/thumbnails (referencia no leída). Probar antes de prometer.', fuente: R },
  { id: 'fb-reel-srt', plataforma: 'Facebook', formato: 'Reel', campo: 'SRT español e inglés', estado: 'pendiente', nota: 'POST /{video_id}/captions, archivo filename.locale.srt, máx. 200K. Compatibilidad con Reels no declarada; locales válidos no listados. Si falla: manual.', fuente: CAP },
  { id: 'fb-reel-public', plataforma: 'Facebook', formato: 'Reel', campo: 'Audiencia pública', estado: 'condicionado', nota: 'La guía indica alcance público implícito en Páginas; el parámetro privacy no figura en la tabla. Verificar en prueba.', fuente: R },
  { id: 'fb-reel-ai', plataforma: 'Facebook', formato: 'Reel', campo: 'Etiqueta de IA (is_ai_generated)', estado: 'compatible', nota: 'Booleano, por defecto false; es autodeclaración del desarrollador.', fuente: RR },
  { id: 'fb-reel-remix', plataforma: 'Facebook', formato: 'Reel', campo: 'Configuración de remix / audio', estado: 'pendiente', nota: 'No documentado en guía ni referencia. Mantener ajuste existente de la Página.', fuente: R },
  { id: 'fb-reel-story', plataforma: 'Facebook', formato: 'Reel', campo: 'Compartir en historias', estado: 'pendiente', nota: 'Sin parámetro documentado; solo consta límite de 60 s para reels publicados como historia.', fuente: R },
  { id: 'fb-reel-playlist', plataforma: 'Facebook', formato: 'Reel', campo: 'Listas de reproducción', estado: 'pendiente', nota: 'No documentado para Reels. Paso manual si se requiere.', fuente: R },
  { id: 'fb-reel-schedule', plataforma: 'Facebook', formato: 'Reel', campo: 'Programación', estado: 'condicionado', nota: 'video_state=SCHEDULED + scheduled_publish_time (Unix): más de 10 min y dentro de 29 días. Estado "programado remoto" solo tras leer publish_status=scheduled.', fuente: R },
  { id: 'fb-reel-specs', plataforma: 'Facebook', formato: 'Reel', campo: 'Requisitos de video', estado: 'condicionado', nota: '9:16, 3–90 s, mín. 540x960 (rec. 1080x1920), 24–60 fps, H.264/H.265, AAC. Un video fuera de rango se bloquea, no se recorta.', fuente: R },
  { id: 'fb-reel-limit', plataforma: 'Facebook', formato: 'Reel', campo: 'Cuota', estado: 'compatible', nota: '30 publicaciones por API en 24 h móviles; Meta recomienda contarlas también al programar.', fuente: R },
  { id: 'fb-reel-stats', plataforma: 'Facebook', formato: 'Reel', campo: 'Estadísticas', estado: 'compatible', nota: 'GET /{video-id}/video_insights: blue_reels_play_count, fb_reels_total_plays, post_impressions_unique, post_video_avg_time_watched, etc. (lifetime). Datos de 2 años.', fuente: VI },
  // ---------- Facebook fotos ----------
  { id: 'fb-photos-10', plataforma: 'Facebook', formato: 'Fotos (10)', campo: 'Publicación de 10 imágenes ordenadas', estado: 'condicionado', nota: 'Cada foto: POST /{page}/photos (multipart, published=false) y luego POST /{page}/feed con attached_media[i]={media_fbid} en orden. Subida de bytes soportada; fotos sin publicar caducan en ~24 h.', fuente: PP },
  { id: 'fb-photos-size', plataforma: 'Facebook', formato: 'Fotos (10)', campo: 'Formato y tamaño de imagen', estado: 'condicionado', nota: 'jpeg/bmp/png/gif/tiff; la página indica hasta 4 MB. Imágenes mayores: bloqueo con aviso, sin recomprimir.', fuente: PP },
  { id: 'fb-photos-text', plataforma: 'Facebook', formato: 'Fotos (10)', campo: 'message con hashtags', estado: 'compatible', nota: 'Campo message del feed; hashtags dentro del texto.', fuente: PF },
  { id: 'fb-photos-alt', plataforma: 'Facebook', formato: 'Fotos (10)', campo: 'Texto alternativo (alt_text_custom)', estado: 'compatible', nota: 'Parámetro de /photos.', fuente: PP },
  { id: 'fb-photos-schedule', plataforma: 'Facebook', formato: 'Fotos (10)', campo: 'Programación', estado: 'condicionado', nota: 'published=false + scheduled_publish_time + unpublished_content_type=SCHEDULED; ventana 10 min–75 días (feed). Fotos con temporary=true. Probar.', fuente: PF },
  { id: 'fb-photos-ai', plataforma: 'Facebook', formato: 'Fotos (10)', campo: 'Etiqueta de IA', estado: 'pendiente', nota: 'Campo no documentado en feed/photos. Declarar manualmente si aplica.', fuente: PF },
  { id: 'fb-photos-public', plataforma: 'Facebook', formato: 'Fotos (10)', campo: 'Audiencia pública', estado: 'condicionado', nota: 'privacy solo figura como campo de lectura en feed; en /photos existe privacy. Verificar.', fuente: PF },
  { id: 'fb-photos-story', plataforma: 'Facebook', formato: 'Fotos (10)', campo: 'Compartir en historias', estado: 'pendiente', nota: 'Sin parámetro documentado.', fuente: PF },
  { id: 'fb-carousel-reel', plataforma: 'Facebook', formato: 'Reel del carrusel', campo: 'MP4 del carrusel como Reel', estado: 'condicionado', nota: 'Mismo flujo que Reel; sujeto a requisitos de video (9:16, ≤90 s).', fuente: R },
  { id: 'fb-stats-page', plataforma: 'Facebook', formato: 'Fotos (10)', campo: 'Estadísticas de Página', estado: 'pendiente', nota: 'La referencia de page/insights no devolvió contenido legible; lista de métricas por leer.', fuente: 'https://developers.facebook.com/docs/graph-api/reference/page/insights/' },
  // ---------- Instagram Reels ----------
  { id: 'ig-reel-upload-local', plataforma: 'Instagram', formato: 'Reel', campo: 'Subida resumible (upload_type=resumable)', estado: 'condicionado', nota: 'POST /{ig}/media (REELS, resumable) → bytes a rupload.facebook.com/ig-api-upload/{container}. Mismas restricciones de token que FB. La guía acota upload_type a apps con Facebook Login for Business.', fuente: IGP },
  { id: 'ig-reel-upload-url', plataforma: 'Instagram', formato: 'Reel', campo: 'video_url pública', estado: 'no_compatible', nota: 'Meta descarga por cURL desde un servidor público: requiere alojar el archivo.', fuente: IGP },
  { id: 'ig-reel-916', plataforma: 'Instagram', formato: 'Reel', campo: 'Relación de aspecto 9:16 original', estado: 'compatible', nota: 'Se acepta de 0.01:1 a 10:1 (9:16 recomendado), MP4/MOV, ≤300 MB, 3 s–15 min, H.264/HEVC, AAC. No se recorta.', fuente: IGM },
  { id: 'ig-reel-cover', plataforma: 'Instagram', formato: 'Reel', campo: 'Portada personalizada (cover_url)', estado: 'no_compatible', nota: 'cover_url debe ser JPEG público (≤8 MB): requiere alojamiento. Alternativas: thumb_offset (fotograma, ms) o portada manual en Meta Business Suite.', fuente: IGM },
  { id: 'ig-reel-thumb', plataforma: 'Instagram', formato: 'Reel', campo: 'Fotograma de portada (thumb_offset)', estado: 'compatible', nota: 'Milisegundos; por defecto 0. Sustituto compatible con Zero Storage.', fuente: IGM },
  { id: 'ig-reel-audio', plataforma: 'Instagram', formato: 'Reel', campo: 'Audio original', estado: 'compatible', nota: 'Se conserva el audio del archivo; audio_name solo permite renombrar una vez. Música solo con audio original.', fuente: IGM },
  { id: 'ig-reel-caption', plataforma: 'Instagram', formato: 'Reel', campo: 'caption y hashtags', estado: 'compatible', nota: 'Máx. 2200 caracteres, 30 hashtags, 20 menciones.', fuente: IGM },
  { id: 'ig-reel-ai', plataforma: 'Instagram', formato: 'Reel', campo: 'Etiqueta de IA (is_ai_generated)', estado: 'compatible', nota: 'Autodeclaración. En carruseles solo en el contenedor padre.', fuente: IGM },
  { id: 'ig-reel-audio-api', plataforma: 'Instagram', formato: 'Reel', campo: 'Audio autorizado / tendencia (Audio API, audio_configuration)', estado: 'pendiente', nota: 'Citada por la auditoría de Muse (solo Facebook/Unified Login). Página no leída por mí: confirmar existencia, catálogo y restricciones comerciales/regionales antes de usarla.', fuente: 'https://developers.facebook.com/documentation/instagram-platform/content-publishing/audio-api' },
  { id: 'ig-reel-schedule', plataforma: 'Instagram', formato: 'Reel', campo: 'Programación', estado: 'no_compatible', nota: 'La API no documenta fecha futura nativa. Programación propia con cron: crear el contenedor, esperar FINISHED y publicar antes de creación + 20 h (margen de seguridad de 4 h sobre la caducidad de 24 h; sin espera mínima). El archivo debe transferirse con el navegador abierto dentro de esa ventana.', fuente: IGP },
  { id: 'ig-reel-container', plataforma: 'Instagram', formato: 'Reel', campo: 'Contenedor multimedia y vencimiento', estado: 'compatible', nota: 'Caduca a las 24 h (EXPIRED). Estados IN_PROGRESS, FINISHED, ERROR, PUBLISHED. Consultar 1 vez/min, máx. 5 min.', fuente: IGP },
  { id: 'ig-reel-limit', plataforma: 'Instagram', formato: 'Reel', campo: 'Cuota de publicación', estado: 'pendiente', nota: 'La guía dice 100 posts/24 h y, en carruseles, 50. Usar 50 hasta consultar content_publishing_limit. Máx. 400 contenedores/24 h.', fuente: IGP },
  { id: 'ig-reel-stats', plataforma: 'Instagram', formato: 'Reel', campo: 'Estadísticas', estado: 'compatible', nota: 'views, reach, likes, comments, saved, shares, ig_reels_avg_watch_time (algunas "en desarrollo"). Retraso de hasta 48 h; 2 años.', fuente: IGI },
  { id: 'ig-reel-srt', plataforma: 'Instagram', formato: 'Reel', campo: 'SRT', estado: 'no_compatible', nota: 'Sin parámetro de subtítulos en la API. El SRT solo se usa para análisis interno (SPEC).', fuente: IGP },
  { id: 'ig-reel-extras', plataforma: 'Instagram', formato: 'Reel', campo: 'Ubicación y colaboradores', estado: 'condicionado', nota: 'location_id y collaborators (máx. 3) existen; desactivados por defecto (SPEC).', fuente: IGM },
  // ---------- Instagram carrusel ----------
  { id: 'ig-car-upload', plataforma: 'Instagram', formato: 'Carrusel (10 imágenes)', campo: 'Subida de imágenes', estado: 'no_compatible', nota: 'image_url debe ser pública; no hay subida por bytes documentada para imágenes. Sin ruta Zero Storage: usar Meta Business Suite (manual).', fuente: IGP },
  { id: 'ig-car-order', plataforma: 'Instagram', formato: 'Carrusel (10 imágenes)', campo: 'Orden y tamaño del carrusel', estado: 'condicionado', nota: 'children en orden, hasta 20. Imágenes solo JPEG ≤8 MB, 4:5–1.91:1; el carrusel se recorta según la primera imagen (1:1 por defecto). Prueba pendiente si respeta la relación original.', fuente: IGP },
  { id: 'ig-car-alt', plataforma: 'Instagram', formato: 'Carrusel (10 imágenes)', campo: 'alt_text', estado: 'compatible', nota: 'Hasta 1000 caracteres, solo en imágenes (no en reels).', fuente: IGM },
  { id: 'ig-car-ai', plataforma: 'Instagram', formato: 'Carrusel (10 imágenes)', campo: 'Etiqueta de IA', estado: 'compatible', nota: 'Solo en contenedor padre; en hijos es error.', fuente: IGM },
  { id: 'ig-car-stats', plataforma: 'Instagram', formato: 'Carrusel (10 imágenes)', campo: 'Estadísticas', estado: 'condicionado', nota: 'La documentación indica que no hay insights para medios dentro de un álbum; el contenedor padre: no declarado.', fuente: IGI },
  { id: 'ig-suite', plataforma: 'Instagram', formato: 'General', campo: 'Meta Business Suite', estado: 'no_compatible', nota: 'Alternativa manual oficial. Sus funciones no equivalen a las de la API para desarrolladores.', fuente: IGP },
];

// Permisos y autorizaciones (matriz 2). 'login' = tipo de inicio de sesión en Instagram.
export const PERMISSIONS = [
  { plataforma: 'Facebook', permiso: 'pages_show_list', uso: 'Listar Páginas y validar cuenta de destino por ID', nivel: 'Advanced si se opera Páginas ajenas', fuente: R },
  { plataforma: 'Facebook', permiso: 'pages_manage_posts', uso: 'Publicar Reels, fotos y programar', nivel: 'App Review', fuente: R },
  { plataforma: 'Facebook', permiso: 'pages_read_engagement', uso: 'Estado del video, copyright check, requisito de varias llamadas', nivel: 'App Review', fuente: PP },
  { plataforma: 'Facebook', permiso: 'read_insights + pages_manage_engagement', uso: 'video_insights de Reels', nivel: 'App Review', fuente: VI },
  { plataforma: 'Facebook', permiso: 'Tarea CREATE_CONTENT / ANALYZE en la Página', uso: 'El usuario debe tener la tarea para publicar / leer métricas', nivel: 'Rol en la Página', fuente: R },
  { plataforma: 'Instagram', permiso: 'instagram_basic + instagram_content_publish + pages_read_engagement', uso: 'Publicar (Facebook Login). Con rol de Business Manager: ads_management/ads_read', nivel: 'Advanced o Standard', fuente: IGP },
  { plataforma: 'Instagram', permiso: 'instagram_business_basic + instagram_business_content_publish', uso: 'Publicar (Instagram Login, host graph.instagram.com). Subida resumible: no listada en la guía', nivel: 'Advanced o Standard', fuente: IGP },
  { plataforma: 'Instagram', permiso: 'instagram_manage_insights / instagram_business_manage_insights', uso: 'Estadísticas de medios y cuenta', nivel: 'Advanced si cuentas ajenas', fuente: IGI },
  { plataforma: 'Instagram', permiso: 'Page Publishing Authorization + 2FA en la Página', uso: 'Sin ello la publicación falla', nivel: 'Requisito de cuenta', fuente: IGM },
];
