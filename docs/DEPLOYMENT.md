# Despliegue posterior, sujeto a verificación

**No desplegar todavía.** La existencia de cPanel no prueba que soporte Node, cron, streaming sin disco, conexiones salientes, OAuth ni el tamaño de las cargas. Este documento es una lista de compuertas para un despliegue futuro sin tocar otros servicios.

## Reconocimiento de solo lectura

1. Registrar versión de cPanel, sistema, Node disponible, MySQL/MariaDB y límites de procesos/cron. No modificar sitios existentes.
2. Confirmar con el proveedor y una prueba autorizada los límites de proxy, WAF, PHP/Node, tamaño de petición y buffering. Cualquier spool a disco, caché, registro de cuerpo o backup propio bloquea la ruta de streaming.
3. Confirmar HTTPS, subdominio aislado, salida a dominios oficiales, callbacks OAuth, variables de entorno/secretos y tareas cron breves. Verificar política de uso y tráfico.
4. Medir si la transferencia directa oficial evita exponer tokens permanentes y si el navegador puede enviar cada formato sin alojamiento propio.
5. Validar versión SQL del esquema y transacciones InnoDB en una base separada. Ejecutar migración solo después de respaldo de metadatos y prueba de recuperación. Los respaldos nunca incluyen originales multimedia porque no se guardan.

## Instalación futura

- Usar subdominio, directorio, base de datos y usuario de DB exclusivos. No reutilizar el usuario DB ni rutas del sitio existente.
- Compilar la UI fuera del hosting si hace falta y publicar solo archivos estáticos; backend Node solo si cPanel lo soporta formalmente. Mantener `APP_MODE=simulation` y capacidades desactivadas.
- Inyectar desde configuración segura una clave AES-256-GCM de 32 bytes y otra clave HMAC independiente, sin exponerlas en archivos públicos, CI o navegador. Configurar cookies seguras, CSP, CORS estricto, HTTPS y protección CSRF.
- Instalar el cron en modo de un solo proceso corto y verificar lease/reconciliación. No crear un daemon persistente por suposición.
- Registrar solo IDs, códigos de error y estados. Redactar tokens, URLs firmadas y metadatos sensibles. Desactivar registros de cuerpos en web server, WAF, APM y soporte.
- Probar pausa, revocación, expiración de sesión, cuenta incorrecta, carga fallida y cierre de navegador antes de cualquier prueba real.
- Activar cada formato por separado tras revisión de permisos, API, costos, retención y consentimiento. Una prueba de producción necesita permiso del propietario.

Si el hosting no supera las compuertas, mantener la aplicación en simulación y ofrecer flujos manuales oficiales. Una infraestructura separada para metadatos sería una propuesta posterior, sin compra automática.
