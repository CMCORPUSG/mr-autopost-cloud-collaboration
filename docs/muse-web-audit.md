# Auditoría de Seguridad, Licencias y Cumplimiento — Muse AI Web en MR AUTOPOST CLOUD

Fecha de auditoría: 2026-12-08  
Rama: `feature/multichannel-hybrid-zero-cost`  
Portal evaluado: `https://muse.ai/`  
Condiciones oficiales verificadas: `https://muse.ai/terms` (*Condiciones del servicio complementarias de Muse*, vigente a partir del 17 de noviembre de 2026).

---

## 1. Resumen ejecutivo

Ninguno de los puentes no oficiales auditados cumple simultáneamente las condiciones legales de Meta (`https://muse.ai/terms`) y los requisitos obligatorios de seguridad de MR AUTOPOST CLOUD (cero exportación de cookies/tokens, cero evasión de controles de automatización, cero proxies inversos de protocolos privados y cero riesgo para la cuenta personal y su saldo promocional).

Por otra parte, los canales programáticos oficiales de Meta (`Meta Muse Code CLI` en `dev.meta.ai/docs/muse-code` y `Meta Model API` en `api.meta.ai`) requieren habilitar facturación / método de pago, mientras que `facebookincubator/muse-gadget-sdk` es exclusivamente para dispositivos físicos y `platform.muse.ai/docs` está diseñado para conectores entrantes invocados *por* Muse, no para invocar la cuenta personal web desde un flujo editorial externo.

En consecuencia, se implementó **Muse AI Web — Modo Asistido Autorizado** mediante el adaptador independiente `src/ai/local-agents/muse-web-adapter.js` y el runtime local `<projectRoot>\.runtime\agents\muse-web` (reutilizando Node.js y el navegador ya instalado en Windows 11, sin descargas de terceros, sin tarjeta bancaria y sin tocar Sloth ni las conexiones existentes de GPT, Gemini y Claude).

---

## 2. Matriz de auditoría de repositorios y documentación

| Fuente | Licencia | Tecnología | Última actividad verificada | Hallazgos de código y seguridad | Decisión |
| --- | --- | --- | --- | --- | --- |
| `duclm1x1/Muse-Chat-MCP` | MIT | Node.js + `playwright-core` + `@modelcontextprotocol/sdk` | 2026-09-30 (96 ★) | `muse-driver.mjs` lanza Chrome con `ignoreDefaultArgs: ['--enable-automation']` y `--disable-blink-features=AutomationControlled` (evasión de detección), consulta el endpoint privado no documentado `POST /api/auth/check`, lee selectores internos extraídos por ingeniería inversa (`[data-hatch-composer-root]`, `[data-lexical-editor="true"]`) y permite adjuntarse a `--remote-debugging-port=9222`. | **Rechazado** (evasión de detección + automatización no autorizada de `muse.ai`, riesgo para la cuenta personal). |
| `muoiplus/muse-chat-mcp` | MIT | Node.js | 2026-09-30 (1 ★) | Copia/fork idéntica de `duclm1x1/Muse-Chat-MCP` (misma marca de tiempo y archivos). Mismos hallazgos de seguridad y cumplimiento. | **Rechazado**. |
| `JohnWangggg/magpie-muse-web` | MIT | Node.js / Bun + CDP | 2026-12-08 (50 ★) | `engine/browser.mjs` y `engine/muse.mjs` **exportan y restauran cookies del navegador por CDP** (*"Cookies go in and out through CDP"*), reinyectan cookies en llamadas HTTP privadas a `/api/session` y lanzan ventanas ocultas fuera de pantalla (*"hidden: a real window placed off-screen, for sites that treat headless differently"*). | **Rechazado** (viola directamente "no exportar cookies ni tokens del navegador" y evasión). |
| `DaBinBinah/muse-bridge` | MIT | Python (`fastapi`, `httpx[socks]`, `websockets`) | 2026-11-20 (45 ★) | Proxy inverso (`muse2api`) en Python que replica protocolos privados de `muse.ai` mediante cookies/tokens exportados y añade un runtime Python ajeno a Node.js. | **Rechazado** (proxy inverso, protocolos privados, exportación de sesión y dependencia extra). |
| `facebookincubator/muse-gadget-sdk` | Apache-2.0 | Firmware/SDK (ESP32, Linux, Android, iOS, Zephyr) | 2026-12-08 (3059 ★) | Repositorio oficial de Meta, seguro y mantenido, pero orientado exclusivamente a hardware físico / gadgets conectados a Muse. No expone API de chat editorial web. | **No aplica** para flujo editorial web. |
| `platform.muse.ai/docs` | Oficial Meta | Muse Connector Platform (REST / MCP + OAuth PKCE) | Vigente | Documentación oficial para crear conectores que **Muse invoca hacia servicios externos**. No ofrece API saliente para consumir el saldo promocional de la cuenta personal web `muse.ai`. | **No aplica** para inferencia saliente gratuita. |
| Meta Muse Code (`dev.meta.ai/docs/muse-code`) | Oficial Meta | CLI / MSP JSON-RPC | Vigente | Canal oficial, pero requiere suscripción / método de pago independiente de `muse.ai`. | **Descartado por política cero costo / sin tarjeta**. |

---

## 3. Bloqueo exacto del proveedor documentado

De la inspección directa de `https://muse.ai/terms` (vigente desde el 17 de noviembre de 2026):

1. El uso de Muse queda sujeto a las *Condiciones del servicio complementarias de Muse*, las *Condiciones del servicio de Meta* y las *Condiciones del servicio de Meta AI*.
2. Las cláusulas de **Restricciones** prohíben expresamente:
   - Interactuar con el servicio sin autorización mediante **medios automatizados** (*"actividades cuyo fin es interferir con el Servicio o interactuar con él sin autorización (por ejemplo, por medios automatizados)"*).
   - **Ocultar la naturaleza automatizada** de acciones encadenadas (*"Encadene o secuencie acciones automatizadas en diferentes sistemas o plataformas de un modo diseñado para ocultar la naturaleza automatizada de dichas acciones"*).
   - Aplicar **ingeniería inversa** a Muse o a cualquiera de sus partes.
3. No existe hoy una API OAuth gratuita oficial de Meta para consultar nombre/correo, modelo o saldo promocional de `muse.ai` ni para ejecutar turnos automáticos contra el bono promocional de 1.000 millones de tokens sin facturación.

---

## 4. Solución implementada: Muse AI Web (Modo Asistido Autorizado)

- **Adaptador independiente:** `src/ai/local-agents/muse-web-adapter.js`
- **Runtime local del proyecto:** `<projectRoot>\.runtime\agents\muse-web` (`manifest.json` + `open-muse-portal.mjs`), sin duplicar Node.js ni Chrome/Edge y sin modificar Sloth.
- **Seguridad verificable:**
  - No almacena contraseñas.
  - No lee ni exporta cookies ni tokens del navegador.
  - No usa proxies externos ni expone puertos a Internet (solo `127.0.0.1`).
  - No evade CAPTCHA ni MFA: el propietario inicia sesión manualmente en `https://muse.ai/`.
  - No inventa nombres, correos, planes, modelos, cuotas ni saldo promocional; distingue explícitamente datos no expuestos por el proveedor frente a observaciones declaradas manualmente desde el portal.
  - Detecta sesiones expiradas (`MUSE_WEB_SESSION_EXPIRED`), portal inaccesible (`MUSE_WEB_UNREACHABLE`) y cuota agotada (`QUOTA_EXHAUSTED`), deteniendo la ejecución de forma transparente.
- **Arquitectura editorial definitiva preservada:**
  `YouTube Research → Gemini (obligatorio) → Muse AI Web (creatividad asistida) → GPT (SEO, títulos, descripciones, hashtags) → Claude (revisión editorial final) → Cronograma inteligente`.
  - Una sola intervención por agente y pieza.
  - Ejecución estrictamente secuencial (nunca en paralelo).
  - Si Gemini falla, el flujo se detiene inmediatamente.
  - Si Muse AI Web no está conectado, expira o falla, el flujo se bloquea de forma transparente y nunca omite Muse silenciosamente.
  - Al pausar en `awaiting_muse_assisted`, se conserva el resultado de Gemini en memoria de sesión para que, al pegar la respuesta real de Muse AI Web, el motor continúe directamente con GPT y Claude **sin repetir el turno de Gemini**.

---

## 5. Motor IA en segundo plano y cola persistente por lotes

Verificación adicional sobre API oficial para el saldo promocional (2026-12-08):
- El saldo promocional de 1.000 millones de tokens corresponde exclusivamente a la cuenta personal de consumidor en `https://muse.ai/`.
- La API programática oficial `Meta Model API` (`https://api.meta.ai/v1`, gestionada desde `dev.meta.ai`) utiliza claves de desarrollador independientes (`LLM_...`) con facturación separada, y **no permite** consumir el bono promocional web sin tarjeta.
- Por consiguiente, **no existe un mecanismo oficial autorizado sin costo para intercambiar prompts de forma automática contra el saldo promocional web**, y MR AUTOPOST CLOUD **no simula** una conexión automática.

Para minimizar al máximo las intervenciones del propietario sin infringir las condiciones de Meta ni tocar el escritorio/cursor/portapapeles automáticamente, se implementó `src/ai/local-agents/editorial-batch-queue.js`:
- **Procesamiento por lotes en segundo plano** (`POST /api/v1/local/agents/batch`, `GET /api/v1/local/agents/batch`): procesa automáticamente `YouTube Research → Gemini` para **todas las piezas del lote** en segundo plano sin bloquear el navegador ni robar el foco.
- **Una sola intervención consolidada para Muse AI Web:** agrupa todas las piezas listas tras Gemini en un único bloque JSON consolidado (`museBatchHandoff`), reduciendo $N$ interrupciones a **1 sola intervención por lote**.
- **Continuidad automática mientras Muse espera:** si se envía una respuesta parcial o total de Muse, `GPT → Claude` procesan de inmediato en segundo plano cada pieza validada mientras cualquier pieza pendiente sigue esperando intervención.
- **Cola persistente, caché por huella SHA-256 y recuperación:** persiste el progreso de cada etapa en la bóveda local cifrada (cero multimedia, cero contraseñas, cero cookies). Soporta **Pausa**, **Reanudación**, **Cancelación**, **Reintentar fallidos** y **cero repetición de consultas ya completadas** (cero tokens desperdiciados).
- **Progreso individual por IA y notificaciones discretas:** barra de progreso individual para `YouTube Research`, `Gemini`, `Muse AI Web`, `GPT` y `Claude`, y aviso discreto no intrusivo cuando Muse requiere intervención o al completar el lote.

---

## 6. Espacio de trabajo Muse AI y auditoría de Artefactos / Conectores oficiales

- **Espacio exclusivo configurado:** `https://muse.ai/library/artifacts/<tu-espacio>` (editable en la tarjeta **Muse AI Web** bajo la configuración **Espacio de trabajo Muse AI**, con validación estricta a URLs `https://muse.ai/...`).
- **Verificación técnica realizada (2026-12-08):**
  - `GET https://muse.ai/library/artifacts/<tu-espacio>` sin credenciales devuelve **`HTTP 401 No autorizado`**, confirmando que los artefactos de Muse son espacios privados autenticados por sesión de usuario y no endpoints API públicos ni webhooks salientes.
  - `https://platform.muse.ai/docs` (`HTTP 200`) documenta el **Muse Connector Platform**, que exige un servidor HTTPS públicamente accesible en Internet + OAuth 2.0 PKCE + revisión de Meta para que **Muse invoque herramientas externas** durante una conversación. No permite que un aplicativo local (`127.0.0.1`, sin puertos expuestos a Internet) envíe prompts y recupere respuestas automáticamente contra un artefacto personal usando el saldo promocional.
- **Aislamiento garantizado:**
  - Toda interacción editorial (inicio de sesión, pruebas cortas y lotes consolidados) se dirige **exclusivamente** a la URL registrada en **Espacio de trabajo Muse AI**.
  - Cada bloque editorial incluye cabecera de conversación independiente por canal y lote (`MR AUTOPOST · <channelId> · Lote <batchId>`).
  - MR AUTOPOST CLOUD **nunca accede a tus conversaciones personales** de Muse AI.


