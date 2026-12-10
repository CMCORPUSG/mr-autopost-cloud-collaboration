# MR AUTOPOST CLOUD — Consolidación final: registro verificable

Fecha: 2026-12-07. Rama: feature/final-consolidation. PR #17 en borrador; **NO-GO producción**.

## Integración realizada
- Base staging 3a485cee5ae2d80f4661d8d446d35e40aee8e48b.
- PR #14, 27 commits, 2da43afeb20cd89436aef870a7d204d846867338.
- PR #16, 10 commits, 8d7bd22dcddbf50e04c34911e4d1090e97a0e2d7.
- Ambos incorporados por fast-forward sin duplicación; ramas de origen intactas.
- Revisados AGENTS.md, Issue #15, contratos/servidor de simulación, motor IA, esquema MySQL y comentarios visuales. Correcciones previas de gráfico (series estable, media de retención) conservadas; revisión exhaustiva de calendario y WCAG pendiente.
- fa5358295e4ae17a08ef5ee6191c01e3df7f716d: endpoint POST /api/v1/demo/editorial-pilot, sesión y CSRF, confirmación, fixture neutral y panel AI Command Center. Rechaza campos privados; sin red externa. Renombra identificadores y muestras privadas de la demo distribuible.
- ac2bdd64929b8e23942f5ade3204d1917f119805: reservas de llamadas/tokens pendientes, cuota Google compartida por defecto, límites finitos, registro de sobreconsumo y bloqueo, validación previa de destinos. En memoria, no transacción SQL.
- b4e9a5ea7b5527e217791ba94416a1f336a2b7a4: corrige error de sintaxis introducido en integración; test de parseo de módulos y ejecución real del piloto desde Chrome.
- 64f2c5686d0edf6f48e0dcbc800ccdf19916180a: BAT de instalación/verificación/inicio/parada de demo LOCAL, empaquetado con allowlist, manifiesto SHA256, filtro de nombres privados, CI de artefacto. No copia datos ni secretos de instalaciones reales.

## Evidencia
- Core: https://github.com/<owner>/mr-autopost-cloud/actions/runs/<run-id> (success).
- Integration MySQL: https://github.com/<owner>/mr-autopost-cloud/actions/runs/<run-id> (success).
- 135 pruebas ejecutadas, 135 aprobadas, 0 fallidas, 0 omitidas en integración. Chrome 13 rutas x 4 anchos, tema y preview local, piloto de backend ejecutado, sin excepciones de runtime ni violaciones CSP observadas.
- Corrección transparente: primer CI de navegador falló por sintaxis del nuevo componente; siguiente por timeout de arranque Chrome. Ambos superados en el run de referencia, no se retiraron pruebas.
- Artefacto candidato: https://github.com/<owner>/mr-autopost-cloud/actions/runs/<run-id>/artifacts/<artifact-id>
- Capturas: https://github.com/<owner>/mr-autopost-cloud/actions/runs/<run-id>/artifacts/<artifact-id>
- ZIP interno MR-AUTOPOST-CLOUD-SIMULATION-2bb40749d8a7.zip, 228201 bytes, SHA256 669b0528b6b78763927f80fb0041465a2b81463d6c091f9594747abaadab4fe3. 2bb40749d8a7 corresponde al checkout de merge de prueba de GitHub, no al nombre de la rama ni un merge realizado en staging. Artefactos temporales hasta 2026-12-10.
- ZIP de simulación, no instalador definitivo; no ejecutado en Windows real. CI usa MySQL 8.0, no acredita MariaDB 10.11 del hosting.

## Matriz de fases
| Fase | Estado | Pendiente |
|---|---|---|
| 01 | Consolidación de historial realizada; auditoría inicial | Auditoría completa, resolver hallazgos no validados |
| 02 | Motor IA integrado en piloto, cuotas en memoria endurecidas | APIs reales, persistencia SQL, conexión completa al flujo de usuario, estimaciones fiables, reconciliación consumo y cache concurrente |
| 03 | Una UI Premium; botón y prueba de navegador | Conectar todas las funciones, datos reales, accesibilidad completa |
| 04 | Bloqueada (segura por defecto) | OAuth, callbacks, permisos, adaptadores reales, aprobaciones y prueba autorizada por red |
| 05 | Flujo piloto determinista con metadatos sintéticos | Cola persistente, transferencias reales, notificaciones, reintentos, integración de UI completa |
| 06 | Sesión demo/CSRF y pruebas; esquema y store existentes | Autenticación real, roles persistentes, recuperación, aislamiento, ledger IA transaccional, threat model, pruebas, páginas legales |
| 07 | Candidato LOCAL de simulación; BAT y checksum | Probar Windows, almacenamiento físico seguro, OAuth local, MariaDB y autorización de el proveedor de hosting para CLOUD |
| 08 | Bajo peso ZIP comprobado; navegador sin errores en CI | Medición real RAM/CPU/I/O/LCP/INP/CLS en equipos/hosting; no confundir peso comprimido con tamaño de carga |
| 09 | 135/135 integración + navegador en commit de referencia | Piloto persistente completo, pruebas reales y Windows/MariaDB, auditoría independiente |
| 10 | ZIP demo, capturas, guía y borrador #17 | Release final no creada; manual productivo, seguridad y pruebas pendientes |

## Límites y seguridad
- El servidor sigue en memoria y solo localhost; no es autenticación de producción. El botón usa un fixture neutral, no procesa guiones reales del usuario. La retención del piloto marca registros, no borra archivos físicos.
- No se conectó ningún proveedor de IA ni plataforma, no se publicaron archivos, no se activaron pagos. Los límites diarios en memoria no son un ledger distribuido ni garantizan que un proveedor externo respete estimaciones.
- Sin publicación real en ninguno de los perfiles. No activar capacidades hasta pruebas/autorización. CLOUD bloqueado por política multimedia no confirmada.
- Mantener ramas main e integration/staging intactas. PR #14 y #16 no se cierran ni se fusionan. El Issue #15 sigue abierto. No release estable.
- Revisar documentación histórica Zero Storage: el Issue #15 y decisión del propietario más reciente permiten copias privadas gestionadas 24/48/72h con restricciones, nunca originales. La demo mantiene Zero Storage por diseño.

## Siguiente orden técnico
Autenticación y persistencia reales → OAuth/capacidades verificadas → adaptadores de IA con presupuesto transaccional → integración de todos los módulos/UI → transferencias privadas y notificaciones → pruebas Windows/MariaDB + auditoría → aprobación del propietario. No declarar fase completada sin evidencia.


## QA final — 2026-12-07 — PR #19

PR #18 incorporado en `feature/final-qa` por fast-forward desde la base del PR #17. Commit de código probado: ced54c253129c1e8021d67a1c4d47fbe5d25d1ba. Ramas principales intactas.

- Correcciones: elegibilidad asíncrona entre cerebro y store SQL, microUSD en migración 002 (candidato aún no desplegado; una base que hubiera aplicado la versión anterior de 002 necesita migración explícita, no recrearla sobre datos reales), claves compuestas para aislamiento de conexiones/calendario, alta sin sobrescritura, revocación por alcance, métricas ingresadas por navegador clasificadas como estimaciones, bloqueo de configuración y credenciales reales en servidor demo.
- CI Core: 143 pruebas, 141 aprobadas, 0 fallidas y 2 condicionadas omitidas. CI integral MySQL 8.0 y MariaDB 10.11: **144/144 aprobadas, 0 fallidas, 0 omitidas en cada motor**, con pruebas SQL reales y 52 verificaciones de rutas Chrome por motor. Ambos jobs concluyeron success. https://github.com/<owner>/mr-autopost-cloud/actions/runs/<run-id>
- ZIP LOCAL de simulación: https://github.com/<owner>/mr-autopost-cloud/actions/runs/<run-id>/artifacts/<artifact-id> (artefacto exterior 242879 bytes). ZIP interno MR-AUTOPOST-CLOUD-SIMULATION-8baf4ff8970a.zip, 245822 bytes, SHA256 a2bada7e32f7e5019ca70eaa2e227a9048b20f41d0e5da0821cfd03c4e2eba6c. El SHA corto de nombre corresponde al merge de prueba de CI, no a fusión de ramas.
- Capturas: https://github.com/<owner>/mr-autopost-cloud/actions/runs/<run-id>/artifacts/<artifact-id>. Artefactos temporales hasta 2026-12-10.
- Decisión: entregar el candidato LOCAL para prueba del propietario ahora. No afirmar producción terminada. Los BAT todavía no han sido ejecutados en Windows por CI; se requiere la prueba real del usuario. La UI ejecuta un piloto neutral, no el ciclo productivo real. El servidor demo rechaza conexión SQL productiva y red IA real. La persistencia SQL se prueba separadamente y no está integrada en un servidor productivo.
- Pendientes de producción: autenticación real y OAuth de redes, registro efectivo y activación autorizada de adaptadores IA en runtime productivo, integración persistente de flujos y UI, conciliación de consumo incierto, transferencia de archivos, notificaciones reales, métricas oficiales, mediciones de rendimiento productivo, validación Windows, autorización el proveedor de hosting para CLOUD. No se utilizaron credenciales privadas, no se realizaron publicaciones, no se llamó a APIs pagadas, no se desplegó y no se fusionaron ramas principales. NO-GO producción.

## QA del propietario — mejoras de uso
- Carga de contenido multitemática: selección de carpeta o archivos individuales MP4, imágenes, guion y SRT; asignación explícita de portada sin alterar originales. Cantidad de videos variable.
- Calendario: muestra la portada local del video o imagen 001 del carrusel cuando se ha preparado un lote. Los ejemplos no tienen imágenes reales y se etiquetan como tales. Referencias de imágenes solo en memoria, sin copia; se liberan las URL de previsualización al navegar y al cerrar. No persistencia multimedia.
- Configuración: preferencias locales de tema, vista inicial y visibilidad de ejemplos. No equivale a configuración de producción.
- Piloto: presenta propuestas deterministas por plataforma, sin inferencia real. No se activaron OAuth, facturación ni publicación.
- Pruebas de navegador ampliadas: selección individual, asociación de portada, preferencias guardadas y propuestas por destino. Resultados pendientes de ejecución CI del commit de estas mejoras.

## QA — asistente de carga y borradores editoriales locales
- Seis pasos separados: videos, portadas, carrusel, video y portada del carrusel, SRT/guiones opcionales, publicaciones. Vista por pieza, reasignación por destino, referencias locales y previsualización de imágenes/video/texto.
- Generación determinista por pieza desde SRT o guion. Sin consultas externas, sin estimaciones de volumen inventadas. Historial real, tendencias y colaboración IA efectiva aún dependen de autorización e integración productiva.

## QA — revisión y recuperación
- Galería local del carrusel con imagen grande, navegación y miniaturas. No copia multimedia.
- Nueva política pura `src/core/publication-recovery.js`: evidencia oficial fresca y cuenta correcta, visibilidad pública, conciliación antes de reintentar, espera ante procesamiento remoto, backoff y Retry-After, límite 24 h desde programación, notificación requerida ante rechazo permanente o vencimiento. Sin reintentos ciegos ni evasión de copyright. Retención excepcional solo autorizada; la política no guarda archivos.
- IMPORTANTE: el supervisor real, adaptadores OAuth/publicación, ejecución persistente de trabajos, almacenamiento excepcional y envío SMTP todavía no están conectados. No confundir una decisión de recuperación con una acción ejecutada. TikTok Direct Post requiere elegibilidad/auditoría; para uso privado la guía oficial excluye herramientas limitadas a cuentas propias/equipo. Usar una vía autorizada o manual.

## QA — reproductores en cada tarjeta
- Paso Videos: tarjetas ordenadas por número con nombre original y reproducción local integrada; sin selector repetitivo de tipo. Se conserva clasificación excepcional de carrusel en opciones avanzadas. Cada pieza también incluye su reproductor en revisión de portadas y vista previa. Un solo video reproduce audio a la vez; sin autoplay y sin copia o subida de archivos. Pruebas de interfaz ampliadas.

## QA — banco de portadas y controles
- Paso Portadas: selector visual dentro de cada tarjeta con miniaturas, ampliación al pasar mouse o enfocar, portada actual y elección/intercambio; sin visor inferior ni inventario repetido. Misma revisión para el video del carrusel.
- Espaciado global de controles, bordes, textos de carga y navegación abreviados, distribución responsive. Pruebas de interfaz ampliadas para verificar el intercambio real de asociaciones locales.

## QA — carrusel por arrastre
- Paso 3: cuadrícula única de diez posiciones; arrastrar e intercambiar, alternativa por dos clics/toques, orden lógico actualizado sin renombrar originales. Sin visor inferior ni lista duplicada. Se reutiliza la inspección de MP4 por referencia File para evitar repetirla al ordenar. Pruebas unitarias y de navegador ampliadas.

## QA — video musical del carrusel
- El MP4 musical del carrusel solo requiere su portada; no se exigen SRT ni guion. Se excluye del paso de subtítulos y de las asignaciones de guion. Si no existe texto, el borrador temático queda pendiente de análisis visual autorizado, sin inventar información.

## QA — carga individual de SRT
- Paso 5: mismas tarjetas de video/portada, carga directa ES/EN, guion opcional plegado, banco de SRT reasignable con intercambio, lectura del texto dentro de la tarjeta. Reconocimiento por número y sufijos español/inglés, sin visor inferior ni inventario duplicado. Excluye el video musical del carrusel.

## QA — publicaciones compactas y controles globales
- Una tarjeta por Reel/carrusel/video musical, checklist de archivos realmente disponibles (guion opcional), selección de red por logo con estado accesible y textos plegados. La selección filtra los destinos admitidos por el simulador; TikTok/YouTube permanecen explícitamente pendientes, no se ejecutan. No se afirma análisis de tendencias real. Botones compactos ajustados al texto, separados, con color según acción y bordes independientes, también en móvil.

## QA — acceso local y centro de IA
- Cerebro visible, sin tarjetas de publicación duplicadas. Diagnóstico plegado; enlaces de autorización API oficiales, no OAuth de suscripciones. Sustitución de proveedor también ante respuesta inválida, dentro de capacidades y presupuesto autorizado.
- Verificación real de cuentas Meta/YouTube de solo lectura, opt-in explícito `node src/integration/simulation-http.js --simulation --local-account-check`, limitado a loopback y origen local, token temporal no persistido. No habilita OAuth productivo ni publicación, no se probaron cuentas reales. TikTok pendiente. No se cambian credenciales existentes.

## QA — acciones especiales por plataforma
- Centro de solicitudes: matriz plegada de excepciones relevantes para destinos seleccionados, sin repetir por Reel y sin registrar errores remotos ficticios. El montaje musical no exige subtítulos. Etiquetas automáticas de Facebook no equivalen a hashtags o declaración IA. Instagram carrusel con Zero Storage: ruta manual; TikTok pendiente, música específica y mezcla por interfaz oficial hasta verificar alternativa. YouTube Shorts SRT y miniatura: prueba pendiente.
- Referencias oficiales: https://developers.facebook.com/docs/graph-api/reference/page/video_reels/ ; https://developers.facebook.com/docs/instagram-platform/content-publishing ; https://developers.google.com/youtube/data/reference/rest/v3/videos ; https://developers.tiktok.com/docs/en/content-posting-api-reference-photo-post ; https://developers.tiktok.com/docs/en/content-sharing-guidelines . Esta matriz no activa OAuth, llamadas IA, publicación ni automatización de clics.

### Ajuste al flujo histórico del propietario (2026-12-07)
- Instagram: portada proporcionada; carrusel sin filtros ni ajustes. YouTube: Shorts con SRT ES/EN, videos largos manuales; Comunidad disponible mediante flujo asistido salvo aprobación del nuevo piloto posts.insert. TikTok: voz clara con música suave autorizada en video, sonido de tendencia en carrusel; auto_add_music solo recomienda música para fotos, no selecciona canción específica. Facebook: etiquetas automáticas separadas de hashtags y declaración IA.
- Referencias actualizadas: https://developers.google.com/youtube/data/revision_history ; https://developers.google.com/youtube/data/reference/rest/v3/posts/insert ; https://developers.tiktok.com/docs/en/content-posting-api-reference-photo-post . No se implementan clics automáticos ni se declara una publicación ejecutada. 

## QA — ejecución oficial de subtítulos YouTube
- `youtube-captions.js` sube SRT ES/EN del Reel seleccionado mediante captions.insert multipart; valida SRT, consentimiento, propiedad del video y canal, evita reemplazar pistas existentes y comprueba estados remotos. No reintenta una respuesta incierta, ni afirma publicación del video. Ruta separada opt-in de localhost con CSRF y origen exacto; modo normal sin acciones externas. StartOfficial habilita verificación de cuentas y esta acción explícita. Pruebas con API simulada; aún no conectadas credenciales reales. Meta/TikTok UI requieren identificación y verificación del control y condiciones oficiales.

## QA — MR Studio visual y carrusel flexible
- Marcos de video con proporción real, sin altura fija ni recorte, profundidad sobria, light/dark, botones de 44 px y token protegido con campo amplio. Selector de portada superpuesto; portada del montaje separada. Preparación de carrusel flexible dentro del lote de 500 archivos; contrato de transferencia v1 conserva 10 imágenes, otros tamaños quedan en acción requerida, sin envío ni división automática. Validación CI pendiente; no implica OAuth completo ni publicación real.

## Auditoría de cierre
Ver `docs/REVIEW-2026-12-07.md`: NO-GO para publicación integral. Correcciones de sesión, validación SRT y pruebas visuales; falta ejecutar CI del SHA exacto y pruebas reales autorizadas.
