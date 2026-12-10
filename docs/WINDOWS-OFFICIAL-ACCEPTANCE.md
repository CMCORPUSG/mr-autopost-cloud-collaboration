# Prueba oficial local (desde Git, sin ZIP)

**No habilitar escritura hasta aprobación del candidato por el director técnico.** No se ejecutó este script en Windows ni se utilizaron cuentas reales durante CI.

- Abrir PowerShell bajo el mismo usuario Windows que conectó las cuentas, dentro del checkout limpio del PR #33.
- Diagnóstico sin red social ni IA: `powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\start-official-acceptance.ps1 -Mode Check`.
- Verificación real de cuentas sin escritura: mismo comando con `-Mode ReadOnly`; abrir http://127.0.0.1:4173. No iniciar otra instancia sobre el mismo puerto/vault.
- Escritura solo después de CI y revisión: crear una base local dedicada `mr_autopost_cloud_acceptance` y un usuario dedicado con permisos de creación de tablas e índices y CRUD de esa base. No utilizar una base ERP existente ni borrar datos. Ejecutar `-Mode Publish`. Solicita las credenciales MySQL y la clave del propietario localmente; no las envíes por chat. El script utiliza el master DPAPI y la bóveda existentes y crea un HMAC de publicación separado solo si no existe. El preflight rechaza un ledger antiguo sin las columnas nuevas o sin índice único, y no altera ni elimina filas.
- En modo publicación, revisa un solo MP4, sus SRT ES/EN (restricción actual del aplicativo), cuenta oficial y fecha. No aprobar el lote sin comprobar la identidad. La confirmación de programación es el ID y la fecha devueltos por YouTube, no una barra de progreso. El estado de publicación requiere lectura remota.
- Si el OAuth no tiene los permisos de escritura/subtítulos, reautorizar por el flujo oficial de Google sin eliminar la bóveda. Si Google restringe publicaciones públicas por auditoría de la aplicación, detenerse e informar el bloqueo.
- Las cargas parcialmente transmitidas requieren revisión manual en esta versión: no se reanuda un prefijo sin prueba criptográfica durable. Facebook e Instagram no tienen todavía adaptadores de escritura. TikTok necesita autorización oficial.
