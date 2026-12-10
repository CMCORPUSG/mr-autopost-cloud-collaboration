# Muse Custom Connector (MCP Streamable HTTP) — MR AUTOPOST CLOUD

## Resumen
Esta implementación reemplaza el intercambio manual de copiar/pegar JSON con Muse AI Web por un **Conector Personalizado MCP (Streamable HTTP)** exclusivo de MR AUTOPOST CLOUD, diseñado para operar con tu cuenta actual de `muse.ai` y tus **1.000 millones de tokens promocionales**, sin contratar APIs de pago, sin tarjetas bancarias, sin extraer cookies y sin interferir con tu mouse, teclado o portapapeles.

Secuencia editorial obligatoria preservada:
`YouTube Research → Gemini → Muse (MCP Custom Connector) → GPT → Claude → Cronograma inteligente`

---

## Fuentes oficiales consultadas
1. **Meta Muse Custom Connectors**: https://www.meta.com/en-gb/help/superintelligence/1687253048996149/
   - Permite conectar Muse a servidores MCP remotos mediante Streamable HTTP.
   - Las credenciales (Bearer Token / OAuth) se guardan en el **Secure Credentials Store** de Muse, aisladas del contexto del modelo y del texto del chat.
   - Meta indica que los conectores personalizados no son revisados por Meta y corren en el entorno aislado (Secure VM) de la nube de Meta, por lo que requieren un endpoint **HTTPS público**.
2. **Muse Connector Platform Docs**: https://platform.muse.ai/docs
   - Protocolo MCP sobre Streamable HTTP (`POST /mcp`, JSON-RPC 2.0: `initialize`, `notifications/initialized`, `ping`, `tools/list`, `tools/call`).
   - Clasificación de herramientas mediante `annotations` (`readOnlyHint`, `destructiveHint`, `idempotentHint`, `openWorldHint`).
3. **Tareas programadas nativas de Muse**: https://www.meta.com/en-gb/help/superintelligence/1484325780075655/
   - Permite crear tareas recurrentes por lenguaje natural (traducidas internamente a expresiones cron de 5 campos) y gestionarlas desde la pestaña **Upcoming (Próximas)** de Muse.

---

## Investigación: Frecuencia mínima admitida por tareas programadas de Muse
- **Shorthand mínimo documentado**: `5m` (cada 5 minutos) en bucles recurrentes de Muse; intervalo predeterminado si se omite: `10m` (10 minutos).
- **Expresiones cron**: soporte interno de 5 campos (`*/5 * * * *`, `0 * * * *`, etc.).
- **Solapamiento**: si una ejecución anterior sigue activa cuando llega la siguiente, la nueva ejecución se **omite** (no se encola).
- **Ciclo de vida**: los bucles recurrentes creados por chat pueden expirar tras **7 días** si no se renuevan.
- **Verificación en cuenta web**: el límite mínimo exacto aplicado por la interfaz web de `muse.ai` debe confirmarse directamente al registrar la tarea en tu espacio **MR AUTOPOST CLOUD** (pestaña *Upcoming*).

---

## Arquitectura de aislamiento y seguridad
- **Servidor MCP aislado**: `src/ai/local-agents/muse-mcp-connector.js` levanta un servidor HTTP independiente en `127.0.0.1:4174` (puerto configurable vía `MR_MUSE_CONNECTOR_PORT`), completamente separado del servidor principal de MR AUTOPOST CLOUD (`127.0.0.1:4173`).
- **Rutas permitidas**: únicamente `/mcp` (autenticado con `Authorization: Bearer <token>` en tiempo constante `timingSafeEqual`) y `/health` (solo estado no sensible). Cualquier otra ruta devuelve `404 MUSE_CONNECTOR_ROUTE_NOT_FOUND`.
- **Cero exposición del servidor principal**: el túnel o proxy HTTPS que apruebes debe apuntar **exclusivamente** a `http://127.0.0.1:4174` (nunca al puerto `4173`).
- **Sin activación pública automática**: el conector permanece estrictamente en `127.0.0.1` hasta que apruebes explícitamente un endpoint HTTPS en la tarjeta de **Muse AI Web** (`publicEndpointApproved: true`).
- **Espacio exclusivo**: todas las herramientas y prompts están restringidos a `MR AUTOPOST CLOUD` (`https://muse.ai/library/artifacts/<tu-espacio>`) y prohíben acceder a conversaciones personales.
- **Preservación de lotes e idempotencia**:
  - Conserva intacta la clave cifrada `local-agents:editorial-batch:v1` en la bóveda local, de modo que el lote actualmente pendiente al 40 % y toda la investigación de YouTube + Gemini ya completada quedan listos para ser reclamados por Muse sin repetir consultas.
  - Los envíos duplicados devuelven `idempotentReplay: true` sin consumir tokens ni relanzar GPT/Claude.

### Herramientas MCP expuestas (4 herramientas de mínimo privilegio)
1. `editorial_list_pending` (`readOnlyHint: true`): lista lotes pendientes tras YouTube Research + Gemini.
2. `editorial_claim_pending` (`idempotentHint: true`): reclama un lote pendiente con lease TTL (15 min) y entrega la investigación de YouTube, propuesta de Gemini y esquema JSON obligatorio.
3. `editorial_submit_result` (`idempotentHint: true`): valida estrictamente la respuesta estructurada de Muse (incluyendo prohibición de `< >` en YouTube), registra el uso y dispara automáticamente `GPT → Claude` en segundo plano.
4. `editorial_batch_status` (`readOnlyHint: true`): consulta el progreso real por etapa (`youtube_research`, `gemini`, `muse`, `gpt`, `claude`).

---

## Estado de verificación real (sin declaraciones prematuras)
- **Suite completa del repositorio (`npm test`)**: **317/317 pruebas aprobadas (0 fallas)**, incluyendo:
  - `test/cloudflare-tunnel-manager.test.js`: Cloudflare apagado por defecto, encendido automático solo cuando Gemini deja trabajo pendiente para Muse, apagado automático al entregar Muse o al pausar/cancelar con drenado de solicitudes activas, recuperación ante desconexiones con apagado por errores prolongados, guardia contra exposición del puerto 4173, verificación HTTP 530 offline y controles UI.
  - `test/muse-mcp-connector.test.js`: servidor HTTP real en `127.0.0.1`, autenticación Bearer `401`/`200`, aislamiento `404`, rotación de token, validación de esquema, idempotencia y flujo completo `YouTube Research → Gemini → Muse (MCP) → GPT → Claude`.
  - Corrección de las 12 pruebas previas fallidas (`premium-v4.test.js`, `selected-channel-ui.test.js` y CSP en `official-analytics.js`).
- **Intercambio real desde la nube de Meta Muse**: **PENDIENTE de configurar tu Named Tunnel y ejecutar `scripts\prueba-real-muse-cloudflare.ps1`**. Por diseño, el sistema mantiene `liveExchangeVerified: false` hasta recibir y validar la primera llamada autenticada real desde tu cuenta de Muse.

---

## Pasos para activar el intercambio real con tu cuenta de Muse (requiere tu aprobación)
1. **Reiniciar MR AUTOPOST CLOUD** (con `06_DETENER.bat` y `04_INICIAR_MR_AUTOPOST.bat`) para que el gateway aislado arranque en `http://127.0.0.1:4174/mcp` conservando tu lote pendiente actual.
2. **Aprobar un túnel HTTPS limitado únicamente al puerto `4174`** (ejemplo: Cloudflare Tunnel `cloudflared tunnel --url http://127.0.0.1:4174` o tu dominio HTTPS apuntando solo a `127.0.0.1:4174`) y registrarlo en la tarjeta de **Muse AI Web** marcando la casilla de aprobación explícita.
3. **Crear el Custom Connector y la Tarea Programada en `MR AUTOPOST CLOUD`**:
   - Copia desde la tarjeta de **Muse AI Web** el prompt del Custom Connector y pégalo una sola vez en `https://muse.ai/library/artifacts/<tu-espacio>`.
   - Entrega el **Bearer Token** únicamente cuando Muse te lo pida en su **Secure Credentials Store**.
   - Copia y activa el prompt de la tarea programada recurrente (`5m` o la frecuencia mínima que admita tu cuenta en `muse.ai`).
4. **Verificación real**: en cuanto Muse ejecute `editorial_claim_pending` y `editorial_submit_result` sobre tu lote actual al 40 %, el aplicativo validará el JSON, cambiará `liveExchangeVerified` a `true` y completará automáticamente **GPT → Claude** en segundo plano.
