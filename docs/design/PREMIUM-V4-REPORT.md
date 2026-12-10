# MR AUTOPOST CLOUD — Premium V4 Experience

## Alcance
Premium V4 transforma la aplicación real de simulación en `web/` sobre la rama `feature/visual-premium-v4`, creada desde `integration/staging` (`3a485cee5ae2d80f4661d8d446d35e40aee8e48b`). No se fusionó `main`, no se desplegó, no se usaron credenciales reales, no se habilitaron publicaciones reales y no se activaron gastos.

## Direcciones evaluadas
1. **Editorial Command Studio** — seleccionada: núcleo inteligente, tipografía empresarial, BI interactivo y centro editorial operativo.
2. **Glass Data Observatory** — descartada: alto impacto visual, pero más decorativa y con riesgo de competir con la lectura operativa.
3. **Minimal Operations Console** — descartada: rápida y clara, pero insuficiente para la experiencia memorable solicitada.

## Cambios principales
- Tipografía empresarial con familias preferidas Plus Jakarta Sans/Manrope/Inter/Geist para interfaz, Sora/Space Grotesk para titulares y cifras tabulares.
- Selector de canales personalizado con avatar, estado, redes, búsqueda, flecha animada, teclado y Escape.
- Dashboard con núcleo multicanal, plataformas reconocibles, indicadores operativos y tendencia interactiva.
- Gráficos SVG interactivos: tooltip por cursor/toque/foco, leyendas activables, periodos Hoy/7/30/90/personalizado, porcentajes y N/D cuando no se puede calcular.
- Centro de Business Intelligence con resumen ejecutivo, plataformas, formatos, mapa de calor, ranking filtrable/ordenable y recomendaciones con evidencia/confianza.
- Centro editorial con Mes, Semana, Día, Kanban y Lista; filtros por red/formato/búsqueda; detalle de publicación; Kanban DEMO que rechaza estados remotos sin evidencia oficial.
- Canales sin tarjetas repetitivas: canal configurado destacado y espacios reservados agrupados.
- Centro multimedia con botón personalizado de carpeta, carrusel interactivo de 10 imágenes, vista ampliada y previsualización local Zero Storage.
- Redes sociales con identidad por plataforma, estados honestos y detalles técnicos expandibles; OAuth sigue bloqueado.
- AI Command Center con núcleo, agentes GPT/Claude/Gemini/Muse AI, conexiones, flujo animado, panel por agente y recorrido DEMO sin APIs externas.

## Skills aplicadas
Se conservaron las 73 skills de Premium V3 y se añadieron 14 skills especializadas de tipografía, ingeniería UI, accesibilidad, rendimiento, diseño y visualización de datos. El detalle está en `docs/design/SKILLS.md`. Las skills son conocimiento de desarrollo, no dependencias de producción.

## Tres rondas de refinamiento
1. Implementación completa V4 y primera verificación con pruebas/smoke.
2. Auditoría visual: se eliminó el núcleo duplicado del héroe, se compactaron tarjetas del calendario mensual y se corrigió el contraste de nodos de agentes.
3. Auditoría de interacción/rendimiento: se retiraron tarjetas SVG duplicadas bajo las órbitas HTML, se estilizaron campos de búsqueda y se mantuvo el presupuesto de peso bajo 500 KB.

## Pruebas y rendimiento
- Pruebas locales: **99 pruebas, 97 pasan, 0 fallan, 2 omitidas por entorno** (MySQL local sin `MYSQL_TEST_URL` y presencia de núcleo solo obligatoria en CI integrado). Se añadieron 5 pruebas Premium V4.
- Smoke visual: **52 comprobaciones de rutas** en 375, 768, 1280 y 1920 px; previsualización local; temas Día/Noche/Automático; sin excepciones ni violaciones CSP.
- Peso de primera pantalla medido localmente: **194.850 bytes raw** y **64.742 bytes gzip de referencia** para 21 recursos. Comparación V3: 143.339 bytes raw.
- Carga local medida con Chrome Headless Shell: DOMContentLoaded **447 ms**, load **549 ms**, 22 recursos, transferencia **198.620 bytes**, sin errores de consola.
- CI integrado: el workflow existente ejecuta MySQL y exige `skipped 0`; este informe no afirma un resultado de CI remoto no leído desde el conector.

## Limitaciones reales
- No se publicaron binarios WOFF2/WebP/AVIF: el flujo de snapshot del conector y la allowlist del servidor de simulación trabajan con recursos UTF-8/SVG nombrados. La tipografía declara familias preferidas sin peticiones externas y usa fuentes del sistema si no están instaladas localmente.
- No se usa Three.js/WebGL pesado por defecto; la profundidad se logra con SVG/CSS ligero para conservar rendimiento y CSP.
- Las métricas, recomendaciones y propuestas editoriales son DEMO/sintéticas y están etiquetadas; no proceden de cuentas conectadas.
- OAuth, adaptadores reales, hosting verificado y publicación real siguen fuera de alcance. Producción continúa NO-GO.

## Pendientes para integración
- Revisión de GPT/integrador del PR V4 contra `integration/staging`.
- CI integrado con MySQL y cero omisiones.
- Si el propietario aprueba cambiar la allowlist del servidor y el flujo de publicación de binarios, incorporar WOFF2 subset local y evaluar ilustraciones WebP/AVIF sin romper Zero Storage ni CSP.
