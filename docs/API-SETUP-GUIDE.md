# Guía de Configuración de APIs Oficiales — MR AUTOPOST CLOUD

Esta guía documenta la configuración oficial de cada proveedor soportado por MR AUTOPOST CLOUD en modo oficial local (`PRUEBA_OFICIAL.bat`).

## Seguridad y almacenamiento

- Las credenciales se cifran con **AES-256-GCM** usando una clave maestra protegida por **Windows DPAPI (CurrentUser)** en `%LOCALAPPDATA%\MR AUTOPOST CLOUD\credentials\`.
- Nunca se almacenan tokens completos en el navegador ni en logs.
- No se copia ni almacena contenido multimedia adicional (Zero Storage).

---

## 1. Facebook (Meta Graph API)

- **Tipo de autorización:** OAuth oficial / Access Token de Meta Graph API (`v27.0`).
- **Permisos de lectura:** `pages_show_list`, `pages_read_engagement`.
- **Permisos de estadísticas:** `read_insights`.
- **Permisos de publicación (cuando se habilite adaptador productivo):** `pages_manage_posts`.
- **Pasos:**
  1. Abrir [Meta Graph API Explorer](https://developers.facebook.com/tools/explorer/) con tu app oficial.
  2. Seleccionar permisos de lectura y generar el token.
  3. En **Redes sociales → Facebook → Conectar cuenta**, pegar el token y marcar *Recordar token de forma cifrada*.
  4. Usar **Consultar permisos** para verificar permisos concedidos y faltantes.
- **Renovación:** Manual o mediante intercambio oficial de Meta cuando el token caduque (no se promete renovación perpetua).

## 2. Instagram (Meta Instagram Platform)

- **Tipo de autorización:** OAuth oficial / Access Token de Meta Graph API (`v27.0`) vinculado a una Página de Facebook con cuenta profesional de Instagram.
- **Permisos de lectura:** `pages_show_list`, `instagram_basic`.
- **Permisos de estadísticas:** `instagram_manage_insights`.
- **Permisos de publicación:** `instagram_content_publish` (carruseles limitados a 10 imágenes JPEG por la API oficial de Instagram).
- **Pasos:** Mismos pasos que Facebook; la cuenta profesional vinculada (`instagram_business_account`) se detecta automáticamente.

## 3. YouTube (Google OAuth 2.0 + Data API v3)

- **Tipo de autorización:** OAuth 2.0 oficial con `state` de un solo uso y **PKCE (S256)** + `refresh_token` cifrado.
- **Scope actual en modo lectura local:** `https://www.googleapis.com/auth/youtube.readonly`.
- **Scope para subtítulos SRT explícitos:** `https://www.googleapis.com/auth/youtube.force-ssl` (token temporal por acción explícita).
- **Pasos:**
  1. En Google Cloud Console → Credenciales → Cliente OAuth (Aplicación web), añadir `http://127.0.0.1:4173/api/v1/local/oauth/youtube/callback` como URI de redireccionamiento autorizado.
  2. Iniciar con `PRUEBA_OFICIAL.bat`.
  3. En **Redes sociales → YouTube → Conectar cuenta → Conectar con Google (OAuth oficial)**, ingresar `Client ID` y `Client Secret` y completar la autorización.
  4. **Nota sobre proyectos en Testing:** Google puede caducar el `refresh_token` tras 7 días mientras el proyecto esté en estado *Testing*.
  5. **Revocación remota:** Disponible mediante el botón **Revocar en Google** (`POST https://oauth2.googleapis.com/revoke`), diferenciado de **Desconectar local**.

## 4. TikTok (Content Posting API)

- **Estado:** Pendiente de verificación empresarial y auditoría oficial de TikTok.
- **Política:** No se utilizan automatizaciones no autorizadas ni evasión de auditorías. La interfaz mantiene el estado `NOT_CONFIGURED` con aviso explícito de aprobación externa pendiente.

## 5. Proveedores de Inteligencia Artificial (Gemini, GPT, Claude)

- **Tipo de autorización:** API Key oficial por proveedor (no se usan cookies ni sesiones privadas del navegador).
- **Portales oficiales:**
  - Gemini: https://aistudio.google.com/apikey
  - GPT (OpenAI): https://platform.openai.com/api-keys
  - Claude (Anthropic): https://console.anthropic.com/settings/keys
- **Monitoreo sin gasto:** El supervisor automático consulta únicamente el listado de modelos (`/models`) y **nunca** ejecuta inferencia ni consume tokens de generación en reposo.
- **Prueba de inferencia:** Solo bajo consentimiento explícito del usuario (`Probar modelo`) o preparación editorial confirmada con caché anti-duplicados.

## 6. Muse AI

- **Estado:** Condicionado a documentación y endpoint oficial verificable. No se envían credenciales a dominios sin verificar.
- **Contrato de integración visual:** Ver `contracts/connections.d.ts` y `docs/MUSE-AI-CONNECTIONS-CONTRACT.md`.
