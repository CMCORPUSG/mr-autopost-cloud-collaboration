# Estrategia de transferencia sin almacenamiento (Zero Storage) — Meta

Estado: **propuesta para revisión de Codex/GPT**. Basada en documentación oficial leída el 2026-12-01 (Graph API v27.0). Nada probado contra cuentas reales. Complementa `docs/SPEC.md` (sección Zero Storage).

## Hallazgos que condicionan el diseño
1. **Facebook Reels** admite subida de bytes locales (`rupload.facebook.com/video-upload/{id}`, cabeceras `offset` y `file_size`, cuerpo `application/octet-stream`) y reanudación consultando `uploading_phase.bytes_transfered`. La alternativa `file_url` exige URL pública: descartada.
2. **Instagram Reels** admite subida resumible (`upload_type=resumable`, `rupload.facebook.com/ig-api-upload/{container}`). `video_url` y `cover_url` exigen URL pública: descartadas.
3. **Instagram imágenes y carruseles**: solo `image_url` pública. No hay subida de bytes documentada → **sin ruta Zero Storage**.
4. **Facebook fotos**: `POST /{page}/photos` acepta multipart (bytes) con `published=false`; luego `attached_media` en `/feed`. Compatible (límite indicado ~4 MB por foto).
5. La subida a `rupload` exige `Authorization: OAuth {token}`. Por SPEC, **no se expone un token permanente al navegador**. No se documenta CORS para llamadas directas desde el navegador (pendiente de prueba).

## Opciones evaluadas
| Opción | Descripción | Veredicto |
|---|---|---|
| A. Navegador → Meta directo | `fetch` con trozos `Blob.slice` y token en el navegador | **Descartada por defecto**: requiere token en el cliente; CORS no documentado. Solo reconsiderar con token efímero de alcance mínimo si el propietario lo aprueba y una prueba demuestra viabilidad. |
| B. Relevo en memoria por trozos | El navegador envía trozos (`Blob.slice`, p. ej. 4–8 MB) al backend con `offset`; el backend los reenvía a `rupload` con `offset`/`file_size` y los descarta | **Recomendada** para Reels FB/IG y fotos FB. |
| C. URL pública temporal | Alojar el archivo y pasar `file_url`/`video_url`/`image_url` | **Prohibida** (viola Zero Storage, incluso temporal). |
| D. Paso manual oficial | Meta Business Suite (aviso en "Solicitudes") | **Obligatoria** donde no hay ruta A/B: carrusel IG, portada IG personalizada. |

## Opción B: requisitos de implementación (para Codex)
- Ruta de subida **sin buffering a disco**: desactivar almacenamiento temporal de multipart/`multer` en disco, proxies y WAF que acumulen cuerpo en archivo; usar `stream` con *backpressure* y trozos acotados en RAM.
- Un trozo vivo por trabajo; el backend nunca concatena el archivo. Tras cada trozo, confirmar `bytes_transfered` (FB) o reintentar desde el `offset` confirmado.
- El navegador conserva el `File` (referencia del usuario); si se cierra, el trabajo queda `pendiente_transferencia` y no se afirma programado.
- Logs sin cuerpo ni nombres sensibles; sin cachés, backups ni temporales con contenido. Comprobar límites de tamaño de cuerpo, tiempo de petición y `Transfer-Encoding: chunked` del hosting antes de elegir stack (SPEC: validar cPanel/Node).
- Si no se puede garantizar lo anterior en el hosting: **modo manual oficial** para todo.
- SRT, guion y fuentes: se leen en el navegador; el SRT para Facebook se reenvía igual por relevo (≤200K) y nada se persiste.

## Decisión por formato
| Formato | Ruta | Notas |
|---|---|---|
| FB Reel | B (relevo) | Programación con `video_state=SCHEDULED`; confirmar `publish_status=scheduled` antes de marcar "programado remoto". |
| FB fotos (10) | B (multipart por foto) | Fotos sin publicar caducan en ~24 h: crear y publicar/programar en la misma sesión. |
| FB Reel del carrusel | B | Debe cumplir 9:16 y ≤90 s. |
| IG Reel | B (resumible) | Cron propio: crear contenedor, esperar `FINISHED`, publicar antes de creación + 20 h (margen de seguridad de 4 h sobre las 24 h de caducidad; sin espera mínima). Portada: `thumb_offset`. |
| IG Reel del carrusel | B | Igual que IG Reel. |
| IG carrusel (10 imágenes) | **D manual** | La API exige `image_url` pública. |
| IG portada personalizada | **D manual** | `cover_url` pública. |

## Riesgos abiertos
- Desacuerdos entre páginas oficiales (cuotas IG 100 vs 50; ventana FB feed 75 días vs Reels 29; versiones v18/v27). Se adopta el valor más conservador hasta probar.
- CORS y tamaño de trozo aceptado por `rupload`: pendiente de prueba controlada con cuenta de pruebas del propietario.
- SRT en Reels, portada FB, remix, historias y listas: no documentados → "pendiente".

## Contraste con la auditoría independiente de Muse (`origin/feature/audit`, commit ac552fe)
- **Coincide**: IG imágenes/carrusel sin ruta Zero Storage (C1); estados distintos por destino y no mostrar "programado" si el archivo sigue solo en el equipo del usuario (C2); cuota IG 100 vs 50 no se hardcodea, se consulta `content_publishing_limit` (A2); recorte del carrusel según la primera imagen (A2); cron de IG con consulta de estado de contenedor (A5); backend sin tocar bytes preferible (M4).
- **Divergencia a decidir (integrador/propietario)**: Muse propone *bytes del navegador directo a la plataforma, backend solo crea sesiones* (equivale a mi opción A). Yo la dejé como "descartada por defecto" porque `rupload` exige `Authorization: OAuth {token}` y la SPEC prohíbe tokens permanentes en el navegador; mantengo B (relevo en memoria por trozos) como recomendada **hasta que una prueba controlada demuestre CORS y un token efímero aceptable**. Si esa prueba sale bien, A pasa a ser la ruta preferida (menos egress y menos riesgo de spool) y B queda de respaldo.
- Muse advierte que PHP guarda uploads multipart en archivo temporal por defecto: confirma que el relevo debe ser Node con *streams*, nunca PHP multipart.
- **Alineación pendiente en el simulador**: Muse propone nombres de estado adicionales (`programado_remoto_confirmado`, `pendiente_transferencia_asistida`, `manual_oficial`). Hoy `web/src/simulator.js` usa los estados de la SPEC v1.1 más `requiere_accion` para lo manual; se renombrará cuando Codex fije el contrato.
