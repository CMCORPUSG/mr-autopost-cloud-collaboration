# Diagnóstico de cPanel, solo lectura

No desplegar durante esta fase. Registrar fecha, proveedor, versión de cPanel, PHP, Node si aparece en **Setup Node.js App**, MySQL/MariaDB (`SELECT VERSION()` en base de prueba autorizada), cron disponible, cuotas CPU/RAM/procesos, HTTPS y salida HTTPS. No modificar sitios, bases ni cron existentes.

1. Solicitar al proveedor documentación de límites de proceso, request body, timeout, WAF, proxy y buffering. Pedir confirmación explícita de si una carga puede tocar disco, caché, registros, backups o temporales en cualquier capa. Una respuesta desconocida bloquea streaming por servidor.
2. En un subdominio y cuenta de prueba separados, una vez autorizado, comprobar si Node puede ejecutarse de forma persistente o solo por cron, variables de entorno fuera de `public_html`, puertos/proxy, cookies `Secure`/`HttpOnly`, y callbacks OAuth HTTPS. Registrar capturas de configuración, sin secretos.
3. Comprobar InnoDB, transacciones, `DATETIME(3)`, claves foráneas compuestas, `UPDATE ... ORDER BY ... LIMIT 1`, zona horaria UTC, y dos workers cron simultáneos en una base aislada. La prueba `test/mysql-live.test.js` es un ensayo MySQL 8, no valida automáticamente la versión del hosting.
4. Comprobar desde navegador de prueba si las sesiones oficiales de carga permiten transferencia directa sin exponer tokens permanentes. Si una plataforma exige URL pública de medios, usar paso manual. No realizar pruebas de publicación con cuentas productivas.
5. Medir límites de cron y reanudación de job en una tarea sintética de metadatos. Si no hay cron fiable, mantener programación deshabilitada.

Resultado esperado: una ficha por capacidad con **confirmado**, **rechazado** o **desconocido**, fuente, fecha, versión y evidencia. Nunca convertir `desconocido` en `confirmado`.
