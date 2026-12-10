# MR AUTOPOST CLOUD — candidato de simulación LOCAL

**NO-GO para producción.** Sin credenciales, OAuth real, publicaciones, persistencia productiva ni llamadas pagadas. El servidor solo escucha en localhost, con sesión demo. No exponerlo a internet, cPanel, proxy público o túnel.

1. Descargar el artefacto de CI `local-simulation-candidate` y extraer el ZIP interno.
2. Verificar su SHA-256 contra el archivo .sha256 que acompaña al ZIP; ejecutar VERIFICAR.bat. Requiere Node.js >=22 previamente instalado; no instala herramientas del sistema ni usa npm para servir la demo.
3. INSTALAR.bat copia el paquete limpio a la carpeta de instalación elegida (por ejemplo `<projectRoot>`), nunca sobrescribe una instalación diferente.
4. En esa ubicación, INICIAR.bat abre http://127.0.0.1:4173. En IA, ejecutar el piloto editorial de canal ficticio.
5. DETENER.bat detiene exclusivamente el proceso propio verificado. Los datos demo en memoria desaparecen al detenerlo.

Los scripts están preparados para Windows PowerShell 5.1; su ejecución real en Windows aún requiere validación. No poner archivos reales ni secretos en la demo. Los datos originales no se modifican.

El modo CLOUD sigue bloqueado: se necesita autenticación real, MariaDB, OAuth oficial, pruebas de transferencia, permisos y confirmación de el proveedor de hosting.

## Prueba oficial local opcional
Detener primero la demo con DETENER.bat. Desde la raíz del paquete: `powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\local-demo.ps1 -Action StartOfficial`. Este modo habilita únicamente verificación de cuentas y carga explícita de SRT en un video YouTube existente del canal autorizado. Usa un token temporal con youtube.force-ssl, ID del canal y video, y confirma. No persistir token ni archivos, no publicar video, no exponer el puerto. El modo INICIAR.bat habitual sigue siendo simulación. No se ha validado con cuentas reales.

También puedes iniciar el modo oficial local con `PRUEBA_OFICIAL.bat`. Si ya hay una demo ejecutándose, utiliza primero `DETENER.bat`. No se cambia automáticamente de modo ni se habilita publicación general.

## Tokens y avisos de conexión
Meta: Graph API Explorer, app propia, token de usuario con pages_show_list, pages_read_engagement e instagram_basic para detección de cuenta vinculada; permisos de publicación separados. YouTube: OAuth 2.0 Playground con credenciales propias y callback temporal autorizado, scope youtube.readonly; no API key. Los avisos de conexión se agrupan por red y canal, se eliminan al resolverlos o después de 24 h (al consultar), y se pueden limpiar manualmente sin ocultar validaciones activas. No se guardan tokens ni respuestas sensibles.

## Prueba local de proveedores IA
En modo oficial local (`--local-account-check`), AI Command Center permite abrir la cuenta oficial, introducir API Key, verificar el listado de modelos, desconectar y ejecutar una prueba ficticia explícita de un modelo. La clave se cifra en memoria del servidor, asociada a la sesión demo (30 minutos), nunca se devuelve ni persiste. No se conecta la suscripción de chat mediante cookies, no se inicia análisis editorial real ni entrenamiento, no se generan llamadas sin acción explícita. Prueba de modelo puede facturarse por el proveedor. Muse condicionado a documentación oficial. No exponer este servidor a Internet.

## Recordar conexiones en Windows
`PRUEBA_OFICIAL.bat` crea un almacén cifrado de credenciales bajo `%LOCALAPPDATA%\MR AUTOPOST CLOUD\credentials`, con clave maestra protegida por Windows DPAPI del usuario actual. No guarda videos, SRT, guiones ni imágenes. Las claves API verificadas se recuperan en el siguiente arranque; una cuenta social puede recordar su token y volver a verificarlo sin pegarlo. La opción Desconectar elimina la credencial local, no revoca permisos remotos. Los tokens de acceso siguen venciendo; no hay refresh OAuth automático. No copiar los archivos DPAPI a otro usuario/PC. Arranque manual sin almacén sigue siendo temporal. No exponer el servidor a la red.

## YouTube OAuth local (lectura)
Con `PRUEBA_OFICIAL.bat`, en Google Cloud abre tu cliente OAuth de tipo Aplicación web y añade `http://127.0.0.1:4173/api/v1/local/oauth/youtube/callback` a URI de redireccionamiento, sin eliminar la URI del dominio. En Redes sociales > YouTube > Verificar cuenta > Conectar con Google (OAuth), pega Client ID y Client Secret, pulsa Iniciar sesión con Google y autoriza el scope youtube.readonly. Cierra la ventana de retorno, Actualizar cuentas y Verificar conexión. El refresh token y el cliente se cifran en el almacén local; la renovación ocurre al verificar, no en reposo. Si el proyecto está en modo Testing, Google puede caducar el refresh token después de 7 días. No concede permisos de subida ni publicación. Si la aplicación existente no permite ese redirect, usa la alternativa temporal. Prueba real de consentimiento aún pendiente.

## Perfiles editoriales locales
En PRUEBA_OFICIAL.bat > Canales, Editar canal o Configurar canal permite guardar nombre y temática cifrados; Conectar redes abre el panel de conexiones del mismo ID interno. Las cuentas detectadas se muestran con su ID y nombre; no se convierten en destinos productivos ni se habilitan estadísticas históricas. Los identificadores existentes y las credenciales quedan intactos. Los diez espacios existentes son locales; no constituyen autenticación multiusuario.
