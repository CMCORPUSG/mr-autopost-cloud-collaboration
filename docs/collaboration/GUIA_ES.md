# MR. AUTOPOST CLOUD
## Guía integral de colaboración y especificación funcional
Versión 1.0 · Español · Requisitos objetivo y pruebas pendientes

[Español](GUIA_ES.md) · [English](GUIDE_EN.md) · [Tiếng Việt](HUONG_DAN_VI.md)

## 01. Una petición personal de ayuda
Hola, amigo. Muchas gracias por dedicar tiempo a revisar este proyecto y por mostrarme tu sistema de bots. He invertido muchas horas en construir, probar y corregir MR. AUTOPOST CLOUD. Me entusiasma terminarlo, pero también me he sentido frustrado al no poder automatizar todas las tareas que realizo diariamente. Te pido humildemente tu ayuda y agradezco cualquier orientación, por pequeña que sea. No espero que tengas que resolverlo todo de una vez.

Quisiera que revisaras el código completo y que, a partir de tu experiencia, me ayudaras a integrar bots de publicación fiables. No busco copiar tu aplicación ni que tengas que reconstruir la mía. Estoy abierto a tus sugerencias y a aprender de tu experiencia. El resultado que deseo es un administrador inteligente de redes sociales que aprenda de sus resultados y ejecute las publicaciones con la menor intervención manual posible.

## 02. Objetivo y división de responsabilidades
**Flujo de referencia:** Conectar cuentas → cargar originales → reconocer → investigar → preparar con IA → planificar → aprobar → ejecutar → verificar → medir → aprender → repetir.

- El usuario aporta videos MP4, portadas, imágenes, ideas, guiones opcionales y subtítulos SRT. No debe redactar manualmente los metadatos ni asignar una hora a cada pieza.
- El cerebro inteligente investiga, analiza y genera títulos, descripciones, hashtags, etiquetas SEO, sugerencias de listas, música apropiada y estrategia. No se limita a pedir un texto genérico a GPT.
- El Cronograma convierte la estrategia en fechas y horas concretas por pieza y plataforma. El usuario elige el día y aprueba el lote.
- Los bots ejecutan las tareas operativas: cargar archivos, rellenar los campos preparados, activar opciones pertinentes, programar y comprobar resultados. No deben repetir la investigación editorial ni inventar decisiones.
- El sistema recoge métricas reales tras publicar y mejora los lotes futuros. No altera publicaciones ya aprobadas sin autorización.

Un lote habitual contiene 7–8 Shorts/Reels, un carrusel de 10 imágenes y un MP4 del carrusel ya preparado: 9–10 piezas, hasta 36–40 destinos si todos son compatibles. Debe admitir otros volúmenes, por ejemplo 10 Reels. El video largo fuente no se publica automáticamente. El aplicativo no necesita fabricar el montaje del carrusel.

## 03. Instalación limpia, idiomas y cuentas
Requisitos: Windows, Git, Node.js 22 o superior y PowerShell. Clonar el repositorio privado de colaboración con una cuenta GitHub autorizada. No usar ninguna carpeta, token o licencia del propietario anterior. Mantener el marcador `.mr-collaborator-isolated`.

```powershell
npm ci --ignore-scripts --include=dev
npm test
npm test --prefix web
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/windows/04_iniciar.ps1 -HybridPublish
```

Abrir http://127.0.0.1:4173/. Seleccionar ES, EN o VI en la cabecera. Para detener: `powershell -NoProfile -ExecutionPolicy Bypass -File scripts/windows/06_detener.ps1`. Para actualizar, conservar los cambios en una rama y usar `git pull --ff-only` sobre una rama limpia; ejecutar `npm ci` si cambia el lockfile. Revisar primero los cambios recibidos.

En modo oficial local, esperar cero marcas y cuentas desconectadas; el modo de simulación puede mostrar datos ficticios claramente señalizados, sin publicar. Los idiomas controlan toda la interfaz y las nuevas propuestas editoriales; los trabajos activos mantienen su idioma y las publicaciones anteriores no cambian. Nombres oficiales, IDs, archivos SRT y zona horaria se conservan. Algunos mensajes internos todavía pueden aparecer en español: reportarlos.

Crear una marca o proyecto por objetivo temático y agrupar sus cuentas autorizadas de YouTube, Facebook, Instagram y TikTok. Se pueden crear varios proyectos. Cada uno conserva sus estadísticas, memoria, preferencias, cronograma y destinos independientes. No mezclar audiencias ni credenciales. La vista general conserva el logo MR. AUTOPOST CLOUD; la identidad de un canal aparece al seleccionarlo.

## 04. Conexión de las cuatro redes y las IA
Los pasos describen el flujo deseado; los nombres de controles y capacidades pueden variar según la cuenta o versión. No se certifica que el inicio de sesión real de un usuario nuevo ya esté validado.

**YouTube:** 1) Abrir studio.youtube.com con una cuenta de prueba propia. 2) Confirmar el canal correcto. 3) En Redes sociales de MR, seleccionar YouTube y utilizar OAuth oficial; configurar un cliente propio si se requiere. 4) Revisar el consentimiento y permisos de lectura, estadísticas, subida y subtítulos que correspondan. 5) Verificar el canal, vigencia y capacidad de publicación por separado. No confundir conexión con permiso de publicar. Las restricciones de auditoría del proyecto deben respetarse.

**Facebook:** 1) Iniciar sesión en facebook.com con un administrador de página autorizado. 2) Seleccionar la página de prueba. 3) Si hace falta configuración de aplicación, usar developers.facebook.com/apps/ y una aplicación propia; verificar modo y permisos como pages_show_list, pages_read_engagement y pages_manage_posts según operación. 4) Registrar/autorizar la conexión oficial en MR. 5) Verificar identidad de página, permisos y renovación del token. No solicitar reconexión si el acceso sigue vigente.

**Instagram y TikTok:** el flujo de referencia utiliza Zernio para estas dos redes. 1) Iniciar sesión en zernio.com con una cuenta propia. 2) En Connections, autorizar Instagram y TikTok de prueba y comprobar que son las cuentas correctas. 3) Crear una API key propia con los permisos necesarios. 4) Comprobar en Settings → Data & privacy la retención cero, si está disponible, y en Billing las condiciones/costos. 5) Registrar la clave en la tarjeta Zernio de MR; autorizar explícitamente cualquier transferencia/retención temporal externa necesaria. 6) Verificar cuentas y capacidades de cada formato. No asumir que Free o la retención cero están garantizados; no activar gastos. Si se adopta otro conector oficial, documentar la migración.

**Gemini, Muse AI, GPT y Claude:** abrir Inteligencias artificiales, elegir cada proveedor y configurar API o inicio de sesión por mecanismo autorizado, cuando exista. El nuevo usuario debe autorizar sus cuentas; no reutilizar sesiones globales automáticamente. Verificar el estado real, capacidades, modelo y cuota. Un plan de chat no implica acceso API ni uso ilimitado. Muse MCP/Cloudflare, si se necesita, se configura con credenciales propias, autorización explícita y funcionamiento bajo demanda. No se requiere tener cuatro planes.

## 05. Cerebro inteligente resiliente y memoria
El flujo preferente es YouTube Research → Gemini → Muse AI → GPT → Claude. Gemini es coordinador preferente, no obligatorio. Muse aporta creatividad y ganchos; GPT optimiza SEO y textos; Claude revisa coherencia y calidad. Con 4, 3, 2 o 1 IA disponible, reasignar funciones únicamente a agentes capaces y conservar resultados válidos. Con cero IA, pausar análisis nuevo; las publicaciones ya aprobadas pueden continuar si no requieren nueva decisión. Registrar qué agente actuó, no confundir disponible con ejecutado. No inventar investigación ni simular resultados reales.

El reconocimiento prioriza guion suficiente, SRT original, SRT traducido, audio y finalmente fotogramas/video solo cuando haga falta. Validar asociación por pieza, idioma y formato. No procesar cuatro veces el mismo video. Investigar una vez, compartir contexto mínimo y reutilizar por proyecto, idioma y vigencia. No almacenar multimedia persistentemente fuera de los originales del usuario; cualquier almacenamiento temporal externo requiere consentimiento y política explícita.

**Análisis interno:** el botón Analizar/Estudiar debe funcionar incluso sin nuevos videos. Consultar por red visualizaciones, retención, abandono, interacciones, comentarios, compartidos, seguidores, CTR o impresiones cuando existan, actividad por hora, geografía, duración, frecuencia, tema, títulos, portadas, descripciones, hashtags y SEO. Distinguir cero real de dato no disponible y datos recientes de históricos. Detectar qué falla y por qué podría fallar.

**Análisis externo:** utilizar YouTube Research, tendencias de Google, estadísticas disponibles y fuentes públicas/autorizadas para estudiar competidores, nichos similares o adyacentes y outliers. Comparar el rendimiento excepcional con la mediana del propio canal, antigüedad y formato; no comparar vistas brutas sin contexto. Identificar patrones adaptables, no copiar material ajeno ni inventar métricas privadas.

**Aprendizaje:** guardar por proyecto y red una observación con fecha, fuente, métricas, estrategia usada, hipótesis, evidencia, confianza y resultado. Comparar ventanas de 24 h, 72 h y 7 días, y periodos más largos cuando haya datos. Evaluar por formato, hora y tamaño de muestra; distinguir correlación de causalidad. Probar ajustes razonables de título, descripción, hashtags y horario en futuros lotes, medir y conservar los que funcionen. Las recomendaciones sobre portadas, montaje y narración se presentan al creador; no modificar sus originales. El aprendizaje es memoria y evaluación persistentes, no reentrenamiento de los proveedores. Permitir revisar y revertir estrategias.

## 06. Flujo diario de carga y Cronograma
1. Elegir el proyecto y sus destinos; cargar MP4, portadas, SRT ES/EN, guiones opcionales y diez imágenes en orden. Asociar automáticamente por nombre y huella; mostrar check individual, avisos y archivos faltantes. Previsualizar cada tarjeta, sin exigir reducir el zoom. Permitir reordenar el carrusel.
2. Reconocer y validar compatibilidad por red. Excluir solo las piezas incompatibles con motivo; no bloquear las demás. No exigir SRT a carruseles de fotos.
3. Generar automáticamente propuestas por destino: título donde exista, descripción con hashtags, etiquetas SEO independientes donde proceda, playlist real, declaraciones y sugerencias musicales. Mostrar evidencia y estado. No publicar todavía.
4. Dirigir automáticamente al Cronograma. Seleccionar Hoy, Mañana (predeterminado) o fecha personalizada. La zona horaria es configurable e independiente del idioma. El usuario no asigna horas individuales en modo normal.
5. Investigar horarios con actividad de audiencia, métricas históricas, día de semana, geografía, rendimiento por tema/formato, publicaciones existentes, frecuencia, tendencias de Google/YouTube y límites de cada plataforma. Google Trends no demuestra por sí solo la mejor hora de publicación. Si faltan datos, usar horarios provisionales explícitos, excluir horas pasadas y evitar saturación.
6. Mostrar cada pieza, destino, fecha/hora local, modo de ejecución, requisitos y conflictos. Aprobar el lote una sola vez; permitir excluir una pieza o red. Conservar el orden narrativo cuando las partes sean secuenciales.
7. Preferir enviar todo de una tanda a la programación nativa de las plataformas, cuando sea posible. Si no existe programación remota autorizada, ejecutar a la hora exacta mediante cola local; advertir que PC, sesión y originales deben permanecer disponibles. No prometer que el equipo puede apagarse hasta confirmar programación remota y pasos asistidos completos.
8. Verificar ID, estado, hora y metadatos remotos. No duplicar videos ni convertir un borrador en éxito. El cerebro recoge después las métricas para mejorar la próxima tanda.

## 07. Facebook e Instagram: patrón operativo de los bots
**Facebook – Video/Reel:** 1) Seleccionar página correcta. 2) Crear Reel/video y cargar MP4 original. 3) Introducir título donde exista, descripción y hashtags; asociar portada. 4) En las opciones pertinentes activar etiquetas automáticas si el control existe y corresponde; identificar si es etiqueta de IA u otra opción, no confundir con SEO ni subtítulos automáticos. 5) En Editar → Subtítulos → Subir SubRip, cargar Español-LA e Inglés-US y comprobar pistas. 6) Revisar derechos de autor; siguiente. 7) Usar audiencia pública, historia pública, remix y audio original conforme a preferencias confirmadas; promoción pagada desactivada cuando sea cierto; declarar IA según contenido. 8) Añadir música autorizada y suave cuando corresponda, manteniendo narración y original; no recortar. 9) Programar o enviar y verificar.

**Facebook – Carrusel fotográfico:** crear una sola publicación multifoto orgánica, cargar 10 originales en orden, añadir descripción/hashtags, audiencia pública y etiqueta de IA si corresponde. Publicar o programar. No crear diez posts separados ni un anuncio. **Video del carrusel:** usar el MP4 ya entregado y el flujo de video; evitar música duplicada.

**Instagram – Reel:** 1) Crear publicación → seleccionar MP4 del equipo. 2) Recorte Original; conservar proporción y duración. 3) Editar → Foto de portada → seleccionar archivo entregado si es compatible. 4) Mantener sonido original, sin añadir música en el flujo habitual. 5) Agregar descripción y hashtags; título si la interfaz dispone de campo. 6) Activar la opción de etiquetado pertinente/IA según contenido y disponibilidad; omitir ubicación, colaboradores y etiquetas de personas por defecto. No alterar accesibilidad ni ajustes avanzados sin autorización. 7) Compartir o programar y verificar.

**Instagram – Carrusel:** crear publicación, seleccionar diez imágenes en orden, elegir Original, omitir filtros y ajustes, introducir descripción/hashtags y publicar/programar. El MP4 del carrusel sigue flujo Reel. Los SRT pueden aportar contexto editorial, pero no se exigen como pistas independientes de Instagram. Comprobar portada, relación de aspecto y necesidad de conversiones sin alterar originales.

## 08. TikTok y YouTube: patrón operativo de los bots
**TikTok – Video:** seleccionar cuenta correcta → TikTok Studio/Cargar → Videos → MP4. Introducir descripción/título aplicable y hashtags; portada entregada si es compatible. Seleccionar música autorizada suave y preservar la voz; alta calidad y visibilidad pública cuando estén permitidas. Verificar copyright, declaraciones de IA/comerciales e interacciones. No recortar ni añadir texto por defecto. Programar y verificar.

**TikTok – Fotos:** Cargar → Fotos → diez originales consecutivos; título, descripción y hashtags. Seleccionar sonido autorizado y adecuado, en tendencia si procede. Visibilidad pública cuando esté permitida, horario del Cronograma y confirmación de una sola pieza. MP4 del carrusel: flujo video. Los límites observados en la UI de referencia (título 90, descripción 4000) no sustituyen validación actual de plataforma/API. Un draft o Creator Inbox no equivale a publicación confirmada.

**YouTube – Short:** 1) Seleccionar canal autorizado en Studio/Crear y cargar MP4. 2) Título (referencia: máximo 100 caracteres), descripción con hashtags, etiquetas SEO independientes (referencia UI: 500 caracteres). 3) Portada entregada si el formato Shorts lo admite; verificar respuesta y miniatura visible. 4) Consultar playlists reales, seleccionar las pertinentes mediante contenido y estrategia; no inventar IDs. 5) Configurar audiencia infantil, promoción pagada y contenido sintético de forma veraz. 6) Añadir video relacionado si pertinente y compatible. 7) Idioma original y SRT español/inglés: verificar pistas originales, no confundir con automáticas. 8) Revisar comprobaciones, visibilidad y programar. Mantener privado durante prueba y hasta verificar subtítulos requeridos. La descripción debe ser precisa, con contexto, fuentes reales y CTA; capítulos solo con tiempos reales. No comprar herramientas ni inventar datos.

**YouTube – Comunidad:** no es un Short de video. Crear publicación de Comunidad, seleccionar diez imágenes en orden, introducir descripción/hashtags y programar si la función está permitida. Registrar evidencia independiente. No asumir acceso a API de posts o programación. El MP4 derivado del carrusel se sube como Short/video independiente.

**Reglas transversales:** las portadas se usan en todos los videos cuando exista mecanismo autorizado. No añadir música a Instagram en el flujo solicitado. Para Facebook/TikTok, música baja y apropiada sin afectar voz; la selección debe respetar licencias. Los dos SRT son obligatorios para Shorts narrados y se solicitan en Facebook; el caso de montaje sin voz requiere confirmación de excepción por el propietario antes de automatizarlo. Identificar con precisión el botón de etiquetas automáticas de Facebook/Instagram antes de codificarlo. No afirmar soporte de una operación solo porque aparezca en la interfaz manual.

## 09. Cada ventana y su función
- **Dashboard:** visión general o canal seleccionado, métricas reales, estado de redes/IA, próximos trabajos y botón Analizar con el cerebro. Sin cuentas, estado vacío; no estadísticas falsas.
- **Canales:** crear/agrupar marcas, seleccionar destinos, cambiar entre proyectos, gestionar identidad, sincronizar estadísticas y aislar cuentas.
- **Carga:** seleccionar archivos/carpetas, asociar piezas, indicar checks de MP4/portada/SRT/guion, ordenar imágenes y retirar incompatibles.
- **Reconocimiento:** validar formato y fuentes editoriales, explicar errores y reutilizar guion/SRT antes de video.
- **Vista previa:** comprobar archivos y orden, textos y compatibilidad por destino; mantener originales.
- **Cronograma:** elegir día, calcular horarios, aprobar lote, resolver conflictos y mostrar modo remoto/local/asistido.
- **Transferencias:** progreso por destino, tiempo transcurrido, operación actual, ID remoto, reintentos y recuperación.
- **Historial:** resultados verificables, fecha, plataforma, pieza, metadatos, errores y enlaces cuando existan.
- **Estadísticas:** datos reales por canal/red, evolución y comparaciones; alimentar el cerebro con fuentes y fecha.
- **Redes sociales:** conectar cuentas, permisos, vigencia, ON/OFF, renovación, publicación disponible o bloqueada. No imprimir tokens.
- **Inteligencias artificiales:** conectar agentes por vía autorizada, verificar disponibilidad real, estado de etapas y modo resiliente.
- **Solicitudes y avisos:** intervención solo cuando sea indispensable; separar errores, advertencias y limitaciones de API.
- **Pausa:** detener nuevos trabajos de forma segura sin perder IDs ni estado; reanudar previa reconciliación.
- **Laboratorio:** elegir una pieza y red, generar/reutilizar textos, validar sin enviar, autorizar una prueba y verificar en portal oficial.
- **Configuración:** idiomas, tema, zona horaria, preferencias de proyecto, seguridad, autorización y políticas de ejecución.

Las capturas grandes, numeradas y sin datos privados se incorporarán tras verificar las pantallas de la instalación limpia. Este documento describe el flujo requerido, no simula una captura real.

## 10. Contrato técnico de los bots y recuperación
Integrar adaptadores independientes, no duplicar el cerebro. Cada trabajo debe recibir: ID de proyecto/pieza, red y cuenta autorizada, referencia local de archivos y huellas, metadatos aprobados, declaraciones, playlist si aplica, fecha/hora con zona, modalidad de programación e identificador idempotente. Las credenciales deben resolverse dentro del adaptador autorizado, nunca viajar en el trabajo ni aparecer en logs.

Salida: estado por operación, progreso, tiempo, ID remoto, fecha/hora confirmada, metadatos verificados, errores normalizados, próxima acción y evidencia sin secretos. Estados mínimos: pendiente → validado → transferiendo → transferido → procesando → programado/privado/público confirmado; además revisión, fallido, cancelado y duplicado. Guardar el ID remoto inmediatamente y reconciliar antes de repetir. Si un video existe, completar solo metadatos faltantes cuando esté autorizado.

Aplicar concurrencia limitada por plataforma, límites de tiempo, liberación de interfaz en finally, reintentos limitados con backoff, cancelación segura, circuit breaker y persistencia de cola sin multimedia. Continuar otras piezas ante un fallo; tras 24 h sin recuperación, solicitar intervención. No usar pausas o automatización para evadir límites, CAPTCHA o controles. Priorizar APIs y conectores oficiales; automatización asistida únicamente si es permitida. Si la función no existe, informar y ofrecer paso humano, nunca declarar éxito ficticio.

## 11. Pruebas y criterios de aceptación
- Instalar en perfil Windows realmente aislado; comprobar cero cuentas, sin sesiones globales heredadas, tres idiomas y creación de marca. Conectar cuentas nuevas propias y revisar permisos/renovación.
- Probar guion, SRT, MP4 solo, asociación, portada, carrusel y reconocimiento. Verificar que cambiar idioma no modifica zona horaria, sesión ni lote activo.
- Probar cerebro con 4/3/2/1/0 agentes; fallo de coordinador, caché, análisis interno/externo, memoria independiente y estrategias que cambian en función de evidencia.
- Para cada red, ejecutar una prueba autorizada individual de video, publicación multifoto y montaje, según capacidades; comprobar todos los metadatos y controles exigidos. No usar cuentas del propietario ni publicar públicamente sin consentimiento.
- Probar cronograma de diez piezas, horas futuras, compatibilidad, aprobación parcial, programación remota y alternativa local. Verificar estado real por destino y que reiniciar no duplica.
- Simular fallos solo en tests: timeout, token vencido, caída de agente, respuesta incierta, pista SRT fallida, portada rechazada. Reconciliar el ID remoto, probar recuperación y registrar evidencia. Una simulación no es aceptación real.
- Revisar todos los archivos y logs de entrega para garantizar que no incluyan datos personales, secretos, identificadores, sesiones ni multimedia privada. Auditoría independiente antes de integrar código externo.

Estado de referencia: la auditoría de la copia inicial reportó 378 pruebas aprobadas, 0 fallidas y 3 omitidas por requisitos de entorno. En una versión anterior se confirmó una subida privada básica a YouTube; metadatos completos, OAuth con cuentas nuevas, publicaciones integrales en las cuatro redes y lote masivo siguen pendientes de aceptación. No considerar producción completa por el resultado de pruebas unitarias. Los cambios de este documento son requisitos, no nuevas funcionalidades implementadas.

## 12. Colaboración, seguridad y entrega
Trabajar únicamente con este repositorio privado independiente, en una rama propia. No usar ni solicitar las cuentas del propietario, contraseñas, licencias, API keys, cookies, archivos `.env` reales, `.runtime`, perfiles de navegador, bóvedas o acceso remoto. No eliminar el marcador de aislamiento. No añadir secretos a GitHub Actions. Mantener costos adicionales en cero como objetivo, sin contratar nada automáticamente; documentar límites reales de planes y permisos.

Presentar cambios mediante Pull Request con resumen, archivos modificados, pruebas, evidencias saneadas, riesgos y pasos de recuperación. Revisar dependencias, scripts y destinos de red. No fusionar sin revisión ni ejecutar código externo en el equipo privado antes de auditarlo. Solicito como prioridad: revisar el flujo completo, proponer integración de bots, mejorar los errores de publicación, reforzar el aprendizaje y validar el Cronograma masivo. Los manuales visuales finales se elaborarán con una instalación limpia y cuentas de prueba propias.

Muchas gracias por tu paciencia y por ayudarme a llevar este proyecto a una versión útil, estable y segura.
