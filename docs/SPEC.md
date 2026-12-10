# MR AUTOPOST CLOUD — especificación común v1.1 (propuesta)
Consolidación del plan maestro Word v1.0 y decisiones posteriores. No sustituye la verificación técnica ni implica implementación.
## Alcance
Web en hosting existente si es compatible, sin instalación local. Primer canal Canal Ejemplo, extensible a 10+ canales aislados. FB/IG primero, YouTube Shorts/Comunidad y TikTok después. Documentales largos manuales.
Entradas: 7–8 MP4, portadas asociadas por nombre, 10 imágenes 001–010, MP4 del carrusel, guion completo, SRT ES y EN por video, fuentes/créditos recomendados. Leer sin persistir originales. No modificar originales.
## Zero Storage
No guardar videos, imágenes, audios, guiones ni SRT originales en disco, DB, buckets, logs, backups o cachés persistentes propios, ni siquiera temporalmente. Navegador selecciona archivos; envío directo oficial o streaming acotado en memoria sin persistencia si el hosting lo permite. No exponer tokens permanentes al navegador. Validar proxy/WAF/runtime y límites. Si no se puede garantizar el flujo, modo manual oficial. Los destinos sí conservan sus publicaciones. Revisar retención de proveedores IA antes de enviar contenido. No enviar videos a IA por defecto; usar guion y SRT, y portadas solo bajo condiciones autorizadas.
## Experiencia
Seleccionar canal → cargar carpeta → reconocer y validar → generar plan y consenso → aprobar lote → transferir → confirmar IDs/estado remoto → cerrar navegador cuando sea seguro. Calendario, estadísticas, solicitudes, pausa por cuenta/global, auditoría. No prometer publicación si el archivo aún necesita transferirse. Horario America/Lima. Ajustar frecuencia por métricas, no saturar con todo a la vez.
## Arquitectura propuesta (pendiente de hosting)
React/TypeScript + backend Node LTS, MySQL/MariaDB para metadatos exclusivamente, cola SQL, cron, adaptadores oficiales, HTTPS, OAuth, cifrado de secretos. Comprobar cPanel, Node, cron, egress, límites, política de tráfico y buffering antes de cerrar stack. Subdominio aislado del sistema existente. Si no cumple, proponer infraestructura alternativa de metadatos, no contratar sin autorización.
## Plataformas
- FB Reels/resumen: MP4, portada entregada, título/descripcion/hashtags, SRT ES+EN si compatible, público, remix/audio según preferencias, historias según ajuste existente, playlist si procede, IA cuando corresponda, sin promoción. Verificar campos y programación nativa.
- FB fotos: 10 imágenes ordenadas, descripción/hashtags, público, historias existentes, IA cuando aplique, sin promoción; verificar Page Feed y programación.
- IG Reels/resumen: 9:16 original, portada, audio original, descripción/hashtags, IA, sin recorte/filtros, ubicación ni colaboradores por defecto. SRT para análisis. Contenedor de 24 h: cron solo tras confirmar carga y estado FINISHED; margen inicial 4 h, máximo 20 h desde creación. Meta Business Suite es alternativa manual, no equivale a API.
- IG fotos: 10 imágenes ordenadas, aspecto original compatible, sin filtros, descripción/hashtags, IA y alt text si compatible. Si API exige URLs accesibles y no hay ruta sin persistencia, manual en Suite. No afirmar soporte sin prueba.
- TikTok videos: descripción/hashtags, portada si admitida o fotograma/manual, público y comentarios/reutilización según consentimiento, avisos IA y comerciales cuando correspondan, calidad alta, checks Studio si disponibles. Música autorizada suave opcional (5% orientativo, inteligibilidad manda); si no hay ruta oficial, mantener audio. Direct Post sujeto a auditoría, elegibilidad y consentimiento, sin fecha futura nativa confirmada.
- TikTok fotos: 10 ordenadas, título/desc/hashtags, música recomendada/en tendencia autorizada, IA/comercial según corresponda. Si exige URL accesible, manual. Nunca prometer viralidad.
- YT Shorts: título <=100, descripción/hashtags, etiquetas SEO según límite, español original, traducción EN, playlists, no destinado a niños según la configuración del canal, declaración sintética cuando corresponda, portada y video relacionado si soportados. Dos SRT obligatorios, confirmados antes de liberar público. Carga reanudable y programación publishAt si autorizado.
- YT Comunidad: 10 imágenes, texto, contexto y pregunta pertinente, enlace al documental si publicado; solo API con acceso confirmado y programación verificada, o manual.
## IA y editorial
GPT, Claude, Gemini, Muse como adaptadores opcionales autorizados. Separar herramientas de desarrollo de acceso en producción. No usar cookies/tokens de consumo extraídos ni asumir cuotas de suscripción. Presupuesto adicional cero por defecto, fallback determinista, análisis por lote, propuestas independientes, debate acotado (máximo dos rondas iniciales), rúbrica de exactitud, claridad, relevancia, políticas y costo, selección final estructurada; medir resultados reales por agente/tarea con muestras suficientes. No inventar hechos, citar fuentes cuando se disponga, separar alegaciones de hechos, respetar víctimas; revisión humana ante incertidumbre o contenido sensible. Solicitar intervención solo si imprescindible.
## Seguridad y estados
Identidad y autorización de cuenta por ID, aislamiento de canal, secretos cifrados y redactados, permisos mínimos, consentimiento y modo simulación predeterminado. Idempotencia por canal/destino/archivo, bloqueos por trabajo, reconciliación previa a reintentos, respetar cuotas y restricciones, pausas y revisión manual. Estados distinguibles: preparado, pendiente transferencia, transferido, programado remoto, publicación pendiente, publicado confirmado, requiere acción, bloqueado, error. Nunca afirmar que un borrador equivale a programado. No garantizar cero sanciones.
## Colaboración
GPT en este chat es coordinador/integrador y puede escribir GitHub; Codex opcional para ejecución de pruebas y desarrollo aislado. Claude UI/Meta, Muse auditoría independiente, Gemini IA/métricas/YT al incorporarse. Primero aprobar fundación común (contratos, stack validado o provisional, modelos, simulador, CI), luego ramas independientes. No editar main ni desplegar sin autorización. PR con SHA base, pruebas reales, riesgos, fuentes, bloqueos; no afirmar pruebas no ejecutadas. No almacenar secretos ni expedientes en GitHub.
## Criterios de aceptación
Simulación sin publicar ni gastar; aislamiento 10 canales, ausencia de multimedia persistente, autorización/cuenta correcta, reintentos sin duplicados, expiración IG, SRT ES/EN, bloqueo ante incumplimiento, estados remotos verificados, pausa y revocación, fallback manual, presupuesto IA y fallos, revisión editorial, auditoría final GO/NO-GO. Pruebas de producción únicamente con permiso del propietario. Ningún P0/P1 abierto en módulos habilitados.
## Referencias oficiales a revalidar durante implementación
- https://developers.facebook.com/docs/graph-api/reference/page/video_reels
- https://developers.facebook.com/docs/graph-api/reference/page/feed/
- https://developers.facebook.com/documentation/instagram-platform/content-publishing
- https://developers.tiktok.com/docs/en/content-sharing-guidelines
- https://developers.tiktok.com/docs/en/content-posting-api-reference-direct-post
- https://developers.tiktok.com/docs/en/content-posting-api-reference-photo-post
- https://developers.google.com/youtube/data/reference/rest/v3/videos/insert
- https://developers.google.com/youtube/data/reference/rest/v3/captions/insert
- https://developers.google.com/youtube/data/reference/rest/v3/posts/insert
- https://developers.openai.com/siwc/token-sharing-open-source
- https://code.claude.com/docs/en/legal-and-compliance
- https://antigravity.google/docs/faq
## Pendientes
Hosting sin inspección, permisos reales y matriz de campos por versión sin probar, acceso de escritura Claude/Muse sin confirmar, Muse API de producción sin identificar, SIWC remoto sujeto a elegibilidad, Gemini pendiente. Esta especificación es una propuesta para revisión, no una aprobación de lanzamiento.
