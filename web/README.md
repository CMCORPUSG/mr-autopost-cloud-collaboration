# Interfaz web — MR AUTOPOST CLOUD

Interfaz en español (JavaScript ESM sin dependencias ni compilación), responsive, oscuro/claro, en **modo simulación**. Es la única aplicación web del repositorio: se sirve con el servidor de simulación de `src/integration` y consulta su API del mismo origen. No usa credenciales reales ni publica.

## Ejecutar
```powershell
cd ..                      # raíz del repositorio
npm ci
npm test                   # núcleo + contratos + UI + extremo a extremo (MySQL solo con MYSQL_TEST_URL)
npm run serve:simulation   # http://127.0.0.1:4173 (solo loopback; PORT=4180 para otro puerto)
```
Requiere Node ≥ 22. En *Carga de expedientes* usa una carpeta real o "Usar expediente de ejemplo", marca la aprobación y pulsa **Simular plan**. Con el ejemplo no hay archivos: las huellas son sintéticas y no representan transferencias.

## Estructura
| Archivo | Rol |
|---|---|
| `src/app.js` | 13 pantallas, estado por canal en memoria y sincronización con el backend. |
| `src/integration-client.js` | Cliente de `contracts/simulation-http.d.ts`: sesión + CSRF, simulaciones, pausa, canales, capacidades, publicaciones y offsets de transferencia simulada. Configurable (`configureClient`) para probarlo contra el servidor real. Única pieza que usa red. |
| `src/recognizer.js`, `src/srt.js` | Reconocimiento por nombre y validación de SRT en memoria (solo incidencias). |
| `src/sha256.js`, `src/manifest.js`, `src/hash-worker.js` | SHA-256 incremental por trozos (`Blob.slice`), en un Web Worker con respaldo en el hilo principal; digest de carrusel v1 (`carouselDigest`); `planChunks` reanudable. |
| `src/mp4probe.js` | Inspección ligera del MP4 (cabeceras y `moov`, sin blob URL ni recodificar) contra los perfiles oficiales de Facebook/Instagram Reel. |
| `src/simulator.js` | Plan local por destino (`ruta`, bloqueo por MP4, calendario Lima, ventanas IG/FB). **No decide estados**: el backend es la fuente de verdad. |
| `src/errors-es.js` | Códigos de error del backend → mensajes en español. |
| `src/capabilities.js` | Fuente de la matriz de capacidades y permisos (`docs/meta/*.md` se genera con `npm run docs`). |
| `src/components.js`, `src/data.js` | Componentes y datos ficticios. |

## Cómo se reparten las decisiones
- **Backend** (`src/integration`, `src/core`): estado de cada publicación, bloqueos, clave HMAC de idempotencia, pausa, registro de capacidades (cerrado), offsets de transferencia simulada.
- **UI**: reconoce y valida la carpeta, calcula huellas, inspecciona los MP4, pide aprobación/consentimiento y muestra lo que dice el backend. Los trabajos que el MP4 ya bloquea (`blocked`) o deja sin verificar (`action_required`) no se envían: el servidor no conoce el MP4.
- Ninguna acción confirma transferencia ni publicación (`remoteAction: none`). La transferencia simulada solo cuenta bytes.

## Pruebas (`web/tests`, ejecutadas por `npm test` en la raíz)
- `integration-e2e.test.mjs`: la UI contra el **servidor real** de simulación (sesión/CSRF, estados, idempotencia por contenido, cuentas ajenas, pausa, historial, offsets, archivos servidos).
- `phase3.test.mjs`, `contract.test.mjs`: contrato con el núcleo (estados, transiciones, HMAC, ventana IG). `REQUIRE_CODEX_CORE=1` hace que fallen en vez de omitirse si falta `src/core`.
- `gpt-decisions.test.mjs`: digest de carrusel v1 (fixture común `tests/fixtures/carousel-digest-v1.json`), holgura IG, MP4 por perfil, rutas.
- `core.test.mjs`: reconocimiento, SRT, plan, cuotas, XSS, CSP y ausencia de persistencia.

## Límites conocidos
- Sin pruebas con cuentas, tokens ni archivos reales de Meta; las matrices salen de documentación oficial (`docs/meta/`).
- Las capacidades del backend están cerradas: todos los destinos muestran bloqueo `CAPABILITY_DISABLED` hasta verificar versión de API y fecha.
- La holgura de Instagram (15 min) es una estimación; la ruta "relevo en memoria" está pendiente de demostrar sin spool a disco.
- Sin pruebas automatizadas de UI en navegador ni auditoría WCAG.
