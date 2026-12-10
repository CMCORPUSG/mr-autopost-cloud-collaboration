# MR AUTOPOST CLOUD

![MR AUTOPOST CLOUD — flujo multicanal](web/assets/illustration-multichannel.svg)

Aplicación web multicanal de publicación y optimización de redes sociales. Alcance: Facebook, Instagram, YouTube y TikTok. Las capacidades de cada formato, incluidos videos largos, dependen de permisos, elegibilidad y APIs oficiales; aún no están activadas.

MR AUTOPOST CLOUD organiza expedientes verticales, valida videos, portadas, carruseles y subtítulos ES/EN, propone destinos y mantiene aprobación humana antes de cualquier transferencia. La interfaz Premium V4.2 presenta el sistema como un estudio de publicación: claro para operar, premium en ambos temas y estricto con la verdad de cada estado.

## Invariantes
- La demo no persiste multimedia. El requisito actualizado del Issue #15 permite copias temporales privadas gestionadas de 24/48/72 horas, condicionadas a autorización, cuotas y confirmación de todos los destinos. Nunca borrar originales ni archivos pendientes/fallidos sin autorización. CLOUD mantiene bloqueada la transferencia hasta confirmar políticas del hosting.
- Una aplicación web con perfiles LOCAL opcional (localhost) y CLOUD condicionado. Sin bots de navegador, extracción de cookies, evasión de restricciones ni gastos automáticos. Ninguna publicación real sin autorización explícita inicial y pruebas.
- GitHub es la fuente única de verdad. Trabajar por ramas y pull requests, nunca sobrescribir trabajo ajeno ni fusionar sin revisión.
- IA: GPT, Claude, Gemini y Muse, solo mediante integraciones autorizadas. Las suscripciones personales no equivalen a cuotas de API; no simular acceso. El motor debe funcionar sin IA.

## Funcionalidades
- Dashboard operativo con KPIs, tendencia, rendimiento por plataforma y próximos pasos.
- Centro de canales aislados con pausa por canal y pausa global.
- Carga de expedientes en memoria: nombres, huellas y validación local sin subir multimedia.
- Reconocimiento de Reels, portadas, fotos, carruseles de diez imágenes, guiones y subtítulos ES/EN.
- Vista previa local revocable y previsualizaciones representativas por destino.
- Calendario, transferencias simuladas por trozos, historial y estados canónicos.
- Estadísticas DEMO con línea, barras, donut, mapa de calor y mejores horarios de demostración.
- Centro de IA con agentes diferenciados y flujo Análisis → Propuestas → Evaluación → Consenso → Resultado.
- Temas Día, Noche y Automático con selector visible.

## Arquitectura visual
- Una sola aplicación en `web/` con HTML, CSS y JavaScript ESM; sin migración a React ni CDN externos.
- Sistema de diseño en [DESIGN.md](DESIGN.md): tokens Día/Noche, tipografía, composición bento, movimiento y accesibilidad.
- Identidad en SVG: logo claro/oscuro, isotipo, favicon e ilustración multicanal servidos por la allowlist del servidor de simulación.
- Componentes reutilizables para KPIs, gráficos SVG, tarjetas de canal/plataforma, estados, progreso, flujo IA y núcleo orbital.
- Informe de presentación: [docs/design/visual-premium-report.md](docs/design/visual-premium-report.md). Inventario de skills: [docs/design/SKILLS.md](docs/design/SKILLS.md).

## Capturas
Las capturas de prueba no se guardan como binarios pesados en el código fuente. El workflow de integración genera `visual-check/*.png` y los sube como artefacto `visual-simulation-screenshots`, con dashboard en 375/768/1280/1920 y las 13 pantallas en día y noche a 1280 px.

## Roadmap
1. Revisión final de GPT e integrador del PR visual contra `integration/staging`.
2. CI integrado sin omisiones con MySQL y núcleo de Codex requerido.
3. Validación oficial por plataforma antes de cualquier OAuth real.
4. Activación gradual Facebook/Instagram solo con autorización explícita, pruebas y evidencia oficial.
5. TikTok y YouTube Shorts/Comunidad tras validar elegibilidad, permisos y rutas compatibles con Zero Storage.

## Estado actual
La rama de cierre reúne la interfaz, el motor Gemini y conexiones locales verificables. El Issue #26 propone en una rama separada un adaptador de escritura YouTube desactivado por defecto; consulte [alcance, pruebas y puertas de producción](docs/OFFICIAL-PUBLISHING-26.md) y [contrato oficial](contracts/official-publishing.d.ts). **NO-GO producción:** falta validación real autorizada de YouTube, autenticación web multiusuario y diagnóstico del hosting; Meta/TikTok no tienen adaptadores de escritura activos. Consulte [registro verificable](docs/FINAL-INTEGRATION-PROGRESS.md) y [guía LOCAL de simulación](docs/LOCAL-DEMO.md). No se ha publicado contenido real ni desplegado esta rama.

## Desarrollo del núcleo

Requiere Node >=22 para desarrollo, ejecución LOCAL y CI. Ejecutar `npm test` sin instalar dependencias. Todas las plataformas e IA permanecen desactivadas por defecto.

- [Arquitectura](docs/ARCHITECTURE.md)
- [Capacidades y pasos manuales](docs/CAPABILITIES.md)
- [Despliegue condicionado](docs/DEPLOYMENT.md)
- [Riesgos y pendientes](docs/RISKS.md)
- [Contratos TypeScript](contracts/integrations.d.ts)
