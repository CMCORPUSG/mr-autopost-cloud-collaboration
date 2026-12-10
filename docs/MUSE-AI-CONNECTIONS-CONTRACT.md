# Contrato de Conexiones y Monitoreo para Muse AI — MR AUTOPOST CLOUD

Este documento define el contrato estable entre la capa funcional implementada por Antigravity (`feature/antigravity-final-functional`) y el rediseño visual de Muse AI.

## Principios de separación sin conflictos

1. **CSS aislado:** Toda la estilización del panel inteligente vive en `web/connections-panel.css` con clases prefijadas `.conn-*`. No se modificó `web/styles.css`.
2. **Módulo UI independiente:** La lógica y renderizado del panel inteligente viven en `web/src/connections-panel.js`. Los cambios en `web/src/app.js` se limitan a delegar la vista de conexiones, las acciones del panel y los avisos sin tocar otras pantallas.
3. **Fuente de verdad en el backend:** Ningún LED, estado ni contador es simulado. Todos los valores provienen de `/api/v1/local/connections`.

## Estados canónicos (`ConnectionState`) y mapeo LED

| Estado | LED (`led.color`) | Animación | Encendido (`power`) | Significado real |
|---|---|---|---|---|
| `CONNECTED` | `green` | No | `ON` | Conexión activa y verificada |
| `VERIFYING` | `blue` | Sí (pulso) | `STANDBY` | Verificación en curso |
| `EXPIRING` | `yellow` | No | `ON` | Token próximo a vencer (< 24 h) |
| `INSUFFICIENT_PERMISSIONS` | `yellow` | No | `ON` | Cuenta detectada, pero faltan permisos requeridos |
| `RATE_LIMITED` | `yellow` | No | `ON` | Límite/cuota de API alcanzado (respetando `Retry-After`) |
| `EXPIRED` | `red` | No | `OFF` | Token vencido o inválido (monitoreo suspendido hasta renovar) |
| `DISCONNECTED` | `red` | No | `OFF` | Desconectado manualmente |
| `PROVIDER_UNAVAILABLE` | `red` | No | `OFF` | Proveedor o red inaccesible (backoff exponencial con jitter) |
| `ERROR` | `red` | No | `OFF` | Error de verificación sanitizado |
| `NOT_CONFIGURED` | `gray` | No | `OFF` | Cuenta todavía no configurada |

## Capacidades independientes (`capabilities`)

Muse AI debe renderizar las capacidades de forma separada — una cuenta con `read: "available"` **no** implica `publish: "available"`:

- `auth`: `'none' | 'oauth' | 'token' | 'api_key' | 'pending_official_docs'`
- `read`: `'available' | 'unavailable' | 'unknown'`
- `permissions`: `'verified' | 'partial' | 'missing' | 'unknown'`
- `stats`: `'available' | 'unavailable' | 'unknown' | 'not_applicable'`
- `publish`: `'available' | 'unavailable' | 'blocked_policy' | 'pending_approval' | 'unknown' | 'not_applicable'`
- `refresh`: `'automatic_oauth' | 'manual_reauth' | 'api_key_static' | 'unsupported'`
- `inference`: `'available' | 'model_untested' | 'unavailable' | 'not_applicable'`

Cuando el proveedor no entrega un dato (por ejemplo, `expiresAt` o `permissionsGranted`), el backend devuelve `null` y la UI muestra `N/D`.

## Endpoints oficiales locales (Loopback + CSRF + Origin exacto)

- `GET /api/v1/local/connections?channelId=<id>` — devuelve `ConnectionsOverviewResponse` (ver `contracts/connections.d.ts`).
- `POST /api/v1/local/connections/action` — `{ action, channelId, provider, token?, key?, version?, remember?, model?, confirmed? }`
  - Acciones: `connect`, `verify`, `renew`, `replace`, `disconnect`, `reconnect`, `permissions`, `history`, `revoke`, `test`.
- `POST /api/v1/local/connections/monitor` — `{ intervalMinutes: 1 | 5 | 10 | 15 | 30 | 0, sweepNow?: boolean, channelId?: string }`.
- `GET /api/v1/local/alerts?channelId=<id>&status=all|active|resolved&provider=<p>&severity=<s >`
- `POST /api/v1/local/alerts/clear` — `{ channelId, resolvedTtlMs? }` (limpia únicamente avisos resueltos; los errores activos nunca se ocultan).

## Cómo consolidar con Muse AI

1. Conservar `contracts/connections.d.ts`, `src/core/connection-model.js`, `src/integration/connection-alerts.js`, `src/integration/connection-monitor.js` y `web/src/connections-panel.js`.
2. Muse AI puede reemplazar o sobrescribir las reglas visuales en `web/connections-panel.css` usando los mismos atributos `data-conn-state`, `data-led-color` y clases `.conn-*`.
3. Verificar que los campos de credenciales conserven `autocomplete="new-password" data-lpignore="true" data-1p-ignore="true"` y nunca guarden tokens en `localStorage` ni `sessionStorage`.

## Presentación final del operador
Redes sociales: una tarjeta de ancho completo por fila, orden Facebook, Instagram, YouTube, TikTok. Las capacidades reales se presentan dentro de cada tarjeta. Se elimina de esta pantalla la tabla heredada `Registro de capacidades del backend` y la matriz estática avanzada duplicada. El registro de capacidades, endpoints, contratos y restricciones de publicación permanecen intactos; no convertir lectura en permiso de publicación. Muse debe preservar `.conn-social-stack` durante la consolidación.
