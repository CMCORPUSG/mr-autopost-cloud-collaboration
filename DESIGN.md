# Sistema de diseño — MR AUTOPOST CLOUD Premium V4 Experience

## Dirección
MR AUTOPOST CLOUD es un estudio de publicación multicanal: sobrio para operar, memorable en su núcleo visual. La identidad se construye desde el trabajo real del producto —expedientes verticales, portadas, carruseles, subtítulos, calendarios y agentes que proponen sin publicar solos— no desde decoración genérica.

Premium V4 adopta la dirección **Editorial Command Studio**: núcleo inteligente con plataformas en órbita, tipografía empresarial de alta jerarquía, Business Intelligence interactivo, centro editorial con calendario/Kanban y AI Command Center conectado. Se descartaron una dirección solo de cristal decorativo y una consola mínima sin profundidad por menor impacto editorial y menor capacidad de análisis.

## Principios
- Operar primero: cada pantalla responde qué está listo, qué falta y qué acción sigue.
- Verdad visual: `remote_scheduled` solo con confirmación remota; Instagram nunca se presenta como programado remoto.
- Zero Storage visible: la multimedia del usuario solo se previsualiza con referencias locales temporales revocadas al cerrar o procesar.
- Movimiento con propósito: entrada breve, respuesta al cursor/foco, cambios de estado y gráficos que aparecen sin bloquear acciones.
- Ambos temas diseñados: día luminoso y noche cinematográfica comparten tokens semánticos, no una inversión mecánica.

## Tokens
### Color noche
- Fondo tinta: `#070B18`
- Superficie: `#10172E`
- Superficie elevada: `#172040`
- Texto: `#F5F7FF`
- Texto secundario: `#AEB9DC`
- Violeta: `#7C5CFF`
- Cian: `#22D3EE`
- Magenta: `#F472B6`
- Éxito: `#34D399`; advertencia: `#FBBF24`; error: `#FB7185`; información: `#60A5FA`

### Color día
- Fondo cálido: `#F7F8FC`
- Superficie: `#FFFFFF`
- Superficie suave: `#EEF2FF`
- Texto: `#0B1020`
- Texto secundario: `#4B5578`
- Violeta: `#5B3BD2`
- Cian accesible: `#087F94`
- Magenta: `#C026D3`
- Éxito: `#08784E`; advertencia: `#895900`; error: `#B91C1C`; información: `#145FB6`

### Plataformas
Facebook `#1877F2`, Instagram `#E1306C`, TikTok `#0E7490` en día / `#25F4EE` en noche, YouTube `#DC2626`. Se usan para identificar destino, nunca como única señal de estado.

## Tipografía
- Titulares: Sora, Space Grotesk, Plus Jakarta Sans, Inter, system-ui, sans-serif.
- Interfaz: Plus Jakarta Sans, Manrope, Inter, Geist, system-ui, -apple-system, "Segoe UI", sans-serif.
- Números: IBM Plex Sans, Plus Jakarta Sans, Inter, system-ui, sans-serif con cifras tabulares.
- Escala: 12, 13, 15, 16, 20, 28, 42. Base de interfaz 16 px; etiquetas breves, tablas y gráficos con números tabulares.
- Limitación registrada: el flujo actual de publicación por snapshot y la allowlist del servidor de simulación no publican binarios WOFF2; V4 declara las familias preferidas sin peticiones externas y cae a fuentes del sistema cuando no están instaladas localmente.

## Composición
- Shell con barra superior translúcida, navegación lateral con iconos SVG y contenido máximo de 1480 px.
- Bento operativo en dashboard y estadísticas; tarjetas con radios diferenciados por jerarquía (20–28 px en superficies principales, 12–16 px en controles).
- Profundidad con capas, sombras suaves, bordes luminosos sutiles y perspectiva CSS en el héroe y el núcleo de IA.
- Tablas con contenedor desplazable; nunca desbordamiento horizontal de página.

## Movimiento
- Entrada de vista: 220 ms, transform/opacity.
- Skeleton inicial en el shell mientras la simulación prepara la primera vista; no bloquea acciones y desaparece al renderizar.
- Hover/foco: elevación de 2 px en tarjetas accionables y botones; presión con escala .985.
- Héroe: flotación lenta de 7 s solo en elementos decorativos; se pausa con pestaña oculta y se elimina con `prefers-reduced-motion`.
- Gráficos: aparición por opacidad/transform; los valores finales están en el HTML/SVG.

## Accesibilidad
- Foco visible de 3 px, objetivos táctiles mínimos de 40 px, etiquetas en iconos, contraste AA en texto principal.
- Selector de apariencia Día/Noche/Automático con `aria-pressed`; automático sigue `prefers-color-scheme`.
- Sin estilos en línea ni manejadores en línea; CSP sin CDN ni red externa.

## Recursos
Los recursos de interfaz son SVG propios servidos por la allowlist del servidor de simulación. No son multimedia de expedientes del usuario. Las capturas de prueba se generan como artefactos de CI, no como binarios del código fuente.

## Componentes Premium V4
- Selector de canales personalizado con avatar, estado, redes, búsqueda, teclado y Escape.
- Gráficos SVG interactivos con tooltip por cursor/toque/foco, leyendas activables, periodos Hoy/7/30/90/personalizado y porcentajes con N/D cuando el periodo anterior no permite calcular.
- Centro editorial con vistas Mes, Semana, Día, Kanban y Lista; el Kanban solo reorganiza propuestas DEMO permitidas y rechaza estados remotos sin evidencia oficial.
- AI Command Center con núcleo, agentes GPT/Claude/Gemini/Muse AI, conexiones, flujo animado y recorrido DEMO sin APIs externas.
- Redes sociales con identidad por plataforma y detalles técnicos en panel expandible; OAuth sigue bloqueado y explicado.
