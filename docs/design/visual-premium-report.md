# Informe visual premium — MR AUTOPOST CLOUD

## Resumen
La presentación Premium V3 convierte la aplicación integrada en un estudio de publicación multicanal: una sola interfaz, en español, con modo Día, Noche y Automático. La dirección visual combina una nube-núcleo con plataformas en órbita, bento operativo, tarjetas con profundidad, gráficos SVG ligeros y estados honestos. Todo sigue en simulación: sin credenciales reales, sin publicación real, sin despliegue y sin gasto adicional.

## Cómo se ve
- Portada principal: héroe con el mensaje “Crea una vez. Publica en todas partes.”, ilustración multicanal propia, accesos rápidos a preparar expediente y ver calendario, y recordatorio visible de Zero Storage y aprobación humana.
- Acceso demo: no se añadió autenticación ficticia. La entrada es el shell de simulación con selector de canal, insignia “MODO SIMULACIÓN” y selector de apariencia.
- Dashboard: KPIs diferenciados, tendencia con degradado, rendimiento por plataforma, estado operativo, próximas salidas y flujo seguro. Las cifras ficticias se identifican como DEMO.
- Centro de canales: tarjetas por canal con monograma, destino Facebook/Instagram, pausa y trabajos; el canal activo se distingue sin depender solo del color.
- Gestor de publicaciones: Carga → Reconocimiento → Vista previa → Calendario → Transferencias → Historial. La vista previa local usa referencias temporales del navegador y las revoca al cerrar o procesar.
- Carruseles y reels/videos: la vista previa presenta Reels 9:16, portadas, fotos y carruseles de diez imágenes con validaciones y subtítulos ES/EN cuando el expediente los aporta.
- Calendario: leyenda de estados, días con hora/destino y aviso de que Instagram no se presenta como programado remoto sin confirmación oficial.
- Centro de IA: núcleo editorial orbital para GPT, Claude, Gemini y Muse AI, con flujo Análisis → Propuestas → Evaluación → Consenso → Resultado. Sin integraciones reales, se marca como demostración.
- Configuración: Redes sociales, Pausa, selector de canal y selector Día/Noche/Automático concentran los controles sin crear una segunda app.

## Qué mejora
- Identidad propia: logo horizontal claro/oscuro, isotipo, favicon e ilustración multicanal en SVG.
- Jerarquía: titulares claros, tarjetas con radios y sombras por nivel, iconografía SVG consistente y navegación lateral legible.
- Temas diseñados por separado: día luminoso y noche tinta cinematográfica comparten tokens semánticos; Automático sigue `prefers-color-scheme`.
- Datos legibles: línea con degradado, barras por plataforma, donut de distribución, mapa de calor y barras semanales con etiquetas DEMO.
- Movimiento útil: entrada breve de vistas, hover/presión, flotación decorativa del héroe, skeleton inicial y pausa de animaciones con pestaña oculta o `prefers-reduced-motion`.
- Verdad operativa: ningún estado se presenta como publicación confirmada sin evidencia; Instagram nunca aparece como programado remoto por una tarea local.

## Componentes nuevos o reforzados
- Selector de apariencia Día/Noche/Automático con `aria-pressed`.
- Héroe con chips de estado y arte SVG orbital.
- KPIs bento, `lineChart`, `donutChart`, `heatmap`, `platformBars`, `stateRail`, `flowSteps` y `agentOrbit`.
- Tarjetas de canal, tarjetas de plataforma, tiras multimedia locales y estados vacíos con acción clara.
- Skeleton inicial en el shell para evitar una pantalla en blanco mientras carga la simulación.
- Smoke visual ampliado que conserva las 52 comprobaciones de rutas y genera capturas 1280 de las 13 pantallas en día y noche.

## Assets de presentación
- `web/assets/logo-horizontal-dark.svg` y `web/assets/logo-horizontal-light.svg`: logotipo principal para fondos oscuros y claros.
- `web/assets/isotipo.svg`: isotipo compacto para navegación móvil y núcleo de IA.
- `web/assets/favicon.svg`: favicon.
- `web/assets/illustration-multichannel.svg`: mockup hero del sistema e ilustración del flujo multicanal.
- Capturas premium: el workflow de integración sube `visual-check/*.png` como artefacto `visual-simulation-screenshots`, incluyendo dashboard escritorio, dashboard móvil 375 px y las 13 pantallas en día/noche a 1280 px. No se guardan PNG pesados en el código fuente.

## Integración con la UI existente
La propuesta trabaja sobre la aplicación real en `web/`, sin crear una app paralela y sin migrar a React. Conserva contratos HTTP, estados canónicos, pausa global/por canal, consentimiento, aislamiento multicanal, idempotencia y previsualización local. El backend de simulación sigue siendo la fuente de verdad; la UI solo envía metadatos y huellas. La única preferencia persistida por la interfaz es el tema.

## Pruebas realizadas
- `npm test`: 94 pruebas locales, 92 pasan, 0 fallan y 2 se omiten por entorno local (MySQL y exigencia de núcleo solo en CI integrado).
- Smoke visual en Chrome: 52 comprobaciones de rutas en 375/768/1280/1920, previsualización local de imagen, temas Día/Noche/Automático, sin excepciones de runtime ni violaciones CSP.
- Rendimiento local medido: recursos de primera pantalla de 143.339 bytes sin comprimir; navegación local con carga completa en 455 ms en la medición registrada.

## Qué falta integrar
- Revisión final de GPT e integrador antes de fusionar esta actualización de presentación a `integration/staging`.
- Validación en CI integrado con MySQL y `REQUIRE_CODEX_CORE=1` sin omisiones.
- Conexiones reales, OAuth, publicación y despliegue siguen fuera de alcance hasta autorización explícita y pruebas por plataforma.
- Si se decide usar imágenes raster 3D en producción, habrá que ampliar la allowlist del servidor y el proceso de publicación de assets; en esta entrega los recursos del código fuente son SVG/CSS ligeros.
