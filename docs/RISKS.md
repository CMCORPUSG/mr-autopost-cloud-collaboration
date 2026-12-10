# Riesgos y pendientes de la fundación

| Prioridad | Riesgo / pendiente | Estado y acción |
| --- | --- | --- |
| P0 | El proxy o runtime de cPanel escribe cuerpos multimedia a disco | Sin verificar. Prohibir carga real hasta prueba del proveedor y medición. |
| P0 | Permisos y modalidad oficial de carga por plataforma | Sin verificar. Todas las capacidades desactivadas; paso manual cuando no haya ruta Zero Storage. |
| P0 | Reintento tras timeout duplica publicación | Lease vencido pasa a `reconcile`; cada adaptador debe confirmar ausencia remota o escalar a revisión manual. |
| P0 | Cuenta equivocada o cruce entre canales | ID de cuenta y canal se comprueban en núcleo; claves foráneas compuestas. La futura API debe tomar actor de sesión y probar RLS lógico en cada consulta. |
| P0 | Token o contenido original en logs/backups/proxy | Diseño prohíbe cuerpos, secretos y originales persistidos. Falta auditoría del hosting y observabilidad. |
| P1 | El navegador se cierra antes de terminar transferencia | UI futura debe conservar `awaiting_transfer` y pedir reapertura; nunca indicar éxito. |
| P1 | Contenedor Instagram expira | Margen seguro inicial de 4 h y límite de 20 h implementados como bloqueo; validar reglas vigentes y estado remoto antes de activar. |
| P1 | Shorts público sin subtítulos ES+EN | Programación exige ambos `confirmed`; implementación de carga de captions y confirmación remota pendiente. |
| P1 | Suscripción de IA interpretada como crédito API | Adaptadores IA cerrados por defecto; presupuesto adicional 0. Verificar cuentas, cuotas y retención por proveedor. |
| P1 | Esquema SQL difiere del motor disponible | No hay acceso al hosting. Ejecutar migración y pruebas SQL en versión real antes de desplegar. |
| P1 | OAuth/sesiones web incompletas | Primitivas listas, endpoints aún no montados. Completar flujo OAuth, CSRF, expiración, rotación y revocación tras validar host. |
| P1 | Clave de cifrado en la misma cuenta de hosting | Una variable de entorno protege ante fuga solo de DB, no ante compromiso de la cuenta cPanel. Evaluar KMS/gestión externa o aceptar explícitamente el riesgo sin activar gastos. |
| P2 | Capacidades de TikTok, Meta y Comunidad cambian | Mantener matriz por versión, permiso y evidencia; revisar antes de cada habilitación. |
| P2 | Coordinación entre ramas | Contratos comunes en esta PR; Claude/Muse/Gemini deben proponer cambios de contrato mediante PR y revisión. |

La auditoría final GO/NO-GO y cualquier prueba de producción quedan pendientes. No hay credenciales reales ni tráfico a plataformas en esta rama.
