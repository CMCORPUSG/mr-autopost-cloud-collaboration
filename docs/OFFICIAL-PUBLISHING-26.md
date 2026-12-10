# Issue 26: publicación oficial, alcance y operación

## Estado verificable

Esta rama conecta el botón existente **APROBAR Y PROGRAMAR TODO** con un motor de escritura para YouTube. No se ejecutó ninguna publicación real ni se usaron credenciales reales. Las pruebas de proveedor usan respuestas simuladas; la aceptación externa permanece **NO-GO** hasta una prueba autorizada del propietario. Facebook, Instagram y TikTok permanecen deshabilitados para escritura. No se añadió otro Cronograma.

El servidor de simulación sigue cerrado por defecto. La ruta oficial sólo se crea con `--local-official-publishing`, vault cifrado, MySQL, clave de propietario y secreto de idempotencia. Sólo acepta loopback, origen del mismo servidor, cookie de sesión, CSRF y secreto de propietario introducido al pulsar el botón. No es un mecanismo de identidad multiusuario para cPanel. La contraseña temporal de operación no se persiste en el navegador. Ninguna credencial de plataforma sale del backend.

## Flujo YouTube implementado

1. El Cronograma conserva la fecha, archivo y los dos SRT en el navegador. Antes de aprobar, calcula SHA-256 local del MP4 y exige un canal oficial asociado a la marca, encendido, con OAuth `youtube.upload` y `youtube.force-ssl`. El backend vuelve a consultar `channels.list(mine=true)` para validar el ID exacto.
   El usuario puede editar título y descripción y elegir visibilidad privada, no listada o pública. Esta ruta de **programación pública** sólo se habilita al elegir explícitamente pública; las otras opciones quedan sin envío y requieren flujo manual. También declara si va dirigido a niños y si contiene contenido sintético realista; el backend transmite ambas decisiones en los campos oficiales. Esto responde a la [funcionalidad mínima obligatoria de YouTube](https://developers.google.com/youtube/terms/required-minimum-functionality) y al [recurso de vídeo](https://developers.google.com/youtube/data/reference/rest/v3/videos).
2. Una transacción MySQL crea cada intención con clave HMAC que incluye marca, plataforma, formato, cuenta, bytes, digest y hora UTC. Una repetición idéntica devuelve la fila existente; cambiar el texto aprobado sobre la misma intención produce conflicto. El lote se valida íntegro antes de persistir.
3. `videos.insert` inicia una sesión reanudable con `privacyStatus=private`. El URL de sesión, que puede funcionar como credencial, queda en el vault cifrado. El navegador envía un `File/Blob` nativo al servidor local, que lo reenvía como flujo acotado a Google, sin archivo temporal, caché ni copia en base de datos. El progreso procede del contador de bytes reenviados del servidor y **no** confirma aceptación remota; sólo la respuesta oficial o la consulta de sesión confirma transferencia. Se evita `ReadableStream` en la petición del navegador porque Chrome exige una negociación HTTP/2 que este servidor local HTTP/1 no ofrece; la prueba E2E de Chrome verifica la ruta `File/Blob`.
4. Se consulta la propiedad del vídeo y se cargan los SRT ES+EN con `captions.insert`. Se comprueba que las pistas aparecen en `captions.list`. Después, `videos.update` solicita `status.publishAt` manteniendo privacidad `private`; la respuesta con ID y hora exactos confirma **programación**, no publicación.
5. Un supervisor reclama filas vencidas mediante lease MySQL y consulta `videos.list`. Sólo el estado remoto público del vídeo en el canal correcto pasa a `published_confirmed`. Un timeout de carga o programación deja estado incierto y provoca lectura remota antes de cualquier acción. Nunca hay un segundo `videos.insert` ni un segundo `videos.update` automático tras incertidumbre.

La [clasificación de Shorts](https://support.google.com/youtube/answer/15424877) depende de las reglas de YouTube para vídeo vertical/cuadrado y duración; no existe aquí un endpoint «Shorts» ni se garantiza esa clasificación. Se exigen ES+EN para todos los vídeos de este flujo para cumplir el requisito de Shorts sin depender de una clasificación anticipada. Vídeos con subtítulos ya existentes sólo avanzan si ambas pistas oficiales están sirviendo. Una carga interrumpida puede requerir volver a seleccionar el original: el URL de sesión permanece cifrado y `reconcile-transfer` devuelve el offset oficial. Un error de estado o sesión caducada requiere revisión manual; nunca se interpreta como ausencia remota.

Fuentes oficiales: [videos.insert](https://developers.google.com/youtube/v3/docs/videos/insert), [protocolo reanudable](https://developers.google.com/youtube/v3/guides/using_resumable_upload_protocol), [videos.update y publishAt](https://developers.google.com/youtube/v3/docs/videos/update), [captions.insert](https://developers.google.com/youtube/v3/docs/captions/insert), [videos.list](https://developers.google.com/youtube/v3/docs/videos/list).

## Capacidades y puertas

| Plataforma y formato | Ruta oficial conocida | Implementación en esta rama | Estado |
| --- | --- | --- | --- |
| YouTube vídeo y posible Short | Carga reanudable; `publishAt` nativo sobre vídeo privado | Contrato, OAuth, transferencia, SRT, programación y conciliación con mocks | **NO-GO externo** hasta prueba real autorizada, cuota y canal validados |
| Facebook Reel | API de Reels de Página, carga y programación nativa si cuenta/app elegibles | Sin adaptador de escritura | **NO-GO** |
| Facebook vídeo/foto | APIs de vídeos/fotos de Página; programación según formato y requisitos | Sin adaptador de escritura | **NO-GO** |
| Instagram Reel | Contenedor y `media_publish`; publicación futura requiere ejecución local | Sin adaptador ni servicio cron apto para alojamiento | **NO-GO** |
| Instagram carrusel | Contenedores con URL pública para imágenes | Incompatible actualmente con cero almacenamiento multimedia propio y sin host autorizado | **NO-GO**, paso manual |
| TikTok vídeo/foto | Content Posting API, alcance y revisión específicos; fotos por URL pública | Sin autorización/eligibilidad verificada ni adaptador | **NO-GO** |

Fuentes: [Facebook Reels](https://developers.facebook.com/documentation/video-api/guides/reels-publishing), [Facebook Page videos](https://developers.facebook.com/docs/graph-api/reference/page/videos/), [Facebook Page photos](https://developers.facebook.com/docs/graph-api/reference/page/photos/), [Instagram Content Publishing](https://developers.facebook.com/documentation/instagram-platform/content-publishing), [TikTok Content Posting API](https://developers.tiktok.com/docs/en/content-posting-api-get-started). Las capacidades, permisos, versiones y límites efectivos se revalidan en la app y cuenta oficiales antes de habilitar cada formato; una cuenta legible no es una cuenta publicadora. Los errores 401/403/429 y de cuota bloquean la mutación, sin reintentos ciegos. No se fija una cuota supuesta para el proyecto.

## Datos persistidos y recuperación

`003_official_publishing.sql` agrega `official_publications` y `official_publication_events`. Sólo guardan ID de marca/cuenta, SHA-256, tamaño, texto **final aprobado**, horario, estados, identificadores y evidencia oficial. No guardan vídeo, foto, SRT, guion ni bytes temporales. El URL reanudable se guarda únicamente dentro del vault AES existente. La transferencia en curso ocupa memoria limitada por el streaming de Node y de la API, no disco. Logs no incluyen tokens, contenido original ni URL de sesión.

Estados: `approved` → `transfer_uncertain` → `transferred` → `captions_verified` → `schedule_uncertain` → `remote_scheduled` → `published_confirmed`. `action_required` detiene casos definitivos o no conciliables. `transfer_uncertain` y `schedule_uncertain` son intenciones conservadoras, no éxito. El supervisor recupera leases vencidos en MySQL, consulta estado remoto y no repite una mutación. Si la API informa que un horario no quedó aceptado, requiere intervención humana. La cancelación desde el mismo Cronograma aborta la transferencia en el navegador; la operación remota se concilia antes de reanudar. No se elimina credencial alguna.

## Diagnóstico local sin publicar

1. Confirmar Node ≥22, MySQL/MariaDB compatible con InnoDB y `DATETIME(3)`, vault AES existente, acceso saliente HTTPS oficial y ejecución persistente de Node. No suponer que cPanel permite procesos continuos o cron: verificar con el proveedor antes de migrar.
2. Ejecutar migración `src/persistence/mysql/003_official_publishing.sql` en la **base de pruebas** después de la fundación. En CI se comprueba en MySQL 8 y MariaDB 10.11. Copiar sólo un respaldo de metadatos, jamás archivos originales.
3. Proveer por un mecanismo seguro las variables `MR_VAULT_PATH`, `MR_VAULT_KEY`, `MYSQL_URL`, `MR_PUBLISH_OWNER_SECRET` (aleatorio, ≥32 caracteres) y `MR_PUBLISH_HMAC_KEY` (independiente, ≥32 caracteres). No escribirlas en scripts versionados, URL, frontend o logs. Reautorizar Google para obtener `youtube.force-ssl` si la conexión previa sólo tenía lectura/carga.
4. Con un entorno aislado y datos de prueba, iniciar `node src/integration/simulation-http.js --simulation --local-account-check --local-official-publishing`. Escucha únicamente `127.0.0.1`. Verificar `GET /api/v1/local/publishing/availability`; el servidor sin flag responde `enabled:false`. Sin clic y secreto de propietario, no hay mutaciones. Ninguna prueba de esta rama utiliza tokens reales.
5. Para el primer ensayo real, el propietario debe aprobar explícitamente cuenta, texto, fecha, vídeo y SRT. Probar primero con un vídeo privado de ensayo y comprobar en la interfaz oficial la sesión/carga, subtítulos, programación y publicación; comparar IDs y hora contra el ledger. Registrar evidencia sin token ni medio. Esta acción **no se realizó** en el PR.

## Camino a cPanel sin afectar otros servicios

1. Inventariar versión Node, MySQL/MariaDB, salida HTTPS, límites de memoria, tamaño máximo de request, proxy de streaming, tiempo máximo de request, tareas cron y soporte para reinicio de aplicación. Obtener evidencias del panel/proveedor, no suponerlas.
2. Crear app, base, usuario y rutas dedicadas; no modificar DocumentRoot, cron, PHP ni bases de otros servicios. Instalar sólo dependencias del repositorio aprobado y migrar metadatos en copia aislada.
3. Sustituir la puerta de propietario local por autenticación web real con sesiones de usuario/roles y HTTPS. El servidor actual exige loopback y **no** constituye despliegue cPanel listo. Configurar cifrado de vault y rotación segura; no exponer puerto, secreto ni archivos de vault en el directorio público.
4. Verificar que el proxy permite transferencia de vídeo por streaming sin buffering en disco, y que el proceso/cron puede ejecutar el supervisor durante 24 horas. Si no puede, conservar flujo manual de publicación y marcar NO-GO automático.
5. Validar aprobación de app, OAuth, permisos de escritura, cuota y tasa del proyecto con una cuenta de ensayo. Sólo después de pruebas y aprobación explícita del propietario habilitar un destino cada vez. Mantener apagados Meta/TikTok hasta sus propios adaptadores y pruebas.

## Riesgos y pendientes

- **P0**: falta prueba oficial con cuenta real y consentimiento del propietario; todos los resultados actuales son mocks. El endpoint YouTube y las respuestas pueden variar por configuración/cupo real.
- **P0**: autenticación local por secreto no sirve como autorización multiusuario de producción; implantar sesiones y roles antes de exponer fuera de loopback.
- **P0**: cPanel puede bufferizar peticiones o no ejecutar Node persistente; medirlo antes de desplegar. Si escribe temporales, este flujo queda prohibido.
- **P1**: Meta, Instagram y TikTok no tienen adaptadores de escritura en este PR. Coordinar contratos con Claude (Cronograma/Meta) y Antigravity (cuentas/vault) mediante revisión de PR; no activar UI hasta evidencias oficiales.
- **P1**: el navegador debe conservar el original abierto para completar/reanudar; si se cierra, el operador lo vuelve a seleccionar y verifica su digest. No se guarda una copia propia para trabajos desatendidos.
- **P1**: las cuotas efectivas, revisión de la aplicación y posibles cargos de otras API se verifican externamente; ningún plan PRO se trata como API gratuita.
