# Matriz de capacidades y pasos manuales

Todas las capacidades están **desactivadas** en esta rama. La tabla describe intención y verificación pendiente, no soporte confirmado.

| Plataforma | Formatos previstos | Verificación antes de activar | Ruta manual si falla |
| --- | --- | --- | --- |
| Facebook | Reels, fotos | Permisos de página, campos, carga, portadas, subtítulos, programación y consulta remota en versión oficial concreta | Meta Business Suite |
| Instagram | Reels, carruseles | Cuenta profesional, permisos, carga sin alojamiento propio, estado `FINISHED` y ventana de contenedor. La fecha futura de Reels sería cron local, no programación remota. Fotos/carrusel requieren revisar ruta URL pública. | Meta Business Suite para carruseles o cuando el flujo no pase Zero Storage |
| TikTok | Video, fotos | Elegibilidad, auditoría, consentimiento, modalidad de transferencia, restricciones y consulta remota. No asumir fecha futura nativa. Fotos pueden requerir URL pública. | TikTok Studio o flujo oficial disponible |
| YouTube | Shorts, Comunidad | OAuth, cuota, carga reanudable, `publishAt`, ES+EN confirmados y consulta remota. Comunidad queda manual hasta acceso y capacidad comprobados. | YouTube Studio |

Si una API exige URL pública o alojamiento persistente para los archivos, se suspende esa acción. No se ofrece proxy que escriba temporales. Las portadas, fotos, guion y SRT originales tampoco se copian al servidor. La futura UI debe explicar claramente qué paso hará el usuario manualmente y dejar el trabajo en `action_required` hasta confirmación verificable.

No se presume ausencia de sanciones, alcance, monetización, viralidad ni fechas de publicación cuando la plataforma no confirma el estado. Los ajustes sensibles (IA, música, comercial, privacidad, destinatarios) requieren consentimiento y revisión de la política vigente.

## Fuentes a validar por versión y permiso

La especificación de referencia [SPEC.md](docs/SPEC.md) enumera las páginas oficiales de Meta, TikTok y YouTube. Cada implementación debe registrar URL oficial, versión, permisos, fecha, cuenta de prueba autorizada y evidencia de respuesta antes de cambiar una capacidad a `enabled`.
