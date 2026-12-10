# Requisitos de activación futura de Meta

Sin credenciales ni llamadas reales en esta fase. Cada formato se habilita por separado y solo tras verificar la versión Graph API vigente, permisos, flujo y respuestas en una Page/cuenta profesional de prueba aislada.

1. Crear y configurar una app Meta de prueba y seleccionar el producto/login adecuado. Registrar la combinación Facebook Login for Business o Instagram Login y sus diferencias de permisos; no asumir que son intercambiables.
2. Vincular Page y cuenta profesional de Instagram donde el flujo lo requiera. Comprobar rol/tareas de la Page, verificación de ID remoto, estado de cuenta, Page Publishing Authorization si aplica y límites por cuenta.
3. Solicitar mediante App Review los permisos concretos exigidos por el endpoint y producto elegidos. Para Facebook Reels, revisar Page access token y tareas/alcances de publicación; para Instagram revisar los permisos de content publishing del login seleccionado. Guardar la decisión y evidencia del review, sin tokens.
4. En cuenta de prueba, validar por separado fotos, Reels, portada, subtítulos, campos editoriales, estado del contenedor, cuotas y programación con request/response redactados. Una ruta `image_url` que requiera alojamiento público permanece manual bajo Zero Storage.
5. Registrar en `capability_verifications` plataforma, formato, acción, método de transferencia, versión, fecha, fuente oficial y evidencia antes de habilitar una sola acción. La activación de Audio API o música exige derechos y prueba separada en cuenta aislada.

Fuentes oficiales a revalidar el día de activación: [Instagram Content Publishing](https://developers.facebook.com/documentation/instagram-platform/content-publishing), [Facebook Reels Publishing](https://developers.facebook.com/documentation/video-api/guides/reels-publishing), [Meta App Review](https://developers.facebook.com/docs/resp-plat-initiatives/app-review/introduction). La documentación no sustituye una prueba de capacidad ni la aprobación del propietario.
