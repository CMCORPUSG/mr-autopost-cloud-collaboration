# Informe Final UX — Rediseño Premium y Corrección Final UX/UI

- **Rama:** `feature/muse-final-ux`
- **Base:** `feature/final-qa` @ `a2dbe55a0df21be9674ad62a8fb135b468cd8ae3` (verificada sin cambios antes de cada push)
- **PR:** draft contra `feature/final-qa`, sin fusionar
- **Fecha:** 2026-12-07
- **Estado de producción: NO-GO.** Solo UX/UI sobre la app de simulación existente. Sin despliegue, sin publicación real, sin credenciales reales, sin gasto adicional.

## Resumen

Tres fases de UX/UI sobre la app existente en `feature/final-qa`. No es una segunda aplicación: se edita directamente el código de `web/` (estilos, componentes y vista de carga) y se actualiza el smoke visual existente. Se construye encima del trabajo de Gemini en la base (marcos de medios, reproductores individuales por tarjeta, banco de portadas, espaciado global de botones) sin revertirlo ni duplicarlo.

## Fase 1 — Diseño global

**Commits:** `9a91673ca4d72221a82149cceccef2c726e6bcbe`

- Separación entre tarjetas y rejillas subida a 20–24 px (`.grid`, `.kpis`, `.dash-grid`, `.platform-grid`, `.content-picker-grid`, `.settings-grid`, `.content-files`, `.organized-grid`, `.inventory-grid`, `.organized-slides`, `.slide-sort-grid`, `.image-strip`, `.media-strip`, `.pattern-grid`, `.ai-provider-grid`, `.pilot-proposals`, `.social-opt-grid`).
- Padding interno de tarjetas: cuerpo `clamp(18px,2.4vw,24px)`, cabecera `18px 22px`, margen inferior 22 px (las tarjetas de plataforma mantienen `margin-bottom:0` porque viven en rejilla).
- Botones de mínimo 44 px: `.icon-btn` pasa a 44×44 px; `.legend-toggle`, `.mini-actions button` y `.carousel-thumbs button` con `min-height:44px`. Los `.btn` ya tenían 44 px en la sección MR Studio.
- Transiciones: `.platform-card` pasa de `.35s` a `.2s` (dentro del rango 150–250 ms). El resto de transiciones ya estaba en 150–240 ms.
- Iconos en botones: el helper `button()` de `web/src/components.js` admite ahora `icon` con una lista cerrada de SVG en línea (`upload`, `calendar`, `left`, `right`, `check`, `x`); el texto sigue escapándose con `esc()`. Se usan en el hero («Preparar contenido», «Ver calendario») y en la navegación del asistente («Anterior», «Limpiar», «Siguiente»).
- Modos claro/oscuro, `prefers-reduced-motion` y ESM/HTML/CSS sin frameworks ni CDN se mantienen intactos (no se tocaron).

## Fase 2 — Carga de videos

**Commits:** `f48666e3ef5bb15ae1add96479955d6b4be944f8`

Lo que Gemini ya había dejado hecho y se conserva tal cual:

- Un solo video reproduciéndose a la vez (`createInlineVideoPreviews` pausa los demás al dar play).
- Proporción original conservada en JS (`aspectRatio = videoWidth / videoHeight` en `loadedmetadata`).
- Nombre, resolución × duración y tamaño en MB visibles en cada tarjeta.
- `object-fit:contain` (sin recorte) y revocación de URLs en cambio de ruta/`pagehide` (Zero Storage).

Lo que faltaba y se corrigió en esta fase:

- **Máximo 2 videos por fila en escritorio:** `.video-review-grid`, `.cover-review-grid`, `.subtitle-review-grid`, `.publication-grid` y `.organized-grid` pasan de `repeat(auto-fill,minmax(min(100%,230px),1fr))` (5–6 por fila) a `repeat(2,minmax(0,1fr))`. Con ancho ≤760 px bajan a 1 columna.
- **Reproductor con proporción real sin franjas ni recorte:** `.inline-video-player` pasa de `width:100%; aspect-ratio:9/16` (un 9:16 en tarjeta de ~540 px medía ~960 px de alto) a `width:auto; max-width:100%; max-height:min(62vh,560px); margin:0 auto`, con el marco centrado (`align-items:center`). La proporción la fija el video real (JS ya la establecía); el CSS solo deja de forzar 9:16.

## Fase 3 — Selector profesional de portadas

**Commits:** `23131526fa68f2b09c56a6f1fae0a1bb73b749c0`

- **Eliminada** la cuadrícula pequeña dentro de las tarjetas: se quitaron `<details class="cover-picker">`, `.cover-popover`, `.cover-options` y `bindCoverPickers()` de `web/src/app.js` (el CSS antiguo de `.cover-picker`/`.cover-option` queda sin uso en la hoja de estilos; no se borró para no tocar reglas que otros componentes pudieran referenciar, pero ningún componente lo genera ya).
- **Nuevo selector en ventana modal** (`<dialog class="cover-dialog" id="coverDialog">`, compartido en la vista de carga):
  - Una portada por fila: miniatura grande (120 px, 9:16, `object-fit:contain`), nombre, dimensiones reales (cargadas perezosamente con `new Image()` sobre la URL agrupada; «Dimensiones N/D» si no se pueden leer), tamaño en MB y estado («Elegida para este video», «Asignada a …» o «Libre»).
  - Selección por clic o teclado (filas `role="radio"` en `radiogroup`, con `aria-checked` y foco visible).
  - **Confirmación explícita:** «Confirmar portada» aplica la selección reutilizando la misma ruta que antes (`chooseCover()` → `changeContentSlot(..., 'cover:'+videoIndex)`); «Cancelar», Escape o clic en el fondo cierran sin aplicar nada. El botón de confirmar queda deshabilitado si no hay selección.
- Se actualizó `scripts/visual-smoke.mjs` al nuevo flujo (abrir el diálogo, elegir fila, confirmar y verificar la portada aplicada en cada tarjeta), porque el script anterior referenciaba `.cover-picker`/`.cover-option`, que ya no existen.
- **Limitación — especificación incompleta:** el mensaje del usuario llegó cortado al final de la Fase 3 («Miniatura» fue la última palabra visible). Se implementó lo razonable y profesional descrito arriba. Si el usuario completa la especificación (por ejemplo, más datos por fila, filtros u orden), se añade como fase adicional sin rehacer el modal.

## Fase 4 — Distribución del panel de conexiones

**Commits:** `b485bad6e1c9c65a904b62138cc5087f680936f9`

Corrección obligatoria posterior a las Fases 1–3, en el mismo branch. Se construye encima del trabajo de Gemini en la base — diálogos de conexión de proveedores (`fbd7bcb9`, «provider connection dialogs and explicit local AI key and model tests») y diagnósticos de cuenta accionables (`cd00398d`, «actionable account diagnostics and clearable per-channel connection notices») — sin revertirlos: el diálogo de IA se conserva tal cual y los avisos de cuenta se reutilizan para el «Último error».

### Redes sociales — una por fila

- **Eliminada** la distribución de cuatro tarjetas por fila (`.grid.platform-grid`): ahora `.connection-list` con `gap:24px`, una red por fila al 100% del ancho, en orden **Facebook, Instagram, YouTube, TikTok** (antes: Facebook, Instagram, TikTok, YouTube).
- Cada fila es una tarjeta horizontal (`.connection-row`, padding 24 px, separación entre componentes 16 px) con:
  - Logotipo oficial (56 px), nombre, formato y cuenta vinculada (nombre + avatar con inicial derivada del nombre real; la foto de cuenta no la expone el backend, por lo que no se inventa ninguna).
  - **LED dinámico ON/OFF**: verde con pulso suave cuando la lectura está verificada, gris cuando no (sin animación con `prefers-reduced-motion`).
  - Estado real de conexión (badge existente: «Lectura verificada» / «Token guardado · verificar» / «Sin conexión real»).
  - 14 campos de detalle en dos columnas (una en móvil): cuenta asociada, ID de cuenta, estado de conexión, token, vencimiento del token, tiempo restante, permisos, fecha de conexión, última verificación, próxima verificación automática, lectura, estadísticas, publicación y último error. **Todo dato que el backend no expone se muestra como N/D** (vencimiento, tiempo restante, permisos, fecha de conexión, próxima verificación, estadísticas); la publicación muestra su estado real conocido («Bloqueada · solo lectura») y el último error usa los avisos reales de `accountNotices` («Ninguno» si no hay).
- **Botones según estado y capacidades reales** (todos ≥44 px, con separación de 12 px):
  - Sin conectar: «Conectar mediante API» (Meta) o «Iniciar sesión» (YouTube, vía Google OAuth) — abren el diálogo de conexión.
  - Conectada: «Verificar ahora» (o «Reconectar» si está guardada sin verificar), «Cambiar token», «Desconectar».
  - «Consultar permisos», «Consultar estadísticas» y «Renovar token» aparecen **deshabilitados con explicación** solo cuando hay conexión guardada: «pendientes de Antigravity — el backend de simulación no expone esos endpoints».
  - TikTok: «API pendiente» deshabilitado («Incorporación posterior»), como antes.
  - «Historial» y «Configuración» quedan como botones de navegación en la cabecera del panel (rutas reales existentes).
- **Formulario en diálogo modal independiente** (`<dialog class="account-dialog">`): el formulario de cuenta ya no se renderiza dentro de la tarjeta (no la deforma ni genera desbordamientos). Al verificar con éxito: se cierra automáticamente, el campo secreto ya se limpiaba antes de verificar (comportamiento existente, conservado), la notificación de éxito aparece en la tarjeta correspondiente (`accountCheckMessage` por red) y solo se actualiza esa tarjeta en el siguiente render. Los campos del formulario miden mínimo 52 px.
- **No se alteraron las credenciales existentes** de Facebook e Instagram: no se tocó la lógica de `checkLocalAccount`, guardado cifrado ni OAuth; solo presentación y flujo del diálogo.

### Inteligencias artificiales — misma distribución

- El panel administrativo de conexiones (`aiConnectionPanel`) usa la misma `.connection-list`: **una fila por proveedor, en orden GPT, Claude, Gemini, Muse AI**, con credenciales (estado), modelo seleccionado (probado, o primer modelo devuelto marcado «sin probar», o N/D), modelos devueltos por la API, permisos (N/D), disponibilidad, cuota (N/D) y última verificación (N/D).
- Acciones reales por fila: «Iniciar sesión» (enlace al portal oficial, cuando existe), «Conectar mediante API» (abre el diálogo de Gemini) y «Desconectar» (nueva acción directa desde la fila, `ai-connection-row-disconnect`, sin abrir el diálogo).
- Al conectar o desconectar con éxito, el diálogo se cierra automáticamente y el mensaje aparece en la fila correspondiente (`aiLocal.messageProvider`); la prueba de modelo sigue disponible reabriendo el diálogo. El campo secreto ya se limpiaba antes de la llamada (comportamiento existente, conservado). **No se muestran claves API, no se inventan parámetros de proveedor ni conexiones.**
- El cerebro central del AI Command Center queda intacto como visualización independiente (nodos, enlaces y recorrido DEMO sin cambios).

### Pendiente de Antigravity (no implementado aquí)

- Endpoints reales de permisos, estadísticas, vencimiento/renovación de token y próxima verificación automática por red social.
- Cuota, permisos y última verificación por proveedor de IA.
- Estados reales de publicación por red (hoy: «Bloqueada · solo lectura» en simulación).
- Cualquier validación, persistencia o monitoreo de conexiones más allá de lo que el backend de simulación ya expone.

## Verificación

| Comprobación | Resultado |
|---|---|
| Suite `web` (`node --test tests/*.test.mjs`) | **82 tests, 81 pass, 0 fail, 1 skipped** (núcleo de Codex, solo obligatorio con `REQUIRE_CODEX_CORE=1` en CI) |
| Suite raíz (`node --test`) | **184 tests, 182 pass, 0 fail, 2 skipped** (núcleo de Codex + MySQL sin `MYSQL_TEST_URL`) |
| Smoke visual (`scripts/visual-smoke.mjs`, Chrome Headless Shell de Remotion) | **Pasó:** 56 comprobaciones de ruta (14 rutas × 4 anchos: 375/768/1280/1920), vista previa local de imágenes, temas día/noche/automático, flujo completo de carga (videos → portadas en modal → láminas → SRT → borradores → procesar → transferencias), **0 excepciones JS, 0 violaciones CSP** |
| Aceptación visual previa a la entrega | Capturas revisadas a 1280 px (día y noche): sin desbordamiento horizontal, sin duplicados, botones con icono y 44 px, espaciado 20–24 px entre tarjetas; la vista de carga muestra el asistente y el botón de portadas por tarjeta; la vista de Redes muestra la fila de Facebook a ancho completo con LED, badge y 14 detalles con N/D; la vista de IA muestra las filas de GPT y Claude a ancho completo con LED y detalles con N/D |

Nuevo archivo de pruebas: `web/tests/final-ux.test.mjs` (10 tests: espaciado, altura de botones, transiciones, iconos, 2 columnas de video, proporción del reproductor, diálogo de portadas, orden y campos del panel de conexiones, diálogo de cuenta, orden y acciones del panel de IA). No se modificó `web/tests/core.test.mjs` ni ninguna regla dura (CSP, prohibiciones de almacenamiento, Zero Storage).

## Lo que NO se hizo

- No se implementó el Issue #15 (motor editorial multi-IA): solo se respetan sus implicaciones de UI (el flujo funciona con 0–4 proveedores, estados honestos sin IA/demo/N/D, sin prometer viralidad ni mostrar conexiones ficticias).
- No se tocó `main`, `integration/staging`, `feature/final-qa` ni ninguna rama `feature/gemini-*`.
- No se fusionó nada, no se desplegó, no se publicaron contenidos reales, no se usaron credenciales reales, no se activó gasto.
- No se tocó la lógica de OAuth, transferencia, persistencia ni el núcleo de Codex.

## Pendientes

1. **Veredicto visual del propietario** (CHETO) sobre el rediseño.
2. **Revisión de GPT / integrador** antes de cualquier fusión.
3. **Fase 3:** completar la especificación si el usuario envía el resto del mensaje cortado.
4. **Fase 4 completada** (ver sección anterior). Queda pendiente de **Antigravity**: endpoints reales de permisos, estadísticas, vencimiento/renovación de token y verificación automática por red; cuota, permisos y última verificación por proveedor de IA; estados reales de publicación.

## Consolidación GPT
Se conserva el panel real de Antigravity; la matriz duplicada no vuelve a aparecer. Se integran modal de cuenta, selector de portadas y filas IA usando snapshots del monitor en vez de LED derivado solo de claves guardadas. Callback YouTube solicita comprobación inmediata y la UI consulta el estado local durante la autorización. Pruebas del commit consolidado pendientes. No implica autorización real ni publicación.

### Complemento integrador
Previsualización ampliada de portadas por hover/foco/clic y previsualización de intercambio de láminas durante arrastre (sin cambiar el inventario hasta drop). No es un reordenamiento FLIP completo. Se añade estado OAuth por intento ligado a sesión/canal, para que un chequeo del token anterior no cierre el diálogo erróneamente. Consultas periódicas solo al snapshot local. Sustitución manual de token no conserva refresh token antiguo. Pendiente verificación CI del nuevo SHA y prueba manual Windows.

### Aceptación local — errores 02 y 03
Se limita la previsualización a 44% de la altura de ventana y 360 px de máximo; tarjetas de hasta 440 px, dos columnas separadas o una en espacio reducido. Se utiliza proporción real. Panel IA distingue acceso web manual de autorización de inferencia; botón Conectar proveedor abre diálogo con API persistente cuando existe vault. No se implementa ni simula OAuth de suscripciones sin registro oficial. Pruebas visuales adicionales con zoom nativo, 1366x768, 1920x1080 y móvil; CI pendiente.
