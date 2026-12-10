<!-- GENERADO por web/scripts/gen-matrix.mjs desde web/src/capabilities.js. No editar a mano. -->
# Matriz de permisos y autorizaciones

Fuentes oficiales de Meta leídas el 2026-12-01 (Graph API v27.0). Estados: Compatible / Condicionado / No compatible / Pendiente de prueba. Nada aquí se ha probado contra una cuenta real. Revalidar antes de implementar.

| Plataforma | Permiso / requisito | Uso | Nivel de acceso | Fuente |
|---|---|---|---|---|
| Facebook | pages_show_list | Listar Páginas y validar cuenta de destino por ID | Advanced si se opera Páginas ajenas | [doc](https://developers.facebook.com/docs/video-api/guides/reels-publishing) |
| Facebook | pages_manage_posts | Publicar Reels, fotos y programar | App Review | [doc](https://developers.facebook.com/docs/video-api/guides/reels-publishing) |
| Facebook | pages_read_engagement | Estado del video, copyright check, requisito de varias llamadas | App Review | [doc](https://developers.facebook.com/docs/graph-api/reference/page/photos/) |
| Facebook | read_insights + pages_manage_engagement | video_insights de Reels | App Review | [doc](https://developers.facebook.com/docs/graph-api/reference/video/video_insights/) |
| Facebook | Tarea CREATE_CONTENT / ANALYZE en la Página | El usuario debe tener la tarea para publicar / leer métricas | Rol en la Página | [doc](https://developers.facebook.com/docs/video-api/guides/reels-publishing) |
| Instagram | instagram_basic + instagram_content_publish + pages_read_engagement | Publicar (Facebook Login). Con rol de Business Manager: ads_management/ads_read | Advanced o Standard | [doc](https://developers.facebook.com/docs/instagram-platform/content-publishing) |
| Instagram | instagram_business_basic + instagram_business_content_publish | Publicar (Instagram Login, host graph.instagram.com). Subida resumible: no listada en la guía | Advanced o Standard | [doc](https://developers.facebook.com/docs/instagram-platform/content-publishing) |
| Instagram | instagram_manage_insights / instagram_business_manage_insights | Estadísticas de medios y cuenta | Advanced si cuentas ajenas | [doc](https://developers.facebook.com/documentation/instagram-platform/reference/instagram-media/insights) |
| Instagram | Page Publishing Authorization + 2FA en la Página | Sin ello la publicación falla | Requisito de cuenta | [doc](https://developers.facebook.com/documentation/instagram-platform/instagram-graph-api/reference/ig-user/media) |

Pendiente de confirmar con el propietario: tipo de inicio de sesión de Instagram (Facebook Login vs Instagram Login), nivel Advanced/App Review y verificación de empresa.
