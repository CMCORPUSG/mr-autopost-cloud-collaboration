# Conexiones Oficiales de Agentes IA Locales — MR AUTOPOST CLOUD

MR AUTOPOST CLOUD integra cuatro agentes IA locales mediante sus mecanismos oficiales, utilizando únicamente las cuentas personales y suscripciones existentes del propietario (**cero costo adicional** y **sin fallback automático a API de pago**):

1. **GPT — OpenAI Codex CLI / App Server (`codex app-server --listen stdio://`)**
   - Protocolo: JSON-RPC sobre `stdio` con `forced_login_method="chatgpt"` y `sandbox="read-only"`.
   - Elimina variables de API pagada (`OPENAI_API_KEY`, `CODEX_API_KEY`).
   - Lee identidad (`account/read`), modelos (`model/list`), cuotas reales (`account/rateLimits/read`), inicio de sesión oficial (`account/login/start`) y cierre (`account/logout`).
   - Conserva además la integración local oficial `Sign in with ChatGPT` (`/api/v1/local/oauth/chatgpt`).

2. **Claude — Claude Code / Claude Agent SDK (`claude`)**
   - Autenticación oficial mediante cuenta personal (`claude auth status`, `claude auth login`, `claude auth logout`).
   - Elimina variables de API pagada (`ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN`, Bedrock/Vertex/Foundry).
   - Ejecución editorial aislada con cero herramientas (`--tools "" --strict-mcp-config --setting-sources "" --no-session-persistence --permission-mode default --permission-prompts none --max-turns 1`).

3. **Gemini — Google Antigravity CLI / ACP (`agy_acp_server`)**
   - Protocolo ACP oficial sobre `stdio` (`initialize`, `authenticate` con `oauth-personal`, `session/new`, `session/prompt`, `session/cancel`).
   - Reutiliza instalaciones oficiales existentes (incluso en `C:`), usando su propio `GEMINI_HOME` aislado dentro de `%LOCALAPPDATA%\MR AUTOPOST CLOUD\local-agents\antigravity` sin leer ni copiar tokens o cookies de clientes ajenos.
   - Rechaza cualquier solicitud de permisos/herramientas (`session/request_permission` → `cancelled`).

4. **Muse — Meta Muse Code CLI / MSP (`muse`)**
   - Protocolo MSP oficial sobre `stdio` (`muse serve --disable-shell --disable-write --no-session-log`, `muse login`, `muse logout`, `muse usage`).
   - Distingue explícitamente el portal personal del propietario (`https://muse.ai/`) del plan/elegibilidad de Meta Muse Code (`https://dev.meta.ai/docs/muse-code`).
   - Nunca contrata un plan adicional ni habilita facturación automática.

## Reglas de seguridad y consenso editorial

- Ningún agente muestra `ON` por abrir una web o instalar un binario; solo tras verificación real de sesión y elegibilidad.
- La modalidad de **4 agentes** es obligatoria por defecto en el motor de consenso editorial. Si alguno falla o falta, se bloquea y muestra el motivo exacto junto a opciones de recuperación (`Instalar`, `Iniciar sesión`, `Reconectar`, `Cambiar cuenta`, `Verificar conexión`).
- Continuar con menos de 4 agentes requiere autorización explícita del propietario (`allowPartialAgents: true` + `partialConsentConfirmed: true`).
- Todas las credenciales sociales (Facebook nativo, Zernio Instagram/TikTok, YouTube OAuth) y la clave HMAC de idempotencia permanecen cifradas en la bóveda DPAPI (`%LOCALAPPDATA%\MR AUTOPOST CLOUD\credentials`).
