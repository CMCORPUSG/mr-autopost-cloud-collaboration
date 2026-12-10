# Secuencia posterior hacia producción

Estado actual: **NO-GO**. No ejecutar estos pasos durante la integración.

1. Aprobar arquitectura y hosting tras completar `CPANEL_DIAGNOSTIC.md`. Reservar subdominio, base y usuario exclusivos; verificar que otros servicios no comparten rutas, cron ni permisos. Si falta capacidad, proponer infraestructura separada para metadatos antes de cualquier gasto.
2. Completar autenticación persistente y recuperación, OAuth oficial por cuenta, cifrado con claves fuera de Git/DB, rotación, revocación, CSRF y auditoría sin secretos. Probar aislamiento entre diez canales y usuarios.
3. Validar Zero Storage de punta a punta por formato: navegador a sesión directa oficial, o streaming acotado en memoria solo con evidencia de que proxy, runtime, WAF, logs, cachés y backups no persisten bytes. Toda ruta URL pública incompatible se ofrece manualmente.
4. Implementar adaptador por plataforma detrás de la matriz de capacidades cerrada. Verificar cuotas, versión API, consentimiento, derechos, etiquetas IA, validación de destino, reconciliación y vencimientos con cuentas de prueba aisladas. Shorts exige SRT ES+EN y privacidad privada antes de liberar.
5. Ejecutar pruebas unitarias, contratos, integración MySQL de la versión del host, concurrencia, fallos de red, reintentos inciertos, pausa, rollback, expiración de contenedores y pruebas de seguridad. Adjuntar evidencia redactada y revisar los pendientes de Muse.
6. Preparar plan de migración/rollback de **metadatos** y monitoreo de cron; nunca respaldar originales multimedia porque no se almacenan. Mantener interruptor global y por canal.
7. Pedir aprobación explícita del integrador y propietario para despliegue, para cada permiso de API, para cualquier costo y para una prueba de publicación controlada. Activar formato por formato tras observar resultados oficiales. Nunca inferir éxito de un timeout o de un estado local.

Intervención manual: carruseles/fotos que exijan URL pública, YouTube Comunidad sin acceso piloto, TikTok sin elegibilidad/auditoría, sonido sin licencia comprobada, cuenta no verificada, contenedor vencido, cuota incierta y reconciliación sin consulta oficial.
